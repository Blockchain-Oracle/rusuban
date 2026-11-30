'use client';

import { useEffect, useState } from 'react';
import { clock, type Film, seconds } from '@/lib/demo';
import { cx } from './ui';

/**
 * The film on /demo: YouTube's no-cookie player (nothing is set until Play) with its chapters
 * beside it. A chapter starts the player at that moment and puts it in the address
 * (/demo?t=58#watch), so a moment can be shared. The site is a static export, so the address is
 * read in the browser.
 */
export function DemoFilm({ film }: { film: Film }) {
  const [start, setStart] = useState<number | null>(null);

  useEffect(() => {
    const t = Number(new URLSearchParams(window.location.search).get('t'));
    if (Number.isInteger(t) && t > 0 && t < seconds(film.length)) setStart(t);
  }, [film]);

  const jump = (at: number) => {
    setStart(at);
    window.history.replaceState(null, '', `?t=${at}#watch`);
  };
  const playing = film.chapters.findLast((c) => start !== null && c.at <= start);

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-6">
      <figure className="flex min-w-0 flex-col gap-3">
        {/* YouTube refuses an embed that arrives without a referrer; the site sends its origin. */}
        <iframe
          key={start ?? 'top'}
          className="aspect-video w-full rounded-card bg-black"
          src={`https://www.youtube-nocookie.com/embed/${film.videoId}?rel=0${start === null ? '' : `&start=${start}&autoplay=1`}`}
          title={`Rusuban: ${film.title}`}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
        <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 text-[14px] text-muted">
          <span>{film.blurb}</span>
          <a
            href={`https://youtu.be/${film.videoId}`}
            className="font-medium text-ink hover:underline"
          >
            Watch on YouTube ↗
          </a>
        </figcaption>
      </figure>
      <nav aria-label="Chapters" className="flex min-w-0 flex-col">
        <span className="px-2 pb-2 text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
          Chapters · {film.length}
        </span>
        {film.chapters.map((c) => {
          const on = c === playing;
          return (
            <button
              key={c.at}
              type="button"
              aria-current={on ? 'true' : undefined}
              onClick={() => jump(c.at)}
              className={cx(
                'flex items-baseline gap-3 rounded-xl px-2 py-2 text-left text-[15px] leading-snug transition-colors',
                on ? 'bg-white/12 text-ink' : 'text-ink/75 hover:bg-white/8 hover:text-ink',
              )}
            >
              <span className="w-11 shrink-0 text-[12px] tabular-nums text-cyan">
                {clock(c.at)}
              </span>
              <span>{c.title}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
