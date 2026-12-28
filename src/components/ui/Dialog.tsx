import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export type DialogVariant = 'modal' | 'fullscreen-mobile' | 'fullscreen' | 'confirm';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  maxWidthClass?: string;
  closeLabel?: string;
  dismissible?: boolean;
  variant?: DialogVariant;
  children: React.ReactNode;
}

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface DialogStackController {
  open: (id: symbol, getOverflow: () => string, setOverflow: (value: string) => void) => void;
  close: (id: symbol, setOverflow: (value: string) => void) => void;
  isTop: (id: symbol) => boolean;
  indexOf: (id: symbol) => number;
  size: () => number;
}

/**
 * Pure stack controller tracking nested blocking overlays (dialogs, drawers, sheets)
 * so only the topmost overlay handles Escape/Tab and background scroll locks are
 * acquired strictly on 0->1 and released strictly on 1->0 (even out of order).
 */
export function createDialogStackController(): DialogStackController {
  const stack: symbol[] = [];
  let savedOverflow = '';

  return {
    open(id, getOverflow, setOverflow) {
      if (stack.includes(id)) return;
      if (stack.length === 0) {
        savedOverflow = getOverflow();
        setOverflow('hidden');
      }
      stack.push(id);
    },
    close(id, setOverflow) {
      const idx = stack.indexOf(id);
      if (idx === -1) return;
      stack.splice(idx, 1);
      if (stack.length === 0) {
        setOverflow(savedOverflow);
        savedOverflow = '';
      }
    },
    isTop(id) {
      return stack.length > 0 && stack[stack.length - 1] === id;
    },
    indexOf(id) {
      return stack.indexOf(id);
    },
    size() {
      return stack.length;
    },
  };
}

/**
 * Shared global overlay lock state used by Dialog, GlobalNavDrawer, and BrandIntroSplash
 * so nested or interleaved overlays never fight over body scroll, scrollY, or #root inert.
 */
const globalDialogStack = createDialogStackController();

interface SavedScrollSnapshot {
  scrollY: number;
  htmlOverflow: string;
  bodyOverflow: string;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyRight: string;
  bodyWidth: string;
  bodyPaddingRight: string;
  bodyOverscrollBehavior: string;
  rootHadInert: boolean;
  rootAriaHidden: string | null;
}

let savedScrollSnapshot: SavedScrollSnapshot | null = null;
let viewportListenerAttached = false;

function syncVisualViewportHeight(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const vv = window.visualViewport;
  const height = vv ? Math.round(vv.height) : window.innerHeight;
  if (height > 0) {
    document.documentElement.style.setProperty('--durusto-vv-height', `${height}px`);
  }
}

function attachVisualViewportListener(): void {
  if (viewportListenerAttached || typeof window === 'undefined') return;
  viewportListenerAttached = true;
  syncVisualViewportHeight();
  window.visualViewport?.addEventListener('resize', syncVisualViewportHeight);
  window.addEventListener('resize', syncVisualViewportHeight);
}

function detachVisualViewportListener(): void {
  if (!viewportListenerAttached || typeof window === 'undefined') return;
  viewportListenerAttached = false;
  window.visualViewport?.removeEventListener('resize', syncVisualViewportHeight);
  window.removeEventListener('resize', syncVisualViewportHeight);
  document.documentElement.style.removeProperty('--durusto-vv-height');
}

function applyBackgroundLock(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (savedScrollSnapshot) return;

  const html = document.documentElement;
  const body = document.body;
  const rootEl = document.getElementById('root');
  const scrollY = window.scrollY || window.pageYOffset || 0;
  const scrollbarGap = Math.max(0, window.innerWidth - html.clientWidth);

  savedScrollSnapshot = {
    scrollY,
    htmlOverflow: html.style.overflow,
    bodyOverflow: body.style.overflow,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyRight: body.style.right,
    bodyWidth: body.style.width,
    bodyPaddingRight: body.style.paddingRight,
    bodyOverscrollBehavior: body.style.overscrollBehavior,
    rootHadInert: Boolean(rootEl?.hasAttribute('inert')),
    rootAriaHidden: rootEl ? rootEl.getAttribute('aria-hidden') : null,
  };

  html.style.overflow = 'hidden';
  body.style.overflow = 'hidden';
  body.style.position = 'fixed';
  body.style.top = `-${scrollY}px`;
  body.style.left = '0';
  body.style.right = '0';
  body.style.width = '100%';
  body.style.overscrollBehavior = 'contain';
  if (scrollbarGap > 0) {
    body.style.paddingRight = `${scrollbarGap}px`;
  }

  // Since all blocking overlays portal to document.body outside #root,
  // inert + aria-hidden guarantees native pointer, touch, keyboard, and SR isolation.
  if (rootEl) {
    rootEl.setAttribute('inert', '');
    rootEl.setAttribute('aria-hidden', 'true');
  }

  attachVisualViewportListener();
}

function releaseBackgroundLock(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const snapshot = savedScrollSnapshot;
  if (!snapshot) return;
  savedScrollSnapshot = null;

  detachVisualViewportListener();

  const html = document.documentElement;
  const body = document.body;
  const rootEl = document.getElementById('root');

  html.style.overflow = snapshot.htmlOverflow;
  body.style.overflow = snapshot.bodyOverflow;
  body.style.position = snapshot.bodyPosition;
  body.style.top = snapshot.bodyTop;
  body.style.left = snapshot.bodyLeft;
  body.style.right = snapshot.bodyRight;
  body.style.width = snapshot.bodyWidth;
  body.style.paddingRight = snapshot.bodyPaddingRight;
  body.style.overscrollBehavior = snapshot.bodyOverscrollBehavior;

  if (rootEl) {
    if (!snapshot.rootHadInert) {
      rootEl.removeAttribute('inert');
    }
    if (snapshot.rootAriaHidden === null) {
      rootEl.removeAttribute('aria-hidden');
    } else {
      rootEl.setAttribute('aria-hidden', snapshot.rootAriaHidden);
    }
  }

  if (snapshot.scrollY > 0) {
    window.scrollTo({ top: snapshot.scrollY, left: 0, behavior: 'auto' });
  }
}

export function acquireOverlayLock(id: symbol): void {
  globalDialogStack.open(
    id,
    () => (typeof document !== 'undefined' ? document.body.style.overflow : ''),
    (val) => {
      if (val === 'hidden') {
        applyBackgroundLock();
      }
    }
  );
}

export function releaseOverlayLock(id: symbol): void {
  globalDialogStack.close(id, () => {
    releaseBackgroundLock();
  });
}

export function isTopOverlay(id: symbol): boolean {
  return globalDialogStack.isTop(id);
}

export function getOverlayStackSize(): number {
  return globalDialogStack.size();
}

export function getOverlayZIndex(id: symbol, baseZ = 80): number {
  const idx = globalDialogStack.indexOf(id);
  return baseZ + Math.max(0, idx) * 2;
}

export type FocusTrapTarget = 'panel' | 'first' | 'last' | null;

/**
 * Pure focus-trap decision logic for Tab/Shift+Tab inside the topmost overlay.
 * Recaptures focus when it has moved outside the active panel.
 */
export function computeFocusTrapTarget<T>(input: {
  focusables: readonly T[];
  active: T | null;
  panel: T;
  panelContainsActive: boolean;
  shiftKey: boolean;
}): FocusTrapTarget {
  const { focusables, active, panel, panelContainsActive, shiftKey } = input;
  if (focusables.length === 0) return 'panel';

  if (!panelContainsActive) {
    return shiftKey ? 'last' : 'first';
  }

  const first = focusables[0];
  const last = focusables[focusables.length - 1];

  if (shiftKey && (active === first || active === panel)) {
    return 'last';
  }
  if (!shiftKey && active === last) {
    return 'first';
  }
  return null;
}

export function isFocusableElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false;
  if (el.closest('[aria-hidden="true"], [inert]')) return false;
  if (el.getClientRects().length === 0) return false;
  const style = window.getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none';
}

export function getDialogLayoutClasses(variant: DialogVariant, maxWidthClass: string): {
  backdrop: string;
  panel: string;
  header: string;
  body: string;
} {
  if (variant === 'fullscreen') {
    return {
      backdrop: 'fixed inset-0 flex flex-col bg-[var(--surface-elevated)] durusto-overlay-backdrop',
      panel:
        'relative flex h-[var(--durusto-vv-height,100dvh)] max-h-[var(--durusto-vv-height,100dvh)] w-full flex-col overflow-hidden bg-[var(--surface-elevated)] text-[var(--ink)] outline-none pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]',
      header: 'shrink-0 flex items-start justify-between gap-4 border-b border-[var(--line)] px-4 py-3.5 sm:px-6 sm:py-4',
      body: 'min-h-0 flex-1 overflow-y-auto durusto-overlay-scroll px-4 py-4 sm:px-6 sm:py-5',
    };
  }

  if (variant === 'fullscreen-mobile') {
    return {
      backdrop:
        'fixed inset-0 flex items-stretch justify-center bg-black/55 sm:items-center sm:p-4 sm:backdrop-blur-sm durusto-overlay-backdrop',
      panel: `relative flex h-[var(--durusto-vv-height,100dvh)] max-h-[var(--durusto-vv-height,100dvh)] w-full ${maxWidthClass} flex-col overflow-hidden rounded-none border-0 bg-[var(--surface-elevated)] text-[var(--ink)] shadow-none outline-none pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:h-auto sm:max-h-[min(90dvh,calc(var(--durusto-vv-height,100dvh)-2rem))] sm:rounded-2xl sm:border sm:border-[var(--line)] sm:pt-0 sm:pb-0 sm:shadow-2xl`,
      header: 'shrink-0 flex items-start justify-between gap-4 border-b border-[var(--line)] px-4 py-3.5 sm:px-6 sm:py-4',
      body: 'min-h-0 flex-1 overflow-y-auto durusto-overlay-scroll px-4 py-4 sm:px-6 sm:py-5',
    };
  }

  if (variant === 'confirm') {
    return {
      backdrop:
        'fixed inset-0 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm durusto-overlay-backdrop',
      panel: `relative flex max-h-[min(85dvh,calc(var(--durusto-vv-height,100dvh)-2rem))] w-full ${maxWidthClass === 'max-w-lg' ? 'max-w-md' : maxWidthClass} flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface-elevated)] text-[var(--ink)] shadow-2xl outline-none`,
      header: 'shrink-0 flex items-start justify-between gap-4 px-5 pt-5 pb-3 sm:px-6 sm:pt-6',
      body: 'min-h-0 flex-1 overflow-y-auto durusto-overlay-scroll px-5 pb-5 sm:px-6 sm:pb-6',
    };
  }

  // Default: compact responsive modal
  return {
    backdrop:
      'fixed inset-0 flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-4 durusto-overlay-backdrop',
    panel: `relative flex max-h-[min(88dvh,calc(var(--durusto-vv-height,100dvh)-2rem))] w-full ${maxWidthClass} flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface-elevated)] text-[var(--ink)] shadow-2xl outline-none`,
    header: 'shrink-0 flex items-start justify-between gap-4 border-b border-[var(--line)] px-5 py-4 sm:px-6',
    body: 'min-h-0 flex-1 overflow-y-auto durusto-overlay-scroll px-5 py-4 sm:px-6 sm:py-5',
  };
}

export const Dialog: React.FC<DialogProps> = ({
  open,
  onClose,
  title,
  description,
  maxWidthClass = 'max-w-lg',
  closeLabel = 'Close dialog',
  dismissible = true,
  variant = 'modal',
  children,
}) => {
  const titleId = useId();
  const descId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const dialogIdRef = useRef<symbol>(Symbol('durusto-dialog'));
  const onCloseRef = useRef(onClose);
  const dismissibleRef = useRef(dismissible);
  onCloseRef.current = onClose;
  dismissibleRef.current = dismissible;

  useEffect(() => {
    if (!open) return;

    const dialogId = dialogIdRef.current;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    acquireOverlayLock(dialogId);

    const raf = window.requestAnimationFrame(() => {
      if (!isTopOverlay(dialogId)) return;
      const panel = panelRef.current;
      if (!panel) return;
      const firstFocusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).find(
        isFocusableElementVisible
      );
      (firstFocusable ?? panel).focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopOverlay(dialogId)) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (dismissibleRef.current) {
          onCloseRef.current();
        }
        return;
      }

      if (event.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;

      const focusables = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        isFocusableElementVisible
      );
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const target = computeFocusTrapTarget<HTMLElement>({
        focusables,
        active,
        panel,
        panelContainsActive: active ? panel.contains(active) : false,
        shiftKey: event.shiftKey,
      });

      if (target === 'panel') {
        event.preventDefault();
        panel.focus();
      } else if (target === 'first') {
        event.preventDefault();
        focusables[0].focus();
      } else if (target === 'last') {
        event.preventDefault();
        focusables[focusables.length - 1].focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('keydown', handleKeyDown);
      releaseOverlayLock(dialogId);
      const prev = previousFocusRef.current;
      if (prev && prev.isConnected) {
        window.requestAnimationFrame(() => {
          if (prev.isConnected) prev.focus();
        });
      }
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const classes = getDialogLayoutClasses(variant, maxWidthClass);
  const zIndex = getOverlayZIndex(dialogIdRef.current, 80);

  return createPortal(
    <div
      style={{ zIndex }}
      className={classes.backdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      data-overlay-variant={variant}
      onMouseDown={(event) => {
        if (
          dismissible &&
          event.target === event.currentTarget &&
          isTopOverlay(dialogIdRef.current)
        ) {
          onClose();
        }
      }}
      onTouchMove={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault();
        }
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={classes.panel}
      >
        <div className={classes.header}>
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-lg font-bold text-[var(--ink)] sm:text-xl">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                {description}
              </p>
            )}
          </div>
          {dismissible && (
            <button
              type="button"
              onClick={onClose}
              aria-label={closeLabel}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] cursor-pointer"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className={classes.body}>{children}</div>
      </div>
    </div>,
    document.body
  );
};
