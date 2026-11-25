import { type Browser, type CDPSession, chromium, type Page } from 'playwright-core';
import { VIEWPORT } from '../../integrations/browserbase.ts';

/**
 * One live browser for an errand (PLAN S07, D26): Playwright over CDP for the agent's own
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
  return () => set?.delete(fn);
}

function publish(errandId: string, f: Frame | null) {
  if (f) latest.set(errandId, f);
  else latest.delete(errandId);
  for (const fn of listeners.get(errandId) ?? []) fn(f);
}

export const latestFrame = (errandId: string) => latest.get(errandId);

/** Open browsers by errand, for the owner's take-over input (the runner registers them). */
export const browsers = new Map<string, LiveBrowser>();

const ACTION_MS = 15_000;
const NAV_MS = 30_000;
const SNAPSHOT_CHARS = 14_000;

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

  static async open(errandId: string, connectUrl: string): Promise<LiveBrowser> {
    const browser = await chromium.connectOverCDP(connectUrl, { timeout: NAV_MS });
    const context = browser.contexts()[0] ?? (await browser.newContext({ viewport: VIEWPORT }));
    const page = context.pages()[0] ?? (await context.newPage());
    const live = new LiveBrowser(errandId, browser, page);
    // A link that opens a new tab: follow it, so the agent and the live view see the same page.
    context.on('page', (p) => {
      live.page = p;
      void live.startScreencast();
    });
    await live.startScreencast();
    return live;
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

  async goto(url: string): Promise<void> {
    await this.page.goto(url, { timeout: NAV_MS, waitUntil: 'domcontentloaded' });
  }

  /** The page for the model: roles, names and `[ref=eN]` handles, clipped. */
  async snapshot(): Promise<string> {
    const snap = await this.page.ariaSnapshot({ mode: 'ai', timeout: ACTION_MS });
    return snap.length > SNAPSHOT_CHARS ? `${snap.slice(0, SNAPSHOT_CHARS)}\n…(cut)` : snap;
  }

  async click(ref: string): Promise<void> {
    await this.page.getByRef(ref).click({ timeout: ACTION_MS });
    await this.settle();
  }

  async type(ref: string, text: string, submit: boolean): Promise<void> {
    const box = this.page.getByRef(ref);
    await box.fill(text, { timeout: ACTION_MS });
    if (submit) await box.press('Enter', { timeout: ACTION_MS });
    await this.settle();
  }

  async select(ref: string, value: string): Promise<void> {
    await this.page.getByRef(ref).selectOption({ label: value }, { timeout: ACTION_MS });
    await this.settle();
  }

  async scroll(dy: number): Promise<void> {
    await this.page.mouse.wheel(0, dy);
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

  async close(): Promise<void> {
    await this.cdp?.send('Page.stopScreencast').catch(() => undefined);
    await this.browser.close().catch(() => undefined);
    publish(this.errandId, null);
  }
}

export type OwnerInput =
  | { type: 'click'; x: number; y: number; frameWidth: number; frameHeight: number }
  | { type: 'text'; text: string }
  | { type: 'key'; key: 'Enter' | 'Backspace' | 'Tab' | 'Escape' }
  | { type: 'scroll'; dy: number }
  | { type: 'back' };
