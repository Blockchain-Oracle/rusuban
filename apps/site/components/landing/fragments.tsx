import { ArrowUp, ArrowUpRight, CalendarPlus, Check, Plus, Reply, Search } from 'lucide-react';
import { cx, Logo, Mark } from './ui';

/**
 * The product, drawn in HTML: the same cards the app shows (Home, Needs you, an approval card,
 * money found, a call, connections), with an example morning instead of anyone's real inbox. The
 * live section further down shows the owner's real agent, redacted.
 */

export function NeedsYouCard({ className }: { className?: string }) {
  // The Inbox row as the app draws it: who, the summary in one line, one next step, and a check.
  const rows = [
    {
      logo: 'gmail',
      name: 'Gmail',
      who: 'Dana',
      summary: 'Asks to move Thursday’s review to Friday; needs an answer today.',
      step: 'Write a reply',
      Icon: Reply,
    },
    {
      logo: 'slack',
      name: 'Slack',
      who: '#launch',
      summary: 'You’re asked to sign off the final copy before release.',
      step: 'Look into it',
      Icon: Search,
    },
    {
      logo: 'google-calendar',
      name: 'Calendar',
      who: 'Two meetings',
      summary: 'Design review and 1:1 both at 15:00 tomorrow.',
      step: 'Move one',
      Icon: CalendarPlus,
    },
  ];
  return (
    <div
      className={cx(
        'w-[300px] rounded-card border border-line bg-surface p-4 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.25)]',
        className,
      )}
    >
      <div className="mb-3 flex items-center justify-between">
        <span className="text-[13px] font-medium text-ink">Needs you</span>
        <span className="text-[11px] text-muted">sorted by Jev</span>
      </div>
      <div className="flex flex-col gap-3">
        {rows.map((r) => (
          <div key={r.who} className="flex items-start gap-2.5">
            <Logo slug={r.logo} name={r.name} size={28} />
            <div className="min-w-0 flex-1">
              <p className="text-[12.5px] font-medium text-ink">{r.who}</p>
              <p className="text-[11.5px] leading-[15px] text-muted">{r.summary}</p>
              <span className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-primary px-1.5 py-0.5 text-[10.5px] font-medium text-white">
                <r.Icon size={10} strokeWidth={2.4} /> {r.step}
              </span>
            </div>
            <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-line text-muted">
              <Check size={10} strokeWidth={2.4} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ApprovalCard({ className }: { className?: string }) {
  return (
    <div
      className={cx(
        'w-[300px] rounded-card border border-line bg-surface p-4 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.25)]',
        className,
      )}
    >
      <div className="mb-2 flex items-center gap-2">
        <Logo slug="gmail" name="Gmail" size={24} />
        <span className="text-[13px] font-medium text-ink">Reply in a thread</span>
        <span className="ml-auto text-[11px] text-muted">waits for you</span>
      </div>
      <dl className="mb-3 grid grid-cols-[52px_1fr] gap-y-1 text-[12px]">
        <dt className="text-muted">To</dt>
        <dd className="text-ink">dana@northwind.co</dd>
        <dt className="text-muted">Message</dt>
        <dd className="text-ink">Friday 10:00 works. See you then.</dd>
      </dl>
      <p className="mb-3 rounded-lg bg-tab px-2.5 py-1.5 text-[11px] text-muted">
        Because you said “propose Friday morning”
      </p>
      <div className="flex gap-2">
        <span className="rounded-lg bg-tab px-3 py-1.5 text-[12px] text-ink">Edit</span>
        <span className="rounded-lg bg-tab px-3 py-1.5 text-[12px] text-ink">Deny</span>
        <span className="ml-auto rounded-lg bg-primary px-3 py-1.5 text-[12px] font-medium text-white">
          Approve
        </span>
      </div>
    </div>
  );
}

export function MoneyCard({ className }: { className?: string }) {
  return (
    <div
      className={cx(
        'w-[230px] rounded-card p-4 text-black shadow-[0_18px_40px_-18px_rgba(252,156,6,0.6)]',
        className,
      )}
      style={{ background: 'linear-gradient(135deg, #FC9C06, #FDC93A)' }}
    >
      <p className="text-[13px] font-medium">Money found</p>
      <p className="mt-1 text-[34px] font-semibold leading-none tracking-tight">$412</p>
      <p className="mt-1 text-[12px] text-black/70">owed to you · 4 open cases</p>
      <div className="mt-3 flex gap-2">
        <span className="rounded-full bg-white/50 px-3 py-1 text-[12px]">Review</span>
        <span className="rounded-full bg-black/10 px-3 py-1 text-[12px]">Scan again</span>
      </div>
    </div>
  );
}

export function CallCard({ className }: { className?: string }) {
  return (
    <div
      className={cx(
        'w-[260px] rounded-card bg-night p-4 text-white shadow-[0_18px_40px_-18px_rgba(0,0,0,0.5)]',
        className,
      )}
    >
      <div className="mb-2 flex items-center gap-2">
        <span className="relative flex size-2">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-70" />
          <span className="relative inline-flex size-2 rounded-full bg-success" />
        </span>
        <span className="text-[13px] font-medium">Calling Bolt support</span>
        <span className="ml-auto text-[11px] text-white/50">02:41</span>
      </div>
      <p className="text-[12px] leading-5 text-white/80">
        <span className="text-cyan">Rusuban:</span> Hi, I’m an AI assistant calling for Abu about a
        refund…
      </p>
      <p className="mt-1 text-[12px] leading-5 text-white/60">
        <span className="text-white/80">Bolt:</span> I can see it. $18, back in 3–5 days.
      </p>
    </div>
  );
}

export function ConnectorsTile({ className }: { className?: string }) {
  const logos = [
    'gmail',
    'google-calendar',
    'slack',
    'box',
    'github',
    'elevenlabs',
    'pinecone',
    'typesafe',
  ];
  return (
    <div
      className={cx(
        'w-[200px] rounded-card border border-line bg-surface p-3 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.25)]',
        className,
      )}
    >
      <p className="mb-2 text-[12px] text-muted">via Sprites connectors</p>
      <div className="grid grid-cols-4 gap-2">
        {logos.map((l) => (
          <Logo key={l} slug={l} name={l} size={36} />
        ))}
      </div>
    </div>
  );
}

/** The web app's Home, small: sidebar, greeting, the three card moods. */
export function AppWindow({ className }: { className?: string }) {
  return (
    <div
      className={cx(
        'overflow-hidden rounded-panel border border-line bg-surface shadow-[0_40px_80px_-30px_rgba(0,0,0,0.35)]',
        className,
      )}
    >
      <div className="flex h-9 items-center gap-1.5 border-b border-line px-4">
        <span className="size-2.5 rounded-full bg-[#FF5F57]" />
        <span className="size-2.5 rounded-full bg-[#FEBC2E]" />
        <span className="size-2.5 rounded-full bg-[#28C840]" />
        <span className="ml-3 text-[11px] text-muted">Rusuban · Home</span>
        <span className="ml-auto flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-[10px] text-ink">
          <span className="size-1.5 rounded-full bg-success" /> Awake
        </span>
      </div>
      <div className="flex">
        <aside className="hidden w-[150px] shrink-0 flex-col gap-1 border-r border-line p-3 sm:flex">
          <div className="mb-2 flex items-center gap-2">
            <Mark size={20} />
            <span className="text-[12px] font-semibold text-ink">Rusuban</span>
          </div>
          {[
            ['Home', 0],
            ['Inbox', 12],
            ['Approvals', 2],
            ['Work', 3],
            ['You', 0],
          ].map(([label, n], i) => (
            <div
              key={label}
              className={cx(
                'flex items-center rounded-lg px-2 py-1.5 text-[11px]',
                i === 0 ? 'bg-tab font-medium text-ink' : 'text-muted',
              )}
            >
              {label}
              {n ? (
                <span className="ml-auto rounded bg-primary px-1 text-[9px] text-white">{n}</span>
              ) : null}
            </div>
          ))}
          <p className="mt-3 px-2 text-[9px] uppercase tracking-[1.2px] text-muted">Threads</p>
          {['Friday money check', 'Refund from Bolt'].map((t) => (
            <p key={t} className="truncate px-2 py-1 text-[10.5px] text-muted">
              # {t}
            </p>
          ))}
        </aside>
        {/* Home is the agent's own thread: its notes as things come in, then the ask box. */}
        <div className="dots flex min-w-0 flex-1 flex-col gap-3 bg-canvas p-4">
          <Note
            logo="gmail"
            name="Gmail"
            who="Dana"
            meta="Gmail · 08:12"
            needs
            text="Dana asks to move Thursday’s review to Friday at 10:00 and needs an answer today."
            step={{ Icon: Reply, label: 'Write a reply' }}
          />
          <Note
            logo="exa"
            name="Research"
            who="Research"
            meta="09:40"
            text="Research ready: intermittent fasting led to slightly more weight loss in short trials, none in long ones. 8 quotes checked against 5 sources."
            step={{ Icon: ArrowUpRight, label: 'Open' }}
          />
          <div className="mt-auto flex items-center gap-2 rounded-2xl border border-line bg-surface px-3 py-2">
            <Plus size={12} className="text-primary" />
            <span className="flex-1 text-[11px] text-muted">Ask your agent anything…</span>
            <span className="flex size-5 items-center justify-center rounded-md bg-tab text-muted">
              <ArrowUp size={10} />
            </span>
          </div>
        </div>
        <div className="hidden w-[190px] shrink-0 flex-col gap-2.5 border-l border-line bg-canvas p-3 md:flex">
          <div className="rounded-xl bg-primary p-3 text-white">
            <p className="text-[10px] text-white/80">Waiting for your OK</p>
            <p className="text-[20px] font-semibold leading-6">2</p>
            <p className="truncate text-[10px] text-white/80">Reply to Dana · Call Bolt</p>
          </div>
          <div className="rounded-xl border border-line bg-surface p-2.5">
            <p className="mb-1.5 text-[10.5px] font-medium text-ink">Tasks</p>
            {[
              ['Research: fasting vs calorie cuts', 'Done', 'bg-success'],
              ['Watch: jacket under $120', 'Working', 'bg-cyan'],
              ['Bolt refund $18', 'Needs you', 'bg-orange'],
            ].map(([t, st, dot]) => (
              <div key={t} className="mb-1.5">
                <p className="truncate text-[10px] text-ink">{t}</p>
                <p className="flex items-center gap-1 text-[9px] text-muted">
                  <span className={cx('size-1.5 rounded-full', dot)} /> {st}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** One of the agent's notes in its thread, as the app draws it. */
function Note({
  logo,
  name,
  who,
  meta,
  needs,
  text,
  step,
}: {
  logo: string;
  name: string;
  who: string;
  meta: string;
  needs?: boolean;
  text: string;
  step: { Icon: typeof Reply; label: string };
}) {
  return (
    <div className="flex items-start gap-2">
      <Logo slug={logo} name={name} size={24} />
      <div className="min-w-0 flex-1">
        <p className="mb-1 flex items-center gap-1.5 text-[10.5px]">
          <span className="font-medium text-ink">{who}</span>
          <span className="text-muted">{meta}</span>
          {needs ? (
            <span className="flex items-center gap-1 rounded-full bg-tab px-1.5 text-[9px] text-ink">
              <span className="size-1.5 rounded-full bg-orange" /> Needs you
            </span>
          ) : null}
        </p>
        <p className="rounded-xl border border-line bg-surface px-2.5 py-2 text-[11px] leading-[15px] text-ink">
          {text}
        </p>
        <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-[10px] text-ink">
          <step.Icon size={10} className="text-primary" /> {step.label}
        </span>
      </div>
    </div>
  );
}

/** A code task at the point it stops for you: the diff, the tests, and the draft PR waiting. */
export function CodeCard({ className }: { className?: string }) {
  const diff = [
    { sign: '+', text: "import { rateLimit } from '../lib/limit';" },
    { sign: '-', text: "app.post('/api/login', login);" },
    { sign: '+', text: "app.post('/api/login', rateLimit({ max: 5, per: '1m' }), login);" },
  ];
  return (
    <div
      className={cx(
        'w-[440px] max-w-full rounded-card bg-night p-4 text-white shadow-[0_24px_50px_-20px_rgba(0,0,0,0.55)]',
        className,
      )}
    >
      <div className="mb-3 flex items-center gap-2">
        <Logo slug="github" name="GitHub" size={24} />
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium">Rate-limit /api/login</p>
          <p className="text-[11px] text-white/50">abu/kitchen · 2 files · +21 −1</p>
        </div>
        <span className="ml-auto shrink-0 text-[11px] text-white/50">waits for you</span>
      </div>
      <div className="overflow-hidden rounded-lg border border-white/10 bg-black/40 font-mono text-[11px] leading-[19px]">
        <p className="border-b border-white/10 px-3 py-1 text-white/45">src/routes/login.ts</p>
        {diff.map((d) => (
          <p
            key={d.text}
            className={cx(
              'truncate px-3',
              d.sign === '+' ? 'bg-success/15 text-[#7EE2A8]' : 'bg-danger/15 text-[#FF9A86]',
            )}
          >
            <span className="mr-2 select-none opacity-60">{d.sign}</span>
            {d.text}
          </p>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <span className="flex items-center gap-1.5 text-[12px] text-white/75">
          <span className="size-1.5 rounded-full bg-success" /> npm test · 14 passed
        </span>
        <span className="ml-auto rounded-lg bg-white/10 px-3 py-1.5 text-[12px]">View diff</span>
        <span className="rounded-lg bg-primary px-3 py-1.5 text-[12px] font-medium">
          Open draft PR
        </span>
      </div>
    </div>
  );
}
