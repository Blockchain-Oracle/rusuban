import { Footer, Nav } from '@/components/landing/sections';
import { Mark, TwoTone } from '@/components/landing/ui';

/** Any address the site doesn't have: back to the docs, the live agent or home. */
export default function NotFound() {
  return (
    <div className="dots min-h-screen bg-canvas">
      <Nav />
      <main className="mx-auto flex max-w-[720px] flex-col items-center px-5 py-24 text-center">
        <Mark size={52} />
        <TwoTone
          as="h1"
          muted="Nothing here,"
          ink="but the agent is."
          className="mt-6 text-[40px] leading-[1.1] md:text-[52px]"
        />
        <p className="mt-4 text-[16px] leading-7 text-muted">
          This page doesn’t exist. The docs, the live agent and the setup are one click away.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <a
            href="/docs"
            className="rounded-xl bg-primary px-5 py-3 text-[15px] font-medium text-white"
          >
            Read the docs
          </a>
          <a
            href="/live"
            className="rounded-xl border border-line bg-surface px-5 py-3 text-[15px] font-medium text-ink"
          >
            Watch it live
          </a>
          <a
            href="/"
            className="rounded-xl border border-line bg-surface px-5 py-3 text-[15px] font-medium text-ink"
          >
            Home
          </a>
        </div>
      </main>
      <Footer />
    </div>
  );
}
