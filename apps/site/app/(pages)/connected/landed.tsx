'use client';

import { useEffect, useState } from 'react';
import { TwoTone } from '@/components/landing/ui';
import { APP_URL } from '@/lib/site';

/** Names people know for Composio's slugs that don't read as words. */
const NAMES: Record<string, string> = {
  googlecalendar: 'Google Calendar',
  googledrive: 'Google Drive',
  googledocs: 'Google Docs',
  googlesheets: 'Google Sheets',
  github: 'GitHub',
  hackernews: 'Hacker News',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
};

function OpenApp() {
  return (
    <p className="mt-6 text-[15px]">
      <a className="font-medium text-primary hover:underline" href={APP_URL}>
        Open Rusuban →
      </a>
    </p>
  );
}

/**
 * Where an app's sign-in sends the browser. From the app's You → Apps it carries `?app=notion`
 * (the agent picks the sign-in up by itself); from the installer it carries nothing.
 */
export function Landed() {
  const [app, setApp] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const slug = q.get('app');
    if (slug && /^[a-z0-9_]{2,60}$/.test(slug))
      setApp(NAMES[slug] ?? slug.charAt(0).toUpperCase() + slug.slice(1));
    setFailed(/fail|error|denied/i.test(`${q.get('status') ?? ''}${q.get('error') ?? ''}`));
  }, []);

  if (failed)
    return (
      <>
        <TwoTone
          as="h1"
          muted="That sign-in"
          ink="didn’t go through."
          className="text-[40px] leading-[1.1]"
        />
        <p className="mt-4 text-[16px] leading-7 text-muted">
          Close this tab and press Try again in Rusuban.
        </p>
        <OpenApp />
      </>
    );
  return (
    <>
      <TwoTone
        as="h1"
        muted={app ? `${app} is connected.` : 'Connected.'}
        ink="You can close this tab."
        className="text-[40px] leading-[1.1]"
      />
      <p className="mt-4 text-[16px] leading-7 text-muted">
        {app
          ? `Go back to Rusuban: your agent picks it up within a few seconds and tells you what it can do in ${app} now.`
          : 'Go back to the terminal: setup carries on by itself.'}
      </p>
      {app ? (
        <OpenApp />
      ) : (
        <p className="mt-6 text-[15px]">
          <a className="font-medium text-primary hover:underline" href="/docs/self-hosting">
            What happens next in setup →
          </a>
        </p>
      )}
    </>
  );
}
