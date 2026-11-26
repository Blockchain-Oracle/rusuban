import type { Metadata } from 'next';
import { LiveFeed } from '@/components/landing/live-feed';
import { Pill, Section, TwoTone } from '@/components/landing/ui';
import { APP_URL } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Live',
  description:
    'Abu’s Rusuban agent, working right now: its own redacted feed, refreshed every 20 seconds.',
};

export default function LivePage() {
  return (
    <Section className="py-16">
      <div className="mb-10 flex flex-col items-center text-center">
        <Pill dot="success">Live</Pill>
        <TwoTone
          as="h1"
          muted="Watching"
          ink="Abu’s agent, live."
          className="mt-5 text-[40px] leading-[1.1] md:text-[56px]"
        />
        <p className="mt-4 max-w-[620px] text-[16px] leading-7 text-muted">
          What it is doing right now, with names and messages hidden by the agent itself. Anything
          it wants to send waits for Abu’s OK. It refreshes every 20 seconds while this tab is open.
        </p>
      </div>
      <LiveFeed full />
      <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[15px]">
        <a className="font-medium text-primary hover:underline" href="/docs/live-view">
          What leaves the agent, and what never does →
        </a>
        <a className="font-medium text-primary hover:underline" href={`${APP_URL}/viewer`}>
          Watch it in the app →
        </a>
        <a className="font-medium text-primary hover:underline" href="/setup">
          Set up your own →
        </a>
      </div>
    </Section>
  );
}
