import type { Metadata } from 'next';
import { Section, TwoTone } from '@/components/landing/ui';

export const metadata: Metadata = {
  title: 'Privacy',
  description: 'What Rusuban keeps, where it keeps it, and what never leaves your agent.',
};

const BLOCKS: [string, string[]][] = [
  [
    'Whose agent it is',
    [
      'Each Rusuban agent runs on a Fly.io Sprite in its owner’s own Fly.io account. There is no Rusuban server that holds your data: the apps talk only to your own agent.',
      'The live view on this site shows the developer’s own agent, redacted by that agent before anything leaves it.',
    ],
  ],
  [
    'What your agent keeps, on its own Sprite',
    [
      'A database on the Sprite’s disk holds what it needs to work: the items it found in the accounts you connected (subject lines, senders, short previews), its brief, cards waiting for your OK, its activity log, routines, rules, and the chats you have with it.',
      'Facts it remembers are also stored in your own Pinecone project, one namespace per source. Forgetting a source deletes that namespace and the local copies.',
      'Case evidence and an activity ledger are written to your own Box account.',
    ],
  ],
  [
    'Keys and accounts',
    [
      'API keys and sign-ins are held by Sprites connectors in your Fly.io account, never on the Sprite and never in the apps. The only secrets on the Sprites can verify but not act: the scheduler’s signing keys and the key the agent signs workshop jobs with. Disconnecting a source in the app stops it being read and deletes the items and remembered facts the agent kept from it.',
    ],
  ],
  [
    'The apps (web, iPhone, Android)',
    [
      'The app stores your agent’s address and a device token, in the phone’s secure storage or the browser’s storage, and keeps a copy of Home, Approvals and your chats on the device for up to a day so it opens instantly. It has no analytics, no ads and no tracking.',
      'If you turn on notifications, your agent sends them through Expo’s push service (iPhone and Android) or your browser’s web push service; they say what needs you, not the content of your mail.',
    ],
  ],
  [
    'Services your agent uses',
    [
      'To do its work your agent sends the parts of your data a task needs to the services you connected: the AI model you chose (for example OpenAI), TypeSafe Jev for sorting, Composio for Gmail, Calendar and Drive, and others you add, such as ElevenLabs for calls. Each service handles that data under its own terms.',
      'Nothing is sent, booked or published without your approval, except the routine reading and sorting you set up and the actions a rule you confirmed on a second device allows. Nothing is ever bought or paid by the agent.',
    ],
  ],
  [
    'Emailing an agent',
    [
      'Mail sent to an agent’s own address is read and sorted by that agent, and a reply may be drafted. A reply only goes out after the owner approves it. What you write is never saved to the agent’s memory.',
    ],
  ],
  [
    'Deleting everything',
    [
      'Unpair a device in the app to cancel its token. Run the setup with --uninstall to delete the agent’s Sprites and everything on them.',
    ],
  ],
];

export default function PrivacyPage() {
  return (
    <Section className="py-16">
      <article className="mx-auto max-w-[760px]">
        <TwoTone
          as="h1"
          muted="Privacy,"
          ink="in plain words."
          className="text-[40px] leading-[1.1] md:text-[52px]"
        />
        <p className="mt-3 text-[14px] text-muted">Last updated 26 November 2026</p>
        <div className="mt-10 flex flex-col gap-8">
          {BLOCKS.map(([title, paras]) => (
            <section key={title}>
              <h2 className="text-[20px] font-medium text-ink">{title}</h2>
              {paras.map((p) => (
                <p key={p.slice(0, 40)} className="mt-3 text-[15px] leading-7 text-muted">
                  {p}
                </p>
              ))}
            </section>
          ))}
          <section>
            <h2 className="text-[20px] font-medium text-ink">Contact</h2>
            <p className="mt-3 text-[15px] leading-7 text-muted">
              Questions about this policy: write to{' '}
              <span className="text-ink">rusuban@agentmail.to</span>. The developer reads every
              message.
            </p>
          </section>
        </div>
      </article>
    </Section>
  );
}
