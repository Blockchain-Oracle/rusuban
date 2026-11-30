import type { Metadata } from 'next';
import { DemoFilm } from '@/components/landing/demo-film';
import { DemoTour } from '@/components/landing/demo-tour';
import { LiveFeed } from '@/components/landing/live-feed';
import { Pill, Section, TwoTone } from '@/components/landing/ui';
import { PUBLISHED } from '@/lib/demo';
import { APP_URL, GITHUB_URL } from '@/lib/site';

const DESCRIPTION =
  'Watch Rusuban do the work, then watch the developer’s own agent live and start one of your own in a few seconds.';

export const metadata: Metadata = {
  title: 'Demo',
  description: DESCRIPTION,
  alternates: { canonical: '/demo' },
  openGraph: {
    title: 'Rusuban · the demo',
    description: DESCRIPTION,
    url: '/demo',
    type: 'website',
  },
};

const outline =
  'inline-flex h-12 items-center gap-2 rounded-xl border border-line bg-surface px-5 text-[15px] font-medium text-ink transition hover:bg-tab';

const YOURS = [
  {
    href: `${APP_URL}/try`,
    kicker: 'On the web',
    title: 'Try it now',
    body: 'An agent of your own in a few seconds. Free for 24 hours, no sign-up.',
  },
  {
    href: '/download',
    kicker: 'On your phone or Mac',
    title: 'Get the app',
    body: 'Android and Mac downloads, and the web app on any device.',
  },
  {
    href: '/setup',
    kicker: 'In your own Fly.io account',
    title: 'Set up your own',
    body: 'One command on a Mac creates the Sprites and prints a pairing code.',
  },
];

/**
 * /demo: the walkthrough film (YouTube's no-cookie player, chapters beside it) on a dark stage;
 * until it is published the stage shows the real app screen by screen, marked "coming soon". Then
 * the developer's own agent, live, and three ways to start yours.
 */
export default function DemoPage() {
  const film = PUBLISHED[0];
  return (
    <>
      <Section className="pt-14 md:pt-20">
        <Pill dot="primary">The demo</Pill>
        <div className="mt-5 grid gap-6 lg:grid-cols-[1.2fr_0.8fr] lg:items-end lg:gap-12">
          <TwoTone
            as="h1"
            muted="Watch Rusuban"
            ink="do the work."
            className="text-balance text-[44px] leading-[1.04] md:text-[68px]"
          />
          <div className="flex flex-col gap-5 lg:pb-2">
            <p className="max-w-[44ch] text-[17px] leading-7 text-muted">
              {film
                ? 'The walkthrough, then my own agent working right now, and three ways to start yours.'
                : 'Every screen below is the real app. Then my own agent working right now, and three ways to start yours.'}
            </p>
            <div className="flex flex-wrap gap-2.5">
              <a
                href={`${APP_URL}/try`}
                className="inline-flex h-12 items-center rounded-xl bg-primary px-5 text-[15px] font-medium text-white shadow-[0_10px_24px_-10px_rgba(9,123,255,0.7)] transition hover:brightness-110"
              >
                Try it now
              </a>
              <a href="/docs" className={outline}>
                Docs
              </a>
              <a href={GITHUB_URL} className={outline}>
                <span
                  aria-hidden
                  className="size-[17px] bg-current [mask:url(/logos/github.svg)_center/contain_no-repeat]"
                />
                Code
              </a>
            </div>
          </div>
        </div>

        <div
          id="watch"
          className="dark mt-12 scroll-mt-24 rounded-panel border border-white/8 bg-[#0B0B0C] p-3 sm:p-5"
        >
          {film ? <DemoFilm film={film} /> : <DemoTour />}
        </div>
      </Section>

      <Section className="pt-24">
        <Pill dot="success">01 · Live</Pill>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-x-10 gap-y-3">
          <TwoTone
            muted="Don’t trust the video."
            ink="Watch the agent."
            className="text-[34px] leading-[1.1] md:text-[44px]"
          />
          <p className="max-w-[46ch] text-[15px] leading-6 text-muted">
            My own agent’s feed, redacted by the agent itself. Email it, and the reply it drafts
            waits for my OK.
          </p>
        </div>
        <div className="mt-8">
          <LiveFeed />
        </div>
        <div className="mt-6 flex flex-wrap gap-x-6 gap-y-1 text-[15px] font-medium">
          <a href="/live" className="text-primary hover:underline">
            Open the full live view →
          </a>
          <a href="/docs/live-view" className="text-primary hover:underline">
            What leaves the agent →
          </a>
        </div>
      </Section>

      <Section className="pb-8 pt-24">
        <Pill dot="orange">02 · Your turn</Pill>
        <TwoTone
          muted="Try it with"
          ink="nothing to set up."
          className="mt-5 text-[34px] leading-[1.1] md:text-[44px]"
        />
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {YOURS.map((card) => (
            <a
              key={card.title}
              href={card.href}
              className="group flex flex-col gap-2 rounded-card border border-line bg-surface p-6 transition hover:border-primary/40 hover:shadow-[0_20px_40px_-28px_rgba(9,123,255,0.6)]"
            >
              <span className="text-[14px] text-muted">{card.kicker}</span>
              <span className="flex items-center gap-1.5 text-[19px] font-medium text-ink">
                {card.title}
                <span className="text-muted transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5">
                  ↗
                </span>
              </span>
              <span className="text-[15px] leading-6 text-muted">{card.body}</span>
            </a>
          ))}
        </div>
      </Section>
    </>
  );
}
