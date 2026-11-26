import type { Metadata } from 'next';
import { CopyCommand } from '@/components/landing/copy-command';
import { Pill, Section, TwoTone } from '@/components/landing/ui';
import { INSTALL_COMMAND, SITE_URL } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Set up your own',
  description: 'One command creates your own Rusuban agent on a Fly.io Sprite in your account.',
};

const STEPS = [
  [
    'Sign in to Fly.io',
    'The setup installs the sprite CLI if it’s missing and opens Fly’s sign-in in your browser.',
  ],
  [
    'Your Sprites',
    'It creates rusuban-agent (and rusuban-workshop for code tasks) in your account, with a public URL protected by app-level sign-in.',
  ],
  [
    'Your keys',
    'Paste each key into a hidden prompt. It goes straight into a Sprites connector, limited to your agent, and isn’t kept on your Mac or the Sprite. Enter skips any service.',
  ],
  [
    'Your accounts',
    'Approve GitHub, Box and Slack in the browser; link Gmail, Calendar and Drive through your own Composio project.',
  ],
  [
    'Deploy and pair',
    'It deploys the agent, checks it answers, and prints a pairing code for the app.',
  ],
];

export default function SetupPage() {
  return (
    <Section className="py-16">
      <div className="mx-auto max-w-[820px]">
        <Pill dot="success">Set up your own</Pill>
        <TwoTone
          as="h1"
          muted="Your own agent,"
          ink="in about ten minutes."
          className="mt-5 text-[40px] leading-[1.1] md:text-[56px]"
        />
        <p className="mt-4 text-[16px] leading-7 text-muted">
          Run this on your Mac. It downloads the current release from this site, checks its SHA-256,
          and walks you through every step. Safe to run again; it only redoes what is missing.
        </p>
        <div className="mt-8">
          <CopyCommand command={INSTALL_COMMAND} />
        </div>
        <ol className="mt-10 flex flex-col gap-4">
          {STEPS.map(([t, d], i) => (
            <li key={t} className="flex gap-4 rounded-card border border-line bg-surface p-5">
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-[14px] font-medium text-white">
                {i + 1}
              </span>
              <div>
                <p className="text-[16px] font-medium text-ink">{t}</p>
                <p className="mt-1 text-[14px] leading-6 text-muted">{d}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-10 rounded-card border border-line bg-surface p-5">
          <p className="text-[16px] font-medium text-ink">Remove it</p>
          <p className="mt-1 text-[14px] leading-6 text-muted">
            Deletes the Sprites this Mac set up and its wake-up schedule; connectors only it used
            are deleted only if you say so.
          </p>
          <div className="mt-3">
            <CopyCommand command={`curl -fsSL ${SITE_URL}/install.sh | sh -s -- --uninstall`} />
          </div>
        </div>
        <p className="mt-8 text-[14px] text-muted">
          Every step in detail:{' '}
          <a className="text-primary hover:underline" href="/docs/self-hosting">
            Self-hosting guide
          </a>
          .
        </p>
      </div>
    </Section>
  );
}
