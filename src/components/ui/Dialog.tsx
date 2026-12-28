import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  maxWidthClass?: string;
  closeLabel?: string;
  dismissible?: boolean;
  children: React.ReactNode;
}

const FOCUSABLE_SELECTOR = [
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
  size: () => number;
}

/**
 * Tracks nested open dialogs so only the topmost dialog handles Escape/Tab
 * and document.body.style.overflow is restored accurately only when the last
 * open dialog closes (even if dialogs close or unmount out of order).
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
    size() {
      return stack.length;
    },
  };
}

const globalDialogStack = createDialogStackController();

export type FocusTrapTarget = 'panel' | 'first' | 'last' | null;

/**
 * Pure focus-trap decision logic for Tab/Shift+Tab inside the topmost dialog.
 * Recaptures focus when it has moved outside the dialog panel.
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

function isFocusableElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false;
  if (el.closest('[aria-hidden="true"], [inert]')) return false;
  if (el.getClientRects().length === 0) return false;
  const style = window.getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none';
}

export const Dialog: React.FC<DialogProps> = ({
  open,
  onClose,
  title,
  description,
  maxWidthClass = 'max-w-lg',
  closeLabel = 'Close dialog',
  dismissible = true,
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

    globalDialogStack.open(
      dialogId,
      () => document.body.style.overflow,
      (val) => {
        document.body.style.overflow = val;
      }
    );

    const raf = window.requestAnimationFrame(() => {
      if (!globalDialogStack.isTop(dialogId)) return;
      const panel = panelRef.current;
      if (!panel) return;
      const firstFocusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).find(
        isFocusableElementVisible
      );
      (firstFocusable ?? panel).focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!globalDialogStack.isTop(dialogId)) return;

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
      globalDialogStack.close(dialogId, (val) => {
        document.body.style.overflow = val;
      });
      const prev = previousFocusRef.current;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onMouseDown={(event) => {
        if (
          dismissible &&
          event.target === event.currentTarget &&
          globalDialogStack.isTop(dialogIdRef.current)
        ) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`relative max-h-[88vh] w-full ${maxWidthClass} overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--surface-elevated)] p-5 text-[var(--ink)] outline-none sm:p-6`}
      >
        <div className="flex items-start justify-between gap-4">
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
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
};
