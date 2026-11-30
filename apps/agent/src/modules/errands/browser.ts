import { type Browser, type CDPSession, chromium, type Page } from 'playwright-core';
import { VIEWPORT } from '../../integrations/browserbase.ts';

/**
 * One live browser for an errand: Playwright over CDP for the agent's own
 * actions (an AI aria snapshot with `[ref=eN]` handles, acted on with `getByRef`), and a CDP
 * screencast whose JPEG frames feed the app's live view. The owner's taps and keys come back as
 * CDP input events in the page's own coordinates.
 */

export interface Frame {
  /** Base64 JPEG. */
  data: string;
  width: number;
  height: number;
  url: string;
  at: number;
}

type Listener = (f: Frame | null) => void;
const latest = new Map<string, Frame>();
const listeners = new Map<string, Set<Listener>>();

/** The live view bus: newest frame per errand, pushed to every open viewer. In memory only. */
export function subscribeFrames(errandId: string, fn: Listener): () => void {
  let set = listeners.get(errandId);
  if (!set) {
    set = new Set();
    listeners.set(errandId, set);
  }
  set.add(fn);
  const now = latest.get(errandId);
  if (now) fn(now);
  return () => {
    set?.delete(fn);
    if (set?.size === 0) listeners.delete(errandId);
  };
}

function publish(errandId: string, f: Frame | null) {
  if (f) latest.set(errandId, f);
  else latest.delete(errandId);
  for (const fn of listeners.get(errandId) ?? []) fn(f);
}

export const latestFrame = (errandId: string) => latest.get(errandId);

/**
 * The owner's hand on the page, for the receipt's pictures: every owner action bumps a counter
 * (a picture taken while it moved is thrown away), and the page they last typed on is never
 * pictured (it may show what they typed) until the agent has moved on to another page.
 */
const ownerGen = new Map<string, number>();
const ownerPage = new Map<string, string>();
export const ownerGeneration = (errandId: string) => ownerGen.get(errandId) ?? 0;
export function ownerActed(errandId: string, url?: string): void {
  ownerGen.set(errandId, ownerGeneration(errandId) + 1);
  if (url) ownerPage.set(errandId, url);
}
export const ownerTouchedPage = (errandId: string, url: string) => ownerPage.get(errandId) === url;
export function forgetOwner(errandId: string): void {
  ownerGen.delete(errandId);
  ownerPage.delete(errandId);
}

/** Open browsers by errand, for the owner's take-over input (the runner registers them). */
export const browsers = new Map<string, LiveBrowser>();

const ACTION_MS = 15_000;
const NAV_MS = 30_000;
const SNAPSHOT_CHARS = 14_000;
/** The last line of a snapshot that was clipped: what came after it is not in the snapshot. */
export const SNAPSHOT_CUT = '…(cut)';

export class LiveBrowser {
  readonly errandId: string;
  private readonly browser: Browser;
  private page: Page;
  private cdp: CDPSession | null = null;

  private constructor(errandId: string, browser: Browser, page: Page) {
    this.errandId = errandId;
    this.browser = browser;
    this.page = page;
  }

  /** Pages outside these hosts are never loaded (blocked before the request leaves). */
  private allowed: (url: string) => boolean = () => true;
  /** Main-frame navigations the guard refused, for the agent's notes. */
  blocked: string[] = [];
  /**
   * Actions the agent itself has carried out on the page (never the owner's input). A step that
   * leaves this as it was did nothing: code refused it, or the action failed.
   */
  acts = 0;
  /**
   * The last snapshot before it was clipped. The model reads the clipped one; the stuck check
   * compares the whole page, so a change further down a long page (a cart pop-up) still counts.
   */
  whole = '';

  static async open(
    errandId: string,
    connectUrl: string,
    allowed: (url: string) => boolean,
  ): Promise<LiveBrowser> {
    const browser = await chromium.connectOverCDP(connectUrl, { timeout: NAV_MS });
    const context = browser.contexts()[0] ?? (await browser.newContext({ viewport: VIEWPORT }));
    const page = context.pages()[0] ?? (await context.newPage());
    const live = new LiveBrowser(errandId, browser, page);
    live.allowed = allowed;
    // Every navigation, in every tab and frame, is checked before it is sent: links, form
    // submissions, redirects and scripted navigation alike. Sub-resources (images,
    // scripts) load from anywhere, as pages need them; documents only from the plan's sites.
    await context.route('**/*', (route) => {
      const req = route.request();
      // Only the top page is held to the plan's sites. Frames inside it (ads, a payment form the
      // owner fills in while driving) load as the page needs; the agent itself never acts inside
      // a frame from another site (see `frameUrl` in describe()).
      const top = req.isNavigationRequest() && req.frame().parentFrame() === null;
      if (top && !allowed(req.url())) {
        live.blocked.push(req.url());
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    // A new tab is followed only if it is on an allowed site; otherwise it is closed at once.
    context.on('page', (p) => {
      if (!allowed(p.url()) && p.url() !== 'about:blank') {
        void p.close().catch(() => undefined);
        return;
      }
      live.page = p;
      void live.startScreencast();
    });
    await live.startScreencast();
    return live;
  }

  /**
   * What the element behind a ref really is, read from the DOM rather than from page text: a
   * page can print "[ref=e5]" or label a buy button "Continue", but it cannot fake the element's
   * tag, input type, autocomplete hint, form or the values a submit would send.
   */
  async describe(ref: string): Promise<ElementFacts | null> {
    const loc = this.page.getByRef(ref);
    if ((await loc.count().catch(() => 0)) !== 1) return null;
    // Runs in the page. The agent is compiled without DOM types, so the few fields read are
    // described here by hand.
    type Field = {
      type?: string;
      name?: string;
      id?: string;
      value?: unknown;
      autocomplete?: string;
      labels?: { textContent?: string | null }[] | null;
      getAttribute(n: string): string | null;
    };
    type Form = {
      action?: string;
      elements: ArrayLike<Field>;
      getAttribute(n: string): string | null;
      querySelector(q: string): unknown;
    };
    type El = Field & {
      tagName: string;
      textContent: string | null;
      href?: string;
      form?: Form | null;
      closest(q: string): Form | null;
    };
    return loc.evaluate((node): ElementFacts => {
      const el = node as unknown as El;
      const form = el.form ?? el.closest('form');
      const fields = form
        ? Array.from(form.elements)
            .filter((f) => f.value !== undefined && f.type !== 'hidden')
            .slice(0, 12)
            .map((f) => {
              const label = (
                f.labels?.[0]?.textContent ??
                f.getAttribute('aria-label') ??
                f.name ??
                f.id ??
                ''
              ).trim();
              const secret =
                f.type === 'password' ||
                /^cc-|one-time-code|current-password|new-password/.test(f.autocomplete ?? '');
              return {
                label: label.slice(0, 60),
                value: secret ? '••••' : String(f.value ?? '').slice(0, 80),
                secret,
              };
            })
        : [];
      return {
        tag: el.tagName.toLowerCase(),
        type: String(el.type ?? '').toLowerCase(),
        role: el.getAttribute('role') ?? '',
        autocomplete: String(
          el.autocomplete ?? el.getAttribute('autocomplete') ?? '',
        ).toLowerCase(),
        name: String(el.name ?? ''),
        id: String(el.id ?? ''),
        text: String(el.textContent ?? el.value ?? el.getAttribute('aria-label') ?? '')
          .trim()
          .slice(0, 120),
        href: el.href ? String(el.href) : null,
        inForm: Boolean(form),
        formIsSearch: Boolean(
          form &&
            (form.getAttribute('role') === 'search' ||
              form.querySelector('input[type="search"]') ||
              /search/i.test(form.action ?? '')),
        ),
        formAction: form?.action ? String(form.action) : null,
        formFields: fields,
        frameUrl: String((globalThis as { location?: { href?: string } }).location?.href ?? ''),
      };
    });
  }

  get url(): string {
    return this.page.url();
  }

  private async startScreencast(): Promise<void> {
    if (this.cdp) await this.cdp.detach().catch(() => undefined);
    const cdp = await this.page.context().newCDPSession(this.page);
    this.cdp = cdp;
    cdp.on('Page.screencastFrame', (f) => {
      void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
      publish(this.errandId, {
        data: f.data,
        width: f.metadata.deviceWidth,
        height: f.metadata.deviceHeight,
        url: this.page.url(),
        at: Date.now(),
      });
    });
    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 50,
      maxWidth: 1000,
      everyNthFrame: 1,
    });
  }

  /**
   * The page as it looks now, half size (640×400 JPEG, about 30 KB): the picture kept with a
   * step. The clip starts at the visible viewport, not the top of the document, so a scrolled
   * page is pictured where it is.
   */
  async shot(): Promise<Buffer | null> {
    const cdp = this.cdp ?? (await this.page.context().newCDPSession(this.page));
    const m = (await cdp.send('Page.getLayoutMetrics')) as {
      cssVisualViewport: {
        pageX: number;
        pageY: number;
        clientWidth: number;
        clientHeight: number;
      };
    };
    const v = m.cssVisualViewport;
    const r = (await cdp.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 45,
      clip: { x: v.pageX, y: v.pageY, width: v.clientWidth, height: v.clientHeight, scale: 0.5 },
    })) as { data?: string };
    return r.data ? Buffer.from(r.data, 'base64') : null;
  }

  async goto(url: string): Promise<void> {
    await this.page.goto(url, { timeout: NAV_MS, waitUntil: 'domcontentloaded' });
    this.acts++;
  }

  /** The page for the model: roles, names and `[ref=eN]` handles, clipped. */
  async snapshot(): Promise<string> {
    const snap = await this.page.ariaSnapshot({ mode: 'ai', timeout: ACTION_MS });
    this.whole = snap;
    return snap.length > SNAPSHOT_CHARS
      ? `${snap.slice(0, SNAPSHOT_CHARS)}\n${SNAPSHOT_CUT}`
      : snap;
  }

  async click(ref: string): Promise<void> {
    await this.page.getByRef(ref).click({ timeout: ACTION_MS });
    this.acts++;
    await this.settle();
  }

  async type(ref: string, text: string, submit: boolean): Promise<void> {
    const box = this.page.getByRef(ref);
    await box.fill(text, { timeout: ACTION_MS });
    if (submit) await box.press('Enter', { timeout: ACTION_MS });
    this.acts++;
    await this.settle();
  }

  async select(ref: string, value: string): Promise<void> {
    await this.page.getByRef(ref).selectOption({ label: value }, { timeout: ACTION_MS });
    this.acts++;
    await this.settle();
  }

  async scroll(dy: number): Promise<void> {
    await this.page.mouse.wheel(0, dy);
    this.acts++;
    await this.page.waitForTimeout(400);
  }

  private async settle(): Promise<void> {
    await this.page
      .waitForLoadState('domcontentloaded', { timeout: NAV_MS })
      .catch(() => undefined);
    await this.page.waitForTimeout(600);
  }

  /**
   * The owner's hands (take-over). `x`/`y` are in the frame's pixels; the frame's size comes
   * with it, so they are scaled to the page's CSS pixels here.
   */
  async input(e: OwnerInput): Promise<void> {
    const cdp = this.cdp;
    if (!cdp) return;
    if (e.type === 'click') {
      const vp = this.page.viewportSize() ?? VIEWPORT;
      const x = (e.x / e.frameWidth) * vp.width;
      const y = (e.y / e.frameHeight) * vp.height;
      for (const type of ['mousePressed', 'mouseReleased'] as const)
        await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    } else if (e.type === 'text') {
      await cdp.send('Input.insertText', { text: e.text });
    } else if (e.type === 'key') {
      const keys: Record<string, { code: string; vk: number }> = {
        Enter: { code: 'Enter', vk: 13 },
        Backspace: { code: 'Backspace', vk: 8 },
        Tab: { code: 'Tab', vk: 9 },
        Escape: { code: 'Escape', vk: 27 },
      };
      const k = keys[e.key];
      if (!k) return;
      for (const type of ['keyDown', 'keyUp'] as const)
        await cdp.send('Input.dispatchKeyEvent', {
          type,
          key: e.key,
          code: k.code,
          windowsVirtualKeyCode: k.vk,
        });
    } else if (e.type === 'scroll') {
      await this.page.mouse.wheel(0, e.dy);
    } else if (e.type === 'back') {
      await this.page.goBack({ timeout: NAV_MS }).catch(() => undefined);
    }
  }

  /** Bounded: a hung CDP connection never holds up releasing the session. */
  async close(): Promise<void> {
    const bounded = (p: Promise<unknown>) =>
      Promise.race([p.catch(() => undefined), new Promise((r) => setTimeout(r, 5_000))]);
    if (this.cdp) await bounded(this.cdp.send('Page.stopScreencast'));
    await bounded(this.browser.close());
    publish(this.errandId, null);
  }
}

export interface ElementFacts {
  tag: string;
  type: string;
  role: string;
  autocomplete: string;
  name: string;
  id: string;
  text: string;
  href: string | null;
  inForm: boolean;
  formIsSearch: boolean;
  formAction: string | null;
  formFields: { label: string; value: string; secret: boolean }[];
  /** The page or frame the element lives in. */
  frameUrl: string;
}

export type OwnerInput =
  | { type: 'click'; x: number; y: number; frameWidth: number; frameHeight: number }
  | { type: 'text'; text: string }
  | { type: 'key'; key: 'Enter' | 'Backspace' | 'Tab' | 'Escape' }
  | { type: 'scroll'; dy: number }
  | { type: 'back' };
