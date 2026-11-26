import type { Metadata } from 'next';
import { Section, TwoTone } from '@/components/landing/ui';

export const metadata: Metadata = { title: 'Connected', robots: { index: false } };

/** Where Composio sends the browser after you link Gmail, Calendar or Drive during setup. */
export default function ConnectedPage() {
  return (
    <Section className="py-24">
      <div className="mx-auto max-w-[560px] text-center">
        <TwoTone
          as="h1"
          muted="Connected."
          ink="You can close this tab."
          className="text-[40px] leading-[1.1]"
        />
        <p className="mt-4 text-[16px] leading-7 text-muted">
          Go back to the terminal: setup carries on by itself.
        </p>
        <p className="mt-6 text-[15px]">
          <a className="font-medium text-primary hover:underline" href="/docs/self-hosting">
            What happens next in setup →
          </a>
        </p>
      </div>
    </Section>
  );
}
