import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { DURUSTO_BRAND_NAME, DURUSTO_TAGLINE } from './DurustoLogo';

export const BRAND_INTRO_SESSION_KEY = 'durusto_brand_intro_seen_v1';

interface BrandIntroSplashProps {
  /** True once genuine app initialization (auth + route readiness) finishes. */
  ready: boolean;
  onComplete: () => void;
}

export function shouldShowBrandIntro(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(BRAND_INTRO_SESSION_KEY) !== '1';
  } catch {
    return false;
  }
}

export function markBrandIntroSeen(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(BRAND_INTRO_SESSION_KEY, '1');
  } catch {
    // ignore storage restriction errors
  }
}

/**
 * Art-directed, cinematic first-visit brand introduction for DURUSTO.
 *
 * P0 Interaction Guarantees:
 * - Auto-dismiss timers are stored in refs and NEVER include `exiting` in effect
 *   dependencies (fixes the React re-render cleanup bug that previously left an
 *   invisible `opacity: 0; pointer-events: auto` layer stuck at `z-[120]`).
 * - The instant dismissal begins (`exiting === true`), `pointerEvents: 'none'`
 *   is applied immediately so zero frames can ever intercept clicks or touches.
 * - Clicking/tapping `Skip` (or pressing Enter/Space on it) clears all timers,
 *   marks the session seen, and calls `onComplete()` synchronously with zero delay.
 * - Plays once per browser session, ties to genuine app readiness (`ready`),
 *   respects `prefers-reduced-motion`, and exposes a hard safety timeout.
 */
export const BrandIntroSplash: React.FC<BrandIntroSplashProps> = ({
  ready,
  onComplete,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [minHoldDone, setMinHoldDone] = useState(false);
  const [exiting, setExiting] = useState(false);

  const completedRef = useRef(false);
  const exitingRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  const exitTimerRef = useRef<number | null>(null);
  const watchdogTimerRef = useRef<number | null>(null);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const clearTimers = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    if (watchdogTimerRef.current !== null) {
      window.clearTimeout(watchdogTimerRef.current);
      watchdogTimerRef.current = null;
    }
  }, []);

  const finishImmediately = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    exitingRef.current = true;
    clearTimers();
    markBrandIntroSeen();
    setExiting(true);
    onCompleteRef.current();
  }, [clearTimers]);

  // Brief choreographed hold aligned with genuine initialization.
  useEffect(() => {
    const holdMs = prefersReducedMotion ? 450 : 1450;
    const timer = window.setTimeout(() => setMinHoldDone(true), holdMs);
    return () => window.clearTimeout(timer);
  }, [prefersReducedMotion]);

  // Auto-exit once BOTH app readiness and brief brand reveal hold complete.
  // Deliberately excludes `exiting` from deps so setExiting(true) cannot cancel exitTimerRef.
  useEffect(() => {
    if (!ready || !minHoldDone || exitingRef.current || completedRef.current) return;
    exitingRef.current = true;
    markBrandIntroSeen();
    setExiting(true);
    const exitMs = prefersReducedMotion ? 40 : 320;
    exitTimerRef.current = window.setTimeout(() => {
      if (!completedRef.current) {
        completedRef.current = true;
        onCompleteRef.current();
      }
    }, exitMs);
  }, [minHoldDone, prefersReducedMotion, ready]);

  // Hard safety watchdog: even if initialization stalls unexpectedly, guarantee
  // the splash can never permanently trap the user.
  useEffect(() => {
    watchdogTimerRef.current = window.setTimeout(() => {
      finishImmediately();
    }, 6500);
    return () => {
      clearTimers();
    };
  }, [clearTimers, finishImmediately]);

  // Support Escape key as an accessible fast-dismiss shortcut.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finishImmediately();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [finishImmediately]);

  const ease = [0.16, 1, 0.3, 1] as const;

  return (
    <motion.div
      data-testid="durusto-brand-intro"
      data-exiting={exiting ? 'true' : 'false'}
      role="dialog"
      aria-modal="false"
      aria-label={`${DURUSTO_BRAND_NAME} — ${DURUSTO_TAGLINE}`}
      initial={{ opacity: 1 }}
      animate={{ opacity: exiting ? 0 : 1 }}
      transition={{ duration: prefersReducedMotion ? 0.01 : 0.3, ease }}
      style={{ pointerEvents: exiting ? 'none' : 'auto' }}
      className="fixed inset-0 z-[120] flex flex-col items-center justify-center overflow-hidden bg-[#051617] px-6 text-center text-[#EAF3F2] select-none"
    >
      {/* Restrained architectural ambient surface (zero flashy glow or particles) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_44%,rgba(19,82,80,0.46)_0%,rgba(7,31,32,0.88)_52%,rgba(4,16,17,1)_100%)]"
      />
      {/* Subtle architectural horizon rule */}
      <motion.div
        aria-hidden="true"
        initial={prefersReducedMotion ? { scaleX: 1, opacity: 0.22 } : { scaleX: 0, opacity: 0 }}
        animate={{ scaleX: 1, opacity: 0.22 }}
        transition={{ duration: prefersReducedMotion ? 0.01 : 0.85, ease }}
        className="pointer-events-none absolute inset-x-0 top-1/2 h-px origin-center bg-gradient-to-r from-transparent via-[#7ADBD1] to-transparent"
      />

      {/* Core Brand Composition */}
      <div className="relative z-10 flex w-full max-w-lg flex-col items-center">
        {/* Framed Emblem Reveal */}
        <motion.div
          initial={prefersReducedMotion ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.88 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : 0.55, ease }}
          className="relative flex h-24 w-24 items-center justify-center sm:h-28 sm:w-28"
        >
          {/* Quiet hairline geometric ring frame */}
          <motion.div
            aria-hidden="true"
            initial={prefersReducedMotion ? { opacity: 0.35, scale: 1 } : { opacity: 0, scale: 0.82 }}
            animate={{ opacity: 0.35, scale: 1 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : 0.7, delay: prefersReducedMotion ? 0 : 0.08, ease }}
            className="pointer-events-none absolute -inset-3 rounded-[28px] border border-[#7ADBD1]/45"
          />

          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 64 64"
            className="h-full w-full drop-shadow-[0_14px_30px_rgba(0,0,0,0.45)]"
            aria-hidden="true"
            focusable="false"
          >
            <rect width="64" height="64" rx="16" fill="#0F5C5A" />
            <rect
              x="1"
              y="1"
              width="62"
              height="62"
              rx="15"
              fill="none"
              stroke="#7ADBD1"
              strokeOpacity="0.28"
              strokeWidth="1"
            />
            {/* Left supportive hand */}
            <motion.path
              d="M16 40C16 28.5 23.2 19 32 16.2C27.2 21 24.4 27.6 24.4 34.4C24.4 40.4 27.6 44.5 32 46.8C22.9 46.4 16 44.3 16 40Z"
              fill="#EAF3F2"
              initial={prefersReducedMotion ? { opacity: 1, x: 0 } : { opacity: 0, x: -5 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : 0.52, delay: prefersReducedMotion ? 0 : 0.1, ease }}
            />
            {/* Right supportive hand */}
            <motion.path
              d="M48 40C48 28.5 40.8 19 32 16.2C36.8 21 39.6 27.6 39.6 34.4C39.6 40.4 36.4 44.5 32 46.8C41.1 46.4 48 44.3 48 40Z"
              fill="#7ADBD1"
              initial={prefersReducedMotion ? { opacity: 1, x: 0 } : { opacity: 0, x: 5 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : 0.52, delay: prefersReducedMotion ? 0 : 0.1, ease }}
            />
            {/* Keystone trust diamond interlocking both hands */}
            <motion.path
              d="M32 25.5L36.5 32L32 38.5L27.5 32Z"
              fill="#F5B82E"
              initial={prefersReducedMotion ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.45 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : 0.42, delay: prefersReducedMotion ? 0 : 0.34, ease }}
              style={{ transformOrigin: '32px 32px' }}
            />
          </svg>
        </motion.div>

        {/* Dominant Brand Wordmark */}
        <motion.h1
          initial={prefersReducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : 0.48, delay: prefersReducedMotion ? 0 : 0.28, ease }}
          className="font-display mt-8 text-4xl font-extrabold tracking-[0.2em] text-[#FFFFFF] pl-[0.2em] sm:text-5xl md:text-6xl"
        >
          {DURUSTO_BRAND_NAME}
        </motion.h1>

        {/* Refined Connector Line */}
        <motion.div
          aria-hidden="true"
          initial={prefersReducedMotion ? { scaleX: 1, opacity: 1 } : { scaleX: 0, opacity: 0 }}
          animate={{ scaleX: 1, opacity: 1 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : 0.48, delay: prefersReducedMotion ? 0 : 0.46, ease }}
          className="mt-4 h-[1.5px] w-16 origin-center bg-[#F5B82E]/85 sm:w-20"
        />

        {/* Official Locked Tagline */}
        <motion.p
          initial={prefersReducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : 0.44, delay: prefersReducedMotion ? 0 : 0.56, ease }}
          className="mt-4 max-w-md text-balance text-sm font-medium tracking-[0.04em] text-[#C5DCDA] sm:text-base"
        >
          {DURUSTO_TAGLINE}
        </motion.p>

        {/* Honest loading status only when real app init is still in progress */}
        {!ready && (
          <p className="mt-8 text-xs tracking-[0.03em] text-[#83A4A2]">
            Preparing your workspace…
          </p>
        )}
      </div>

      {/* Immediate, always-responsive Skip control */}
      <button
        type="button"
        data-testid="brand-intro-skip"
        onClick={finishImmediately}
        onPointerUp={finishImmediately}
        className="absolute bottom-8 z-20 inline-flex min-h-[44px] min-w-[88px] items-center justify-center rounded-xl border border-[#7ADBD1]/30 bg-[#0C2B2D]/70 px-5 text-xs font-semibold tracking-[0.06em] text-[#EAF3F2] backdrop-blur-sm transition-colors hover:border-[#7ADBD1]/70 hover:bg-[#143D40] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFC233] cursor-pointer"
      >
        Skip
      </button>
    </motion.div>
  );
};
