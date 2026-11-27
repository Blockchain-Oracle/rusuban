'use client';

import { useEffect, useState } from 'react';
import { APK_URL, APP_URL, MAC_DMG_URL, TESTFLIGHT_URL } from '@/lib/site';
import { Logo, Mark } from './ui';

type Platform = 'iphone' | 'android' | 'web' | 'mac';

interface Card {
  id: Platform;
  title: string;
  logo: string | null;
  line: string;
  href: string | null;
  cta: string;
  /** What to say when there is nothing to install yet. */
  wait?: string;
  /** A short how-to under the button. */
  note?: string;
}

const CARDS: Card[] = [
  {
    id: 'iphone',
    title: 'iPhone',
    logo: 'apple',
    line: 'Through TestFlight, Apple’s beta app.',
    href: TESTFLIGHT_URL,
    cta: 'Join on TestFlight',
    wait: 'In Apple’s beta review. Use the web app on your iPhone meanwhile.',
  },
  {
    id: 'android',
    title: 'Android',
    logo: 'android',
    line: 'Install the app file directly (allow installs from your browser when asked).',
    href: APK_URL,
    cta: 'Download for Android',
  },
  {
    id: 'web',
    title: 'Web app',
    logo: null,
    line: 'Any browser, nothing to install. Add it to your Home Screen for notifications.',
    href: APP_URL,
    cta: 'Open the web app',
  },
  {
    id: 'mac',
    title: 'Mac',
    logo: 'apple',
    line: 'For Apple silicon Macs (M1 or later), macOS 13 or newer. What needs you sits in the menu bar, with native notifications.',
    href: MAC_DMG_URL,
    cta: 'Download for Mac',
    note: 'Not notarized by Apple yet, so the first open says Apple can’t verify it. Click Done, then System Settings → Privacy & Security → Open Anyway.',
  },
];

function detect(): Platform | null {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iphone';
  if (/Android/i.test(ua)) return 'android';
  if (/Macintosh/i.test(ua)) return 'mac';
  return 'web';
}

/** One card per platform, this device's first, each saying honestly what it can do today. */
export function DownloadCards() {
  const [mine, setMine] = useState<Platform | null>(null);
  useEffect(() => setMine(detect()), []);
  const cards = mine
    ? [...CARDS].sort((a, b) => (a.id === mine ? -1 : b.id === mine ? 1 : 0))
    : CARDS;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {cards.map((c) => (
        <div
          key={c.id}
          className={`flex flex-col justify-between gap-6 rounded-card border bg-surface p-6 ${
            c.id === mine
              ? 'border-primary shadow-[0_12px_30px_-18px_rgba(9,123,255,0.6)]'
              : 'border-line'
          }`}
        >
          <div className="flex items-start gap-4">
            {c.logo ? <Logo slug={c.logo} name={c.title} size={48} /> : <Mark size={48} />}
            <div>
              <p className="flex items-center gap-2 text-[18px] font-medium text-ink">
                {c.title}
                {c.id === mine ? (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[12px] font-medium text-primary">
                    This device
                  </span>
                ) : null}
              </p>
              <p className="mt-1 text-[14px] leading-6 text-muted">{c.line}</p>
            </div>
          </div>
          {c.href ? (
            <div className="flex flex-col gap-2">
              <a
                href={c.href}
                className="rounded-xl bg-primary px-4 py-2.5 text-center text-[15px] font-medium text-white transition hover:brightness-110"
              >
                {c.cta}
              </a>
              {c.note ? <p className="text-[12px] leading-5 text-muted">{c.note}</p> : null}
            </div>
          ) : (
            <p className="rounded-xl bg-tab px-4 py-2.5 text-center text-[14px] text-muted">
              {c.wait}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
