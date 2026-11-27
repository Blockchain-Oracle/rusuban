import type { Metadata } from 'next';
import { DownloadCards } from '@/components/landing/download';
import { Qr } from '@/components/landing/qr';
import { Pill, Section, TwoTone } from '@/components/landing/ui';
import { SITE_URL } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Get the app',
  description:
    'Rusuban on your phone, in your browser and soon on your Mac: the same agent and the same sign-in everywhere.',
};

export default function DownloadPage() {
  return (
    <Section className="py-16">
      <div className="mx-auto max-w-[980px]">
        <Pill dot="success">Get the app</Pill>
        <TwoTone
          as="h1"
          muted="One agent,"
          ink="every screen you have"
          className="mt-5 text-[40px] md:text-[56px]"
        />
        <p className="mt-4 max-w-[560px] text-[17px] leading-7 text-muted">
          The same agent and the same sign-in on each: your email, then a code. Approve from a
          notification on your phone and watch it finish on your computer.
        </p>
        <div className="mt-10 grid items-start gap-8 lg:grid-cols-[1fr_260px]">
          <DownloadCards />
          <div className="hidden flex-col items-center gap-3 rounded-card border border-line bg-surface p-6 text-center lg:flex">
            <Qr value={`${SITE_URL}/download`} size={180} label="QR code for this page" />
            <p className="text-[14px] font-medium text-ink">On your phone</p>
            <p className="text-[13px] leading-5 text-muted">
              Point the camera here: this page opens with your phone&apos;s app first.
            </p>
          </div>
        </div>
      </div>
    </Section>
  );
}
