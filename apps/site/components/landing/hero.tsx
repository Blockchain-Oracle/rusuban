'use client';

import { motion, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { APP_URL } from '@/lib/site';
import {
  ApprovalCard,
  AppWindow,
  CallCard,
  ConnectorsTile,
  MoneyCard,
  NeedsYouCard,
} from './fragments';
import { Mark, Pill } from './ui';

/**
 * The hero: the headline settles out of a blur, then the
 * product's real cards fly in around the app window from different sides, overshoot a little and
 * drift. With reduced motion everything is simply there.
 */
export function Hero() {
  const still = useReducedMotion() ?? false;
  return (
    <div className="relative mx-auto flex max-w-[1180px] flex-col items-center px-5 pb-10 pt-14 text-center md:px-8 md:pt-20">
      <motion.div
        initial={still ? false : { opacity: 0, scale: 0.8, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 160, damping: 14 }}
        className="mb-6 rounded-[22px] bg-surface p-3 shadow-[0_20px_40px_-20px_rgba(9,123,255,0.45)]"
      >
        <Mark size={56} />
      </motion.div>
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
        <p className="mt-5 max-w-[640px] text-[17px] leading-7 text-muted md:text-[19px]">
          It sorts your mail, chases refunds, calls businesses, runs errands and writes code, and
          nothing leaves without your OK.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <a
            href={`${APP_URL}/try`}
            className="rounded-xl bg-primary px-5 py-3 text-[15px] font-medium text-white shadow-[0_10px_24px_-10px_rgba(9,123,255,0.7)] transition hover:brightness-110"
          >
            Try it now
          </a>
          <a
            href="/download"
            className="rounded-xl border border-line bg-surface px-5 py-3 text-[15px] font-medium text-ink transition hover:bg-tab"
          >
            Get the app
          </a>
        </div>
        <p className="mt-4 text-[14px] text-muted">
          Your own agent for 24 hours, no sign-up.{' '}
          <a href="/setup" className="text-primary hover:underline">
            Set up your own
          </a>{' '}
          or{' '}
          <a href="/live" className="text-primary hover:underline">
            watch Abu&apos;s live
          </a>
          .
        </p>
      </motion.div>

      {/* The product, assembling. */}
      <div className="relative mt-16 w-full max-w-[920px]">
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
          className="-left-24 top-36 hidden lg:block"
        >
          <NeedsYouCard />
        </Fly>
        <Fly
          still={still}
          from={{ x: 120, y: -60 }}
          delay={1.05}
          drift={6}
          className="-right-28 -top-8 hidden lg:block"
        >
          <ApprovalCard />
        </Fly>
        <Fly
          still={still}
          from={{ x: -100, y: 80 }}
          delay={1.2}
          drift={8}
          className="-bottom-10 -left-16 hidden md:block"
        >
          <MoneyCard />
        </Fly>
        <Fly
          still={still}
          from={{ x: 100, y: 90 }}
          delay={1.35}
          drift={7}
          className="-bottom-12 -right-20 hidden md:block"
        >
          <CallCard />
        </Fly>
        <Fly
          still={still}
          from={{ x: 0, y: 110 }}
          delay={1.5}
          drift={5}
          className="-bottom-20 left-1/2 hidden -translate-x-1/2 lg:block"
        >
          <ConnectorsTile />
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
}: {
  children: ReactNode;
  from: { x: number; y: number };
  delay: number;
  drift: number;
  className?: string;
  still: boolean;
}) {
  return (
    <div className={`absolute z-10 text-left ${className ?? ''}`}>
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
