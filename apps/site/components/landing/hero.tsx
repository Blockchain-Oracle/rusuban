'use client';

import { motion, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { APP_URL } from '@/lib/site';
import {
  ApprovalCard,
  AppWindow,
  CallCard,
  CodeCard,
  ConnectorsTile,
  NeedsYouCard,
} from './fragments';
import { Pill } from './ui';

/**
 * The hero: the headline settles out of a blur, then the
 * product's real cards fly in around the app window from different sides, overshoot a little and
 * drift. With reduced motion everything is simply there.
 */
export function Hero() {
  const still = useReducedMotion() ?? false;
  return (
    <div className="relative mx-auto flex max-w-[1180px] flex-col items-center px-5 pb-16 pt-10 text-center md:px-8 md:pt-14">
      <motion.div
        initial={still ? false : { opacity: 0, filter: 'blur(10px)', y: 14 }}
        animate={{ opacity: 1, filter: 'blur(0px)', y: 0 }}
        transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
        className="flex flex-col items-center"
      >
        <Pill dot="success">A personal agent that lives on a Fly.io Sprite</Pill>
        <h1 className="mt-5 max-w-[900px] text-[44px] font-medium leading-[1.04] tracking-[-0.03em] text-muted md:text-[72px]">
          Everything that needs you, <span className="text-ink">handled by your own agent.</span>
        </h1>
        <p className="mt-4 max-w-[560px] text-[16px] leading-7 text-muted md:text-[17px]">
          It tells you what needs you and gets the next step ready. Nothing leaves without your OK.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <a
            href={`${APP_URL}/try`}
            className="rounded-xl bg-primary px-5 py-3 text-[15px] font-medium text-white shadow-[0_10px_24px_-10px_rgba(9,123,255,0.7)] transition hover:brightness-110"
          >
            Try it now <span className="font-normal text-white/75">· free, no sign-up</span>
          </a>
          <a
            href="/download"
            className="rounded-xl border border-line bg-surface px-5 py-3 text-[15px] font-medium text-ink transition hover:bg-tab"
          >
            Get the app
          </a>
          <a
            href="/demo"
            className="inline-flex items-center gap-2 rounded-xl px-4 py-3 text-[15px] font-medium text-primary transition hover:bg-primary/10"
          >
            <svg width="11" height="12" viewBox="0 0 10 11" aria-hidden>
              <path
                d="M1 1.2v8.6a.6.6 0 0 0 .9.5l7.3-4.3a.6.6 0 0 0 0-1L1.9.7a.6.6 0 0 0-.9.5z"
                fill="currentColor"
              />
            </svg>
            Watch the demo
          </a>
        </div>
      </motion.div>

      {/* The product, assembling. */}
      <div className="relative mt-10 w-full max-w-[920px] min-[1440px]:max-w-[760px]">
        <motion.div
          initial={still ? false : { opacity: 0, y: 40, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ delay: 0.35, duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
        >
          <AppWindow className="text-left" />
        </motion.div>
        <Fly
          still={still}
          from={{ x: -120, y: -40 }}
          delay={0.9}
          drift={7}
          className="-left-[20rem] top-0 hidden min-[1440px]:block"
        >
          <NeedsYouCard />
        </Fly>
        <Fly
          still={still}
          from={{ x: 120, y: -60 }}
          delay={1.05}
          drift={6}
          className="-right-[20rem] top-0 hidden min-[1440px]:block"
        >
          <ApprovalCard />
        </Fly>
        <Fly
          still={still}
          from={{ x: 100, y: 90 }}
          delay={1.35}
          drift={7}
          className="-right-[19rem] top-[14.5rem] hidden min-[1440px]:block"
        >
          <CallCard />
        </Fly>
        <Fly
          still={still}
          from={{ x: 0, y: 110 }}
          delay={1.5}
          drift={5}
          className="-left-[17rem] top-[19.5rem] hidden min-[1440px]:block"
        >
          <ConnectorsTile />
        </Fly>
        {/* A code task under the window, in the flow, so the page below makes room for it. */}
        <Fly
          still={still}
          from={{ x: 0, y: 120 }}
          delay={1.65}
          drift={5}
          inFlow
          className="relative mx-auto mt-5 hidden w-fit md:block"
        >
          <CodeCard />
        </Fly>
      </div>
    </div>
  );
}

function Fly({
  children,
  from,
  delay,
  drift,
  className,
  still,
  inFlow = false,
}: {
  children: ReactNode;
  from: { x: number; y: number };
  delay: number;
  drift: number;
  className?: string;
  still: boolean;
  /** Takes up space in the layout instead of floating over it. */
  inFlow?: boolean;
}) {
  return (
    <div className={`${inFlow ? '' : 'absolute'} z-10 text-left ${className ?? ''}`}>
      <motion.div
        initial={
          still
            ? false
            : { opacity: 0, x: from.x, y: from.y, scale: 0.9, rotate: from.x > 0 ? 4 : -4 }
        }
        animate={{ opacity: 1, x: 0, y: 0, scale: 1, rotate: 0 }}
        transition={{ delay, type: 'spring', stiffness: 110, damping: 11 }}
      >
        <motion.div
          animate={still ? undefined : { y: [0, -drift, 0] }}
          transition={{
            delay: delay + 1,
            duration: 5 + drift / 2,
            repeat: Number.POSITIVE_INFINITY,
            ease: 'easeInOut',
          }}
        >
          {children}
        </motion.div>
      </motion.div>
    </div>
  );
}
