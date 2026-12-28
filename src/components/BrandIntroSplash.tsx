import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { DURUSTO_BRAND_NAME, DURUSTO_TAGLINE } from './DurustoLogo';

export const BRAND_INTRO_SESSION_KEY = 'durusto_brand_intro_seen_v1';
export const BRAND_INTRO_MIN_VISIBLE_MS = 2100;
export const BRAND_INTRO_REDUCED_MIN_VISIBLE_MS = 650;
export const BRAND_INTRO_EXIT_MS = 380;
export const BRAND_INTRO_SAFETY_TIMEOUT_MS = 6500;

/**
 * In-memory module guard ensuring the splash never replays twice in one document
 * lifetime even under React Strict Mode, auth refreshes, or restricted sessionStorage.
 */
let brandIntroCompletedInMemory = false;

interface BrandIntroSplashProps {
  /** True once genuine app initialization (auth + route readiness) finishes. */
  ready: boolean;
  onComplete: () => void;
}

export function shouldShowBrandIntro(): boolean {
  if (typeof window === 'undefined' || brandIntroCompletedInMemory) return false;
  try {
    return window.sessionStorage.getItem(BRAND_INTRO_SESSION_KEY) !== '1';
  } catch {
    return !brandIntroCompletedInMemory;
  }
}

export function markBrandIntroSeen(): void {
  brandIntroCompletedInMemory = true;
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
 * Lifecycle & Interaction Guarantees:
 * - Mounted in ONE stable tree position in App.tsx and portaled to `document.body`,
 *   preventing unmount/remount double appearances when `authReady` resolves.
 * - Remains genuinely visible for at least 2,100 ms (650 ms reduced-motion) so the
 *   emblem, wordmark, and tagline are read comfortably before smoothly fading out.
 * - Never restarts on auth updates, re-renders, or route navigation.
 * - Coordinates `#root` inert state strictly while visible and immediately unlocks
 *   on exit, Skip, Escape, or unmount — zero stuck invisible overlays.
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
  const holdTimerRef = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const watchdogTimerRef = useRef<number | null>(null);
  const rootWasInertRef = useRef(false);
  const mountedAtRef = useRef<number>(
    typeof performance !== 'undefined' ? performance.now() : Date.now()
  );

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const unlockRoot = useCallback(() => {
    if (typeof document === 'undefined') return;
    const rootEl = document.getElementById('root');
    if (rootEl && !rootWasInertRef.current) {
      rootEl.removeAttribute('inert');
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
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
    unlockRoot();
    setExiting(true);
    onCompleteRef.current();
  }, [clearTimers, unlockRoot]);

  // Isolate background #root while the splash is actively covering the screen.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const rootEl = document.getElementById('root');
    rootWasInertRef.current = Boolean(rootEl?.hasAttribute('inert'));
    if (rootEl && !exitingRef.current) {
      rootEl.setAttribute('inert', '');
    }
    return () => {
      unlockRoot();
    };
  }, [unlockRoot]);

  // Measure actual elapsed display time from initial mount (never restarts on auth changes).
  useEffect(() => {
    const targetMs = prefersReducedMotion
      ? BRAND_INTRO_REDUCED_MIN_VISIBLE_MS
      : BRAND_INTRO_MIN_VISIBLE_MS;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const remainingMs = Math.max(0, targetMs - (now - mountedAtRef.current));

    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      setMinHoldDone(true);
    }, remainingMs);

    return () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    };
  }, [prefersReducedMotion]);

  // Begin smooth exit once BOTH genuine app readiness and minimum display time finish.
  // Deliberately excludes `exiting` from deps so setExiting(true) cannot cancel exitTimerRef.
  useEffect(() => {
    if (!ready || !minHoldDone || exitingRef.current || completedRef.current) return;
    exitingRef.current = true;
    markBrandIntroSeen();
    unlockRoot();
    setExiting(true);
    const exitMs = prefersReducedMotion ? 50 : BRAND_INTRO_EXIT_MS;
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      if (!completedRef.current) {
        completedRef.current = true;
        onCompleteRef.current();
      }
    }, exitMs);
  }, [minHoldDone, prefersReducedMotion, ready, unlockRoot]);

  // Hard safety watchdog so stalled networking or auth can never trap the user.
  useEffect(() => {
    watchdogTimerRef.current = window.setTimeout(() => {
      finishImmediately();
    }, BRAND_INTRO_SAFETY_TIMEOUT_MS);
    return () => {
      clearTimers();
    };
  }, [clearTimers, finishImmediately]);

  // Accessible Escape key shortcut for immediate dismissal.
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

  if (typeof document === 'undefined') return null;

  const ease = [0.16, 1, 0.3, 1] as const;

  return createPortal(
    <motion.div
      data-testid="durusto-brand-intro"
      data-exiting={exiting ? 'true' : 'false'}
      role="dialog"
      aria-modal="false"
      aria-label={`${DURUSTO_BRAND_NAME} — ${DURUSTO_TAGLINE}`}
      initial={{ opacity: 1 }}
      animate={{ opacity: exiting ? 0 : 1 }}
      transition={{ duration: prefersReducedMotion ? 0.04 : BRAND_INTRO_EXIT_MS / 1000, ease }}
      style={{ pointerEvents: exiting ? 'none' : 'auto' }}
      className="fixed inset-0 z-[120] flex h-[var(--durusto-vv-height,100dvh)] flex-col items-center justify-center overflow-hidden bg-[#051617] px-6 text-center text-[#EAF3F2] select-none overscroll-none"
    >
      {/* Calm architectural ambient depth (no harsh glow or particles) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_42%,rgba(22,94,91,0.48)_0%,rgba(8,33,34,0.9)_52%,rgba(4,16,17,1)_100%)]"
      />
      {/* Refined architectural horizon line */}
      <motion.div
        aria-hidden="true"
        initial={prefersReducedMotion ? { scaleX: 1, opacity: 0.24 } : { scaleX: 0, opacity: 0 }}
        animate={{ scaleX: 1, opacity: 0.24 }}
        transition={{ duration: prefersReducedMotion ? 0.01 : 0.95, ease }}
        className="pointer-events-none absolute inset-x-0 top-1/2 h-px origin-center bg-gradient-to-r from-transparent via-[#7ADBD1] to-transparent"
      />

      {/* Core Brand Composition */}
      <div className="relative z-10 flex w-full max-w-lg flex-col items-center">
        {/* Framed Original Emblem Reveal */}
        <motion.div
          initial={prefersReducedMotion ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : 0.62, ease }}
          className="relative flex h-24 w-24 items-center justify-center sm:h-28 sm:w-28"
        >
          {/* Quiet hairline geometric ring frame */}
          <motion.div
            aria-hidden="true"
            initial={prefersReducedMotion ? { opacity: 0.36, scale: 1 } : { opacity: 0, scale: 0.84 }}
            animate={{ opacity: 0.36, scale: 1 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : 0.8, delay: prefersReducedMotion ? 0 : 0.1, ease }}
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
              transition={{ duration: prefersReducedMotion ? 0.01 : 0.56, delay: prefersReducedMotion ? 0 : 0.12, ease }}
            />
            {/* Right supportive hand */}
            <motion.path
              d="M48 40C48 28.5 40.8 19 32 16.2C36.8 21 39.6 27.6 39.6 34.4C39.6 40.4 36.4 44.5 32 46.8C41.1 46.4 48 44.3 48 40Z"
              fill="#7ADBD1"
              initial={prefersReducedMotion ? { opacity: 1, x: 0 } : { opacity: 0, x: 5 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : 0.56, delay: prefersReducedMotion ? 0 : 0.12, ease }}
            />
            {/* Keystone trust diamond interlocking both hands */}
            <motion.path
              d="M32 25.5L36.5 32L32 38.5L27.5 32Z"
              fill="#F5B82E"
              initial={prefersReducedMotion ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.45 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: prefersReducedMotion ? 0.01 : 0.46, delay: prefersReducedMotion ? 0 : 0.38, ease }}
              style={{ transformOrigin: '32px 32px' }}
            />
          </svg>
        </motion.div>

        {/* Dominant Brand Wordmark */}
        <motion.h1
          initial={prefersReducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : 0.52, delay: prefersReducedMotion ? 0 : 0.32, ease }}
          className="font-display mt-8 pl-[0.22em] text-4xl font-extrabold tracking-[0.22em] text-[#FFFFFF] sm:text-5xl md:text-6xl"
        >
          {DURUSTO_BRAND_NAME}
        </motion.h1>

        {/* Refined Gold Connector Rule */}
        <motion.div
          aria-hidden="true"
          initial={prefersReducedMotion ? { scaleX: 1, opacity: 1 } : { scaleX: 0, opacity: 0 }}
          animate={{ scaleX: 1, opacity: 1 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : 0.5, delay: prefersReducedMotion ? 0 : 0.56, ease }}
          className="mt-4 h-[1.5px] w-16 origin-center bg-[#F5B82E]/90 sm:w-20"
        />

        {/* Official Locked Tagline */}
        <motion.p
          initial={prefersReducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.01 : 0.5, delay: prefersReducedMotion ? 0 : 0.72, ease }}
          className="mt-4 max-w-md text-balance text-sm font-medium tracking-[0.04em] text-[#D1E4E2] sm:text-base"
        >
          {DURUSTO_TAGLINE}
        </motion.p>

        {/* Quiet status line only if real app initialization takes longer than the reveal */}
        {!ready && (
          <p className="mt-8 text-xs tracking-[0.03em] text-[#8FAFAE]">
            Preparing your workspace…
          </p>
        )}
      </div>

      {/* Immediate, always-responsive Skip control with safe-area bottom offset */}
      <button
        type="button"
        data-testid="brand-intro-skip"
        onClick={finishImmediately}
        onPointerUp={finishImmediately}
        className="absolute bottom-[max(1.75rem,env(safe-area-inset-bottom))] z-20 inline-flex min-h-[44px] min-w-[92px] items-center justify-center rounded-xl border border-[#7ADBD1]/35 bg-[#0C2B2D]/75 px-5 text-xs font-semibold tracking-[0.06em] text-[#EAF3F2] backdrop-blur-sm transition-colors hover:border-[#7ADBD1]/75 hover:bg-[#143D40] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFC233] cursor-pointer"
      >
        Skip
      </button>
    </motion.div>,
    document.body
  );
};
