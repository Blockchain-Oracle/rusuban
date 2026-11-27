import type { Metadata } from 'next';
import { Section } from '@/components/landing/ui';
import { Landed } from './landed';

export const metadata: Metadata = { title: 'Connected', robots: { index: false } };

/** Where Composio sends the browser after you connect an app (setup, or You → Apps). */
export default function ConnectedPage() {
  return (
    <Section className="py-24">
      <div className="mx-auto max-w-[560px] text-center">
        <Landed />
      </div>
    </Section>
  );
}
