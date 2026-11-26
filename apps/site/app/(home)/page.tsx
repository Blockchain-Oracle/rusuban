import { Hero } from '@/components/landing/hero';
import { LiveFeed } from '@/components/landing/live-feed';
import {
  Approvals,
  Bento,
  BuiltOn,
  Footer,
  GetApp,
  HowItWorks,
  Integrations,
  Nav,
  Problem,
  SetupCard,
} from '@/components/landing/sections';
import { Pill, Section, TwoTone } from '@/components/landing/ui';

/** The landing (surfaces §8): the ChronoTask landing, with Rusuban's real product on it. */
export default function HomePage() {
  return (
    <div className="dots min-h-screen bg-canvas">
      <Nav />
      <main>
        <Hero />
        <BuiltOn />
        <Problem />
        <Approvals />
        <Bento />
        <Section id="live" className="py-24">
          <div className="mb-10 flex flex-col items-center text-center">
            <Pill dot="success">Live</Pill>
            <TwoTone muted="This is Abu’s agent," ink="working right now." className="mt-5 text-[36px] leading-[1.1] md:text-[48px]" />
            <p className="mt-4 max-w-[600px] text-[16px] leading-7 text-muted">
              The real feed from the owner’s agent, redacted by the agent itself. Email it and watch your
              message get sorted and answered, after Abu says yes.
            </p>
          </div>
          <LiveFeed />
        </Section>
        <HowItWorks />
        <Integrations />
        <GetApp />
        <SetupCard />
      </main>
      <Footer />
    </div>
  );
}
