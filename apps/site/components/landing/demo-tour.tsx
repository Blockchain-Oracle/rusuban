'use client';

import { useState } from 'react';
import { cx } from './ui';

/**
 * What /demo's stage shows until the film is published: real captures of the app, one per thing
 * Rusuban does, laid out like the film (the screen, its chapters beside it). It plays by itself
 * (the active chapter's bar fills, then the next screen comes), waits while the pointer or focus
 * is on it, and stays still for people who ask for reduced motion.
 */

type Stop = {
  id: string;
  title: string;
  line: string;
  src: string;
  alt: string;
  href: string;
};

const STOPS: Stop[] = [
  {
    id: 'home',
    title: 'What needs you',
    line: 'Mail, calendar and Slack, sorted by Jev into the few things that need you.',
    src: '/shots/wide/home.webp',
    alt: 'Home: the morning brief, a research answer and the tasks, calendar and money rail',
    href: '/docs/brief',
  },
  {
    id: 'approvals',
    title: 'Your OK, every time',
    line: 'Anything that would leave is a card: approve, edit or deny, with 20 seconds to undo.',
    src: '/shots/wide/approvals.webp',
    alt: 'Approvals: a card for an email reply with Approve, Edit and Deny',
    href: '/docs/approvals',
  },
  {
    id: 'call',
    title: 'A phone call',
    line: 'It calls from its own number. The card shows who, the opening line and what it may agree to.',
    src: '/shots/wide/call-card.webp',
    alt: 'A call card: Rusuban wants to call a business for you, with its opening line and limits',
    href: '/docs/calls',
  },
  {
    id: 'money',
    title: 'Money back',
    line: 'A refund it found in the inbox, with the evidence kept in a Box folder.',
    src: '/shots/wide/case-detail.webp',
    alt: 'A money-back case for Google Play: refund owed, status and timeline',
    href: '/docs/money-back',
  },
  {
    id: 'research',
    title: 'Research',
    line: 'Every quote is checked word for word against its source.',
    src: '/shots/wide/research.webp',
    alt: 'A research brief with quoted sources, each marked as checked',
    href: '/docs/research',
  },
  {
    id: 'errand',
    title: 'Web errands',
    line: 'A real browser does the steps, keeps a picture of each, and stops at the checkout.',
    src: '/shots/wide/errand-detail.webp',
    alt: 'A web errand: add an item to a cart and stop at checkout for approval, with its steps',
    href: '/docs/errands',
  },
  {
    id: 'watcher',
    title: 'Watchers',
    line: 'It keeps an eye on a page or a price and tells you when it changes.',
    src: '/shots/wide/watcher-detail.webp',
    alt: 'A watcher on a book’s price, with what it checks and how often',
    href: '/docs/errands',
  },
  {
    id: 'code',
    title: 'Code',
    line: '“Fix this in my repo” becomes a pull request, opened after you approve the diff.',
    src: '/shots/wide/code-detail.webp',
    alt: 'A code task: Rusuban wants to open a pull request, with the files and checks',
    href: '/docs/code-tasks',
  },
  {
    id: 'tables',
    title: 'Tables and charts',
    line: 'A spreadsheet with its chart, saved to Drive or Box, or downloaded.',
    src: '/shots/wide/tables.webp',
    alt: 'A table of trip costs with a bar chart and Save to Drive, Save to Box and Download',
    href: '/docs/tables',
  },
  {
    id: 'apps',
    title: 'Mini-apps',
    line: 'A small dashboard built on request, published only after you approve.',
    src: '/shots/wide/mini-app-detail.webp',
    alt: 'A mini-app: a money recovered dashboard waiting to be published',
    href: '/docs/mini-apps',
  },
  {
    id: 'papers',
    title: 'Papers',
    line: 'Folders of papers to read, summarise and ask about.',
    src: '/shots/wide/papers.webp',
    alt: 'A folder of research papers with Ask about these papers, Summarise and Find more',
    href: '/docs/papers',
  },
];

export function DemoTour() {
  const [at, setAt] = useState(0);
  const stop = STOPS[at] ?? STOPS[0];
  const next = () => setAt((i) => (i + 1) % STOPS.length);

  return (
    <div className="group/tour grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-6">
      <figure className="flex min-w-0 flex-col gap-3">
        <div className="relative aspect-video overflow-hidden rounded-card bg-white">
          {STOPS.map((s, i) => (
            // biome-ignore lint/performance/noImgElement: a static export serves the captures as they are
            <img
              key={s.id}
              src={s.src}
              alt={i === at ? s.alt : ''}
              aria-hidden={i !== at}
              loading={i === 0 ? 'eager' : 'lazy'}
              className={cx(
                'absolute inset-0 size-full object-cover object-top transition-opacity duration-500',
                i === at ? 'opacity-100' : 'opacity-0',
              )}
            />
          ))}
          <span className="absolute left-3 top-3 rounded-full bg-black/70 px-3 py-1 text-[12px] font-medium text-white backdrop-blur sm:left-4 sm:top-4 sm:text-[13px]">
            Demo video · coming soon
          </span>
        </div>
        <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 text-[14px] text-muted">
          <span>{stop?.line}</span>
          <a href={stop?.href} className="font-medium text-ink hover:underline">
            How it works →
          </a>
        </figcaption>
      </figure>
      <nav aria-label="The app, screen by screen" className="flex min-w-0 flex-col">
        <span className="px-2 pb-2 text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
          The real app · {STOPS.length} screens
        </span>
        {STOPS.map((s, i) => {
          const on = i === at;
          return (
            <button
              key={s.id}
              type="button"
              aria-current={on ? 'true' : undefined}
              onClick={() => setAt(i)}
              className={cx(
                'relative flex items-baseline gap-3 overflow-hidden rounded-xl px-2 py-2 text-left text-[15px] leading-snug transition-colors',
                on ? 'bg-white/12 text-ink' : 'text-ink/75 hover:bg-white/8 hover:text-ink',
              )}
            >
              <span className="w-6 shrink-0 text-[12px] tabular-nums text-cyan">
                {String(i + 1).padStart(2, '0')}
              </span>
              <span>{s.title}</span>
              {on && (
                <span
                  onAnimationEnd={next}
                  className="tour-bar absolute inset-x-0 bottom-0 h-[2px] origin-left bg-cyan group-focus-within/tour:[animation-play-state:paused] group-hover/tour:[animation-play-state:paused]"
                />
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
