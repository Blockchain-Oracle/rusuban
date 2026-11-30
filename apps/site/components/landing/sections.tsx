import { APK_URL, APP_URL, INSTALL_COMMAND, MAC_DMG_URL, TESTFLIGHT_URL } from '@/lib/site';
import { CopyCommand } from './copy-command';
import { ApprovalCard, CallCard, MoneyCard, NeedsYouCard } from './fragments';
import { cx, Logo, Mark, Pill, Section, TwoTone } from './ui';

/** The landing's sections. */

export function Nav() {
  return (
    <header className="sticky top-0 z-40 border-b border-line/60 bg-canvas/80 backdrop-blur">
      <nav className="mx-auto flex h-16 max-w-[1180px] items-center gap-6 px-5 md:px-8">
        <a href="/" className="flex items-center gap-2.5">
          <Mark size={30} />
          <span className="text-[17px] font-semibold text-ink">Rusuban</span>
        </a>
        <div className="hidden items-center gap-6 text-[14px] text-muted md:flex">
          <a href="/docs" className="hover:text-ink">
            Docs
          </a>
          <a href="/download" className="hover:text-ink">
            Get the app
          </a>
          <a href="/setup" className="hover:text-ink">
            Set up your own
          </a>
          <a
            href="/demo"
            className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3.5 py-1.5 font-medium text-primary transition hover:bg-primary/15"
          >
            <svg width="10" height="11" viewBox="0 0 10 11" aria-hidden>
              <path
                d="M1 1.2v8.6a.6.6 0 0 0 .9.5l7.3-4.3a.6.6 0 0 0 0-1L1.9.7a.6.6 0 0 0-.9.5z"
                fill="currentColor"
              />
            </svg>
            Demo
          </a>
        </div>
        <a
          href={APP_URL}
          className="ml-auto hidden rounded-xl border border-line bg-surface px-4 py-2 text-[14px] font-medium text-ink transition hover:bg-tab sm:inline-flex"
        >
          Open the app
        </a>
        <a
          href={`${APP_URL}/try`}
          className="rounded-xl bg-primary px-4 py-2 text-[14px] font-medium text-white transition hover:brightness-110 max-sm:ml-auto"
        >
          Try it now
        </a>
        {/* Phones: the same links behind a menu button (a native disclosure, no script needed). */}
        <details className="group relative md:hidden">
          <summary
            aria-label="Menu"
            className="flex size-10 cursor-pointer list-none items-center justify-center rounded-xl border border-line bg-surface [&::-webkit-details-marker]:hidden"
          >
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden className="text-ink">
              <path
                d="M3 5h12M3 9h12M3 13h12"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                className="group-open:hidden"
              />
              <path
                d="M4.5 4.5l9 9M13.5 4.5l-9 9"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                className="hidden group-open:block"
              />
            </svg>
          </summary>
          <div className="absolute right-0 top-12 flex w-56 flex-col rounded-card border border-line bg-surface p-2 text-[15px] text-ink shadow-[0_20px_40px_-20px_rgba(0,0,0,0.25)]">
            {[
              ['Docs', '/docs'],
              ['Get the app', '/download'],
              ['Set up your own', '/setup'],
              ['Demo', '/demo'],
              ['Open the app', APP_URL],
              ['Privacy', '/privacy'],
            ].map(([label, href]) => (
              <a key={href} href={href} className="rounded-tile px-3 py-2.5 hover:bg-tab">
                {label}
              </a>
            ))}
          </div>
        </details>
      </nav>
    </header>
  );
}

const BUILT_ON = [
  ['fly', 'Fly.io Sprites'],
  ['typesafe', 'TypeSafe Jev'],
  ['pinecone', 'Pinecone'],
  ['box', 'Box'],
  ['ollama', 'Ollama'],
  ['composio', 'Composio'],
  ['elevenlabs', 'ElevenLabs'],
  ['browserbase', 'Browserbase'],
  ['upstash', 'Upstash'],
] as const;

export function BuiltOn() {
  return (
    <Section className="pb-6 pt-12">
      <p className="mb-5 text-center text-[13px] uppercase tracking-[0.18em] text-muted">
        Built on
      </p>
      <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-4">
        {BUILT_ON.map(([slug, name]) => (
          <span key={slug} className="flex items-center gap-2 text-[14px] text-ink/80">
            <Logo slug={slug} name={name} size={30} /> {name}
          </span>
        ))}
      </div>
    </Section>
  );
}

export function Problem() {
  const steps = [
    'read the inbox, the calendar and Slack to spot what matters;',
    'work out which of it needs you, and by when;',
    'draft the reply, the refund claim, the call or the code change;',
    'remember to chase it in three days.',
  ];
  return (
    <Section id="problem" className="py-24">
      <div className="grid gap-12 lg:grid-cols-[1.05fr_1fr]">
        <div>
          <Pill dot="orange">The problem</Pill>
          <TwoTone
            as="h2"
            muted="Every week, a few things need you."
            ink="They hide in five apps."
            className="mt-5 text-[36px] leading-[1.1] md:text-[48px]"
          />
          <p className="mt-6 text-[17px] leading-7 text-muted">
            A client wants to move Thursday. An airline still owes you a refund. A subscription
            quietly went up. A pharmacy needs a call. Nobody does these unless you do, so someone
            has to:
          </p>
          <ol className="mt-5 flex flex-col gap-3">
            {steps.map((s, i) => (
              <li key={s} className="flex gap-3 text-[16px] leading-6 text-ink">
                <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-tab text-[12px] font-medium text-ink">
                  {i + 1}
                </span>
                {s}
              </li>
            ))}
          </ol>
          <p className="mt-5 text-[16px] leading-7 text-muted">
            Miss one and the refund window closes, or two meetings land on top of each other.
          </p>
        </div>
        <div className="flex flex-col gap-4">
          <div className="rounded-card border border-line bg-surface p-6">
            <p className="text-[15px] font-medium text-ink">Where today’s helpers stop</p>
            <ul className="mt-4 flex flex-col gap-4 text-[15px] leading-6 text-muted">
              <li>
                <b className="font-medium text-ink">Filters and reminders</b> sort your mail and
                ping you. They do none of the work.
              </li>
              <li>
                <b className="font-medium text-ink">Personal agents</b> can now read your accounts
                and act, but people report them deleting an inbox after being told to confirm first,
                or stopping to ask at every step.
              </li>
              <li>
                <b className="font-medium text-ink">Disconnecting</b> an app from some of them
                doesn’t erase what they already read.
              </li>
            </ul>
          </div>
          <div className="rounded-card bg-night p-6 text-white">
            <p className="text-[15px] font-medium">The idea</p>
            <p className="mt-3 text-[15px] leading-6 text-white/75">
              Rusuban is your own agent on its own computer, a Fly.io Sprite. It reads what you
              connect, sorts what needs you with Jev, and drafts the reply, the claim, the call or
              the pull request. You see exactly what will go out and approve, edit or say no. Your
              job becomes saying yes.
            </p>
          </div>
        </div>
      </div>
    </Section>
  );
}

export function Approvals() {
  const points = [
    [
      'Exact fields',
      'The card shows what will be sent, to whom, looked up on the server, never the model’s own summary.',
    ],
    [
      'Edit before approve',
      'Change a line, then approve the new version. The old card is replaced.',
    ],
    [
      'Undo window',
      'Emails wait 20 seconds after you approve. Undo cancels them; later, a compensating action where one exists.',
    ],
    [
      'Because you said',
      'Every card quotes the words of yours it rests on. Rules you made say which decision they came from.',
    ],
    [
      'Always asks',
      'Money, calls, deletes, new recipients, publishing and rule changes always ask. Anything else skips the card only under a rule you confirmed on a second device.',
    ],
    [
      'Nothing twice',
      'Rewind restores the agent from a checkpoint; a record kept in Box stops anything being sent again.',
    ],
  ];
  return (
    <Section id="approvals" className="py-24">
      <div className="rounded-panel bg-surface p-6 md:p-12">
        <div className="grid items-center gap-12 lg:grid-cols-[1fr_auto]">
          <div>
            <Pill>Approvals</Pill>
            <TwoTone
              muted="Nothing leaves"
              ink="without your OK."
              className="mt-5 text-[36px] leading-[1.1] md:text-[48px]"
            />
            <div className="mt-8 grid gap-5 sm:grid-cols-2">
              {points.map(([t, d]) => (
                <div key={t}>
                  <p className="text-[15px] font-medium text-ink">{t}</p>
                  <p className="mt-1 text-[14px] leading-6 text-muted">{d}</p>
                </div>
              ))}
            </div>
            <a
              href="/docs/approvals"
              className="mt-6 inline-block text-[15px] font-medium text-primary hover:underline"
            >
              How approvals, rules and undo work →
            </a>
          </div>
          <div className="relative mx-auto flex w-[320px] flex-col items-center gap-4">
            <ApprovalCard />
            <div className="w-[300px] rounded-card border border-line bg-canvas p-4 text-[12px] text-muted">
              <span className="text-ink">Undo</span> · sending in 0:17
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-tab">
                <div className="h-full w-[85%] rounded-full bg-primary" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </Section>
  );
}

/** Six modules in a 12-column bento. */
export function Bento() {
  return (
    <Section id="modules" className="py-24">
      <div className="mx-auto mb-12 flex max-w-[760px] flex-col items-center text-center">
        <Pill>What it does</Pill>
        <TwoTone
          muted="Seven jobs people hand to agents,"
          ink="done on your accounts."
          className="mt-5 text-[36px] leading-[1.1] md:text-[48px]"
        />
      </div>
      <div className="grid grid-cols-12 gap-5">
        <BentoCard
          span="lg:col-span-7"
          title="Morning brief"
          href="/docs/brief"
          body="At your time: what needs you, what can wait, today, and what it couldn’t check. Jev sorts every new email, event, file and mention."
          logos={['gmail', 'google-calendar', 'google-drive', 'slack']}
        >
          <NeedsYouCard className="mx-auto" />
        </BentoCard>
        <BentoCard
          span="lg:col-span-5"
          title="Money back"
          href="/docs/money-back"
          body="Finds refunds owed, price rises and trials about to bill in your Gmail, keeps the evidence in Box, drafts the claim and chases."
          logos={['gmail', 'box']}
        >
          <MoneyCard className="mx-auto" />
        </BentoCard>
        <BentoCard
          span="lg:col-span-5"
          title="Phone calls"
          href="/docs/calls"
          body="Calls a business on your Twilio number with a brief you approved. It says it’s an AI calling for you, and the transcript lands in the case."
          logos={['elevenlabs', 'twilio']}
        >
          <CallCard className="mx-auto" />
        </BentoCard>
        <BentoCard
          span="lg:col-span-7"
          title="Errands and watchers"
          href="/docs/errands"
          body="Reads and searches the web, watches a page for a price or a restock, and drives a real browser up to checkout. You take over to pay."
          logos={['browserbase', 'firecrawl', 'exa']}
        >
          <div className="mx-auto w-[320px] rounded-card border border-line bg-surface p-4 shadow-sm">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-medium text-ink">Watching a jacket</span>
              <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] text-success">
                hit
              </span>
            </div>
            <p className="mt-2 text-[28px] font-semibold tracking-tight text-ink">
              $109 <span className="text-[14px] font-normal text-muted line-through">$140</span>
            </p>
            <p className="text-[12px] text-muted">under your $120 · checked every hour</p>
          </div>
        </BentoCard>
        <BentoCard
          span="lg:col-span-12"
          title="Research you can check"
          href="/docs/research"
          body="Ask a question: it searches the web and open papers, reads PDFs page by page, and writes a short answer. Every quote in it was found word for word in its source, checked by code, and the brief is saved to your Box."
          logos={['exa', 'box']}
        >
          <div className="mx-auto w-full max-w-[620px] rounded-card border border-line bg-surface p-4 text-left shadow-sm">
            <p className="text-[13px] font-medium text-ink">
              A one-year trial found continuous restriction lost slightly more weight.
            </p>
            <p className="mt-2 border-l-2 border-primary pl-3 text-[12.5px] leading-5 text-ink/80">
              “The two forms of IER were not statistically different for weight loss…”
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[12px]">
              <span className="flex size-5 items-center justify-center rounded-md bg-ink text-[10px] font-medium text-canvas">
                4
              </span>
              <span className="text-primary">
                Effect of intermittent compared to continuous energy restriction
              </span>
              <span className="text-success">✓ Checked word for word</span>
            </div>
          </div>
        </BentoCard>
        <BentoCard
          span="lg:col-span-6"
          title="Code and pull requests"
          href="/docs/code-tasks"
          body="“Add a health route to my repo”: a coding agent works in a separate, locked-down Sprite; you read the diff and approve a draft PR."
          logos={['github', 'openai']}
        >
          <div className="mx-auto w-[340px] overflow-hidden rounded-card border border-line bg-surface font-mono text-[12px] shadow-sm">
            <div className="border-b border-line px-3 py-2 font-sans text-[12px] text-muted">
              src/server.ts · +3 −0
            </div>
            <div className="bg-success/10 px-3 py-0.5 text-ink">+ app.get('/health', (c) =&gt;</div>
            <div className="bg-success/10 px-3 py-0.5 text-ink">
              + c.json({'{'} ok: true, uptime {'}'}))
            </div>
            <div className="px-3 py-0.5 text-muted"> export default app;</div>
          </div>
        </BentoCard>
        <BentoCard
          span="lg:col-span-6"
          title="Live pages"
          href="/docs/mini-apps"
          body="“Make me a live page of money recovered”: built in the workshop, shown right in the thread in a sandbox with no network, published and shared only if you approve."
          logos={['openai']}
        >
          <div className="mx-auto flex h-[120px] w-[300px] items-end gap-2 rounded-card border border-line bg-surface p-4 shadow-sm">
            {[30, 55, 40, 80, 62, 95].map((h, i) => (
              <div
                key={h}
                className="flex-1 rounded-t-md"
                style={{ height: `${h}%`, background: i === 5 ? '#FC9C06' : '#097BFF' }}
              />
            ))}
          </div>
        </BentoCard>
      </div>
    </Section>
  );
}

function BentoCard({
  span,
  title,
  body,
  logos,
  href,
  children,
}: {
  span: string;
  title: string;
  body: string;
  logos: string[];
  /** Its docs page: every feature card says how to read more. */
  href: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cx('col-span-12 overflow-hidden rounded-card border border-line bg-surface', span)}
    >
      <div className="dots flex min-h-[220px] items-center justify-center border-b border-line bg-canvas px-6 py-8">
        {children}
      </div>
      <div className="flex items-start gap-4 p-6">
        <div className="flex-1">
          <h3 className="text-[18px] font-medium text-ink">
            <a href={href} className="hover:text-primary">
              {title}
            </a>
          </h3>
          <p className="mt-1 text-[14px] leading-6 text-muted">{body}</p>
          <a
            href={href}
            className="mt-3 inline-block text-[14px] font-medium text-primary hover:underline"
          >
            How it works →
          </a>
        </div>
        <div className="flex -space-x-2">
          {logos.map((l) => (
            <Logo key={l} slug={l} name={l} size={30} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function HowItWorks() {
  return (
    <Section id="how" className="py-24">
      <div className="mx-auto mb-12 flex max-w-[760px] flex-col items-center text-center">
        <Pill>How it works</Pill>
        <TwoTone
          muted="Its own computer,"
          ink="asleep until it’s needed."
          className="mt-5 text-[36px] leading-[1.1] md:text-[48px]"
        />
        <p className="mt-4 text-[16px] leading-7 text-muted">
          Rusuban runs on a Fly.io Sprite: a small computer that sleeps when idle and wakes in a
          second or two when a request arrives. Its API keys never live on it; each service is
          reached through a Sprites connector that adds the key on the way out.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-x-6 gap-y-1 text-[15px] font-medium">
          <a href="/docs/how-it-works" className="text-primary hover:underline">
            How it works →
          </a>
          <a href="/docs/sprites" className="text-primary hover:underline">
            How it uses Sprites →
          </a>
          <a href="/docs/architecture" className="text-primary hover:underline">
            Architecture →
          </a>
        </div>
      </div>
      <div className="grid items-stretch gap-4 lg:grid-cols-[1fr_auto_1.3fr_auto_1fr]">
        <Box
          title="You"
          lines={[
            'Web app, iPhone, Android',
            'Approve, edit, undo',
            'A push when something needs you',
          ]}
        />
        <Arrow />
        <div className="rounded-card border-2 border-primary/40 bg-surface p-5">
          <div className="flex items-center gap-2">
            <Logo slug="fly" name="Fly.io" size={30} />
            <p className="text-[15px] font-medium text-ink">rusuban-agent Sprite</p>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 text-[13px]">
            {[
              'Sleeps when idle',
              'Wakes on a request',
              'SQLite on its own disk',
              'Checkpoints and Rewind',
              'Approvals and rules',
              'Woken every 5 min by Upstash',
            ].map((t) => (
              <span key={t} className="rounded-lg bg-tab px-2.5 py-1.5 text-ink">
                {t}
              </span>
            ))}
          </div>
          <div className="mt-3 rounded-lg border border-dashed border-line p-2.5 text-[12px] text-muted">
            <b className="font-medium text-ink">Workshop Sprite</b>: code tasks and live pages run
            here, with no connector that can send, pay or push.
          </div>
        </div>
        <Arrow />
        <div className="rounded-card border border-line bg-surface p-5">
          <p className="text-[15px] font-medium text-ink">Sprites connectors</p>
          <p className="mt-1 text-[13px] text-muted">The keys live here, never on the Sprite.</p>
          <div className="mt-3 grid grid-cols-5 gap-2">
            {[
              'openai',
              'typesafe',
              'pinecone',
              'composio',
              'gmail',
              'slack',
              'box',
              'github',
              'elevenlabs',
              'browserbase',
            ].map((l) => (
              <Logo key={l} slug={l} name={l} size={34} />
            ))}
          </div>
        </div>
      </div>
    </Section>
  );
}

function Box({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div className="rounded-card border border-line bg-surface p-5">
      <p className="text-[15px] font-medium text-ink">{title}</p>
      <ul className="mt-3 flex flex-col gap-2 text-[13px] text-muted">
        {lines.map((l) => (
          <li key={l} className="flex items-center gap-2">
            <span className="size-1.5 rounded-full bg-primary" />
            {l}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Arrow() {
  return (
    <div className="flex items-center justify-center text-muted" aria-hidden>
      <span className="hidden text-[22px] lg:block">→</span>
      <span className="text-[22px] lg:hidden">↓</span>
    </div>
  );
}

const WALL = [
  ['gmail', 'Gmail'],
  ['google-calendar', 'Calendar'],
  ['google-drive', 'Drive'],
  ['slack', 'Slack'],
  ['box', 'Box'],
  ['github', 'GitHub'],
  ['openai', 'OpenAI'],
  ['anthropic', 'Anthropic'],
  ['ollama', 'Ollama'],
  ['gemini', 'Gemini'],
  ['typesafe', 'Jev'],
  ['pinecone', 'Pinecone'],
  ['elevenlabs', 'ElevenLabs'],
  ['twilio', 'Twilio'],
  ['browserbase', 'Browserbase'],
  ['firecrawl', 'Firecrawl'],
  ['exa', 'Exa'],
  ['composio', 'Composio'],
  ['upstash', 'Upstash'],
  ['fly', 'Fly.io'],
] as const;

export function Integrations() {
  return (
    <Section className="py-24">
      <div className="rounded-panel bg-surface p-6 md:p-12">
        <div className="flex flex-col items-center text-center">
          <Pill>Integrations</Pill>
          <TwoTone
            muted="Your accounts and the services it uses,"
            ink="all through Sprites."
            className="mt-5 max-w-[760px] text-[32px] leading-[1.15] md:text-[42px]"
          />
          <a
            href="/docs/connectors"
            className="mt-4 text-[15px] font-medium text-primary hover:underline"
          >
            Every connector, and what each one turns on →
          </a>
        </div>
        <div className="mt-10 grid grid-cols-4 gap-4 sm:grid-cols-5 md:grid-cols-10">
          {WALL.map(([slug, name]) => (
            <div key={slug} className="flex flex-col items-center gap-2">
              <Logo slug={slug} name={name} size={52} />
              <span className="text-[12px] text-muted">{name}</span>
            </div>
          ))}
        </div>
      </div>
    </Section>
  );
}

export function GetApp() {
  const tiles = [
    { title: 'Web app', sub: 'Any browser', href: APP_URL, cta: 'Open', logo: null },
    {
      title: 'iPhone',
      sub: TESTFLIGHT_URL ? 'TestFlight' : 'TestFlight, in Apple’s review',
      href: TESTFLIGHT_URL,
      cta: 'Join',
      logo: 'apple',
    },
    { title: 'Android', sub: 'Install the APK', href: APK_URL, cta: 'Download', logo: 'android' },
    {
      title: 'Mac',
      sub: 'Apple silicon (M1 or later)',
      href: MAC_DMG_URL,
      cta: 'Download',
      logo: 'apple',
    },
  ];
  return (
    <Section id="app" className="py-24">
      <div
        className="overflow-hidden rounded-panel p-8 text-white md:p-14"
        style={{ background: 'linear-gradient(135deg, #097BFF 0%, #1EC7FA 100%)' }}
      >
        <div className="grid items-center gap-10 lg:grid-cols-[1fr_1.1fr]">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5 text-[13px]">
              Get the app
            </span>
            <h2 className="mt-5 text-[36px] font-medium leading-[1.1] tracking-[-0.02em] md:text-[48px]">
              <span className="text-white/70">One agent,</span> every screen you have.
            </h2>
            <p className="mt-4 max-w-[440px] text-[16px] leading-7 text-white/80">
              Sign in with your email on each, or scan the QR your setup prints. Approve from a
              push; watch it finish on the other screen.
            </p>
            <a
              href="/download"
              className="mt-6 inline-flex rounded-xl bg-white px-4 py-2.5 text-[15px] font-medium text-primary transition hover:bg-white/90"
            >
              All platforms →
            </a>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {tiles.map((t) => (
              <div
                key={t.title}
                className="flex flex-col justify-between rounded-card bg-white p-5 text-black"
              >
                <div>
                  {t.logo ? <Logo slug={t.logo} name={t.title} size={40} /> : <Mark size={40} />}
                  <p className="mt-3 text-[17px] font-medium text-black">{t.title}</p>
                  <p className="mt-1 text-[13px] text-[#737373]">{t.sub}</p>
                </div>
                {t.href ? (
                  <a
                    href={t.href}
                    className="mt-6 rounded-xl bg-primary px-3 py-2 text-center text-[14px] font-medium text-white transition hover:brightness-110"
                  >
                    {t.cta}
                  </a>
                ) : (
                  <span className="mt-6 rounded-xl bg-[#EFF3F4] px-3 py-2 text-center text-[14px] text-[#737373]">
                    Soon
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </Section>
  );
}

export function SetupCard() {
  return (
    <Section className="py-24">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_1.1fr] [&>*]:min-w-0">
        <div>
          <Pill dot="success">Set up your own</Pill>
          <TwoTone
            muted="Your agent,"
            ink="in your Fly.io account."
            className="mt-5 text-[36px] leading-[1.1] md:text-[48px]"
          />
          <p className="mt-4 text-[16px] leading-7 text-muted">
            One command on your Mac creates the Sprite in your account, connects your keys through
            hidden prompts (they go straight into Sprites connectors and aren’t kept on your Mac or
            the Sprite), and prints a pairing code.
          </p>
        </div>
        <div className="rounded-panel border border-line bg-surface p-6 md:p-8">
          <CopyCommand command={INSTALL_COMMAND} />
          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <div>
              <p className="text-[14px] font-medium text-ink">You need</p>
              <ul className="mt-2 flex flex-col gap-1.5 text-[14px] text-muted">
                <li>A Fly.io account (Sprites)</li>
                <li>Node.js 22 on your Mac</li>
                <li>One AI key: OpenAI, Anthropic, Gemini or Ollama</li>
              </ul>
            </div>
            <div>
              <p className="text-[14px] font-medium text-ink">Add when you like</p>
              <ul className="mt-2 flex flex-col gap-1.5 text-[14px] text-muted">
                <li>Composio for Gmail, Calendar, Drive</li>
                <li>Jev, Pinecone, Box, Slack, GitHub</li>
                <li>ElevenLabs + Twilio for calls</li>
              </ul>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5 text-[14px]">
            <span className="text-muted">
              About 10 minutes · safe to re-run · <code className="text-ink">--uninstall</code>{' '}
              removes it
            </span>
            <a href="/docs/self-hosting" className="font-medium text-primary hover:underline">
              Read the guide
            </a>
          </div>
        </div>
      </div>
    </Section>
  );
}

export function Footer() {
  const tiles = [
    'gmail',
    'slack',
    'box',
    'github',
    'google-calendar',
    'elevenlabs',
    'pinecone',
    'typesafe',
  ];
  return (
    <footer className="mt-16 overflow-hidden border-t border-line bg-surface">
      <div className="mx-auto max-w-[1180px] px-5 pt-14 md:px-8">
        <div className="flex flex-col justify-between gap-10 md:flex-row">
          <div className="max-w-[340px]">
            <div className="flex items-center gap-2.5">
              <Mark size={30} />
              <span className="text-[17px] font-semibold text-ink">Rusuban</span>
            </div>
            <p className="mt-3 text-[14px] leading-6 text-muted">
              留守番: the one who minds the house while you’re away. It does the work. You say yes.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-10 text-[14px] sm:grid-cols-3">
            <FooterCol
              title="Product"
              links={[
                ['Demo', '/demo'],
                ['Watch it live', '/live'],
                ['Get the app', '/download'],
                ['Set up your own', '/setup'],
              ]}
            />
            <FooterCol
              title="Docs"
              links={[
                ['Overview', '/docs'],
                ['How it works', '/docs/how-it-works'],
                ['Approvals and safety', '/docs/approvals'],
              ]}
            />
            <FooterCol title="Legal" links={[['Privacy', '/privacy']]} />
          </div>
        </div>
        <div className="relative mt-14 h-[140px] md:h-[200px]">
          <p className="pointer-events-none absolute inset-x-0 bottom-[-0.18em] select-none text-center text-[22vw] font-semibold leading-none tracking-[-0.05em] text-tab md:text-[200px]">
            Rusuban
          </p>
          {tiles.map((t, i) => (
            <span
              key={t}
              className="absolute"
              style={{
                left: `${6 + i * 12}%`,
                top: `${[10, 40, 0, 30, 15, 45, 5, 35][i]}%`,
                transform: `rotate(${[-8, 6, -4, 10, -6, 4, -10, 7][i]}deg)`,
              }}
            >
              <Logo slug={t} name={t} size={i % 3 === 0 ? 52 : 42} className="shadow-lg" />
            </span>
          ))}
        </div>
      </div>
      <div className="border-t border-line py-5 text-center text-[12px] text-muted">
        Built for Fly.io Hacksgiving 2026
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <p className="mb-3 font-medium text-ink">{title}</p>
      <ul className="flex flex-col gap-2 text-muted">
        {links.map(([t, h]) => (
          <li key={h}>
            <a href={h} className="hover:text-ink">
              {t}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
