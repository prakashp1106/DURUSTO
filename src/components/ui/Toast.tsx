import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface ToastInput {
  variant: ToastVariant;
  title: string;
  description?: string;
  durationMs?: number;
}

export interface ToastItem extends ToastInput {
  id: string;
  createdAt: number;
}

interface ToastContextValue {
  notify: (input: ToastInput) => string;
  dismiss: (id: string) => void;
  clearAll: () => void;
}

const DEFAULT_DURATION_MS = 5000;
const ERROR_DURATION_MS = 7000;
export const MAX_VISIBLE_TOASTS = 4;

const ToastContext = createContext<ToastContextValue | null>(null);

export function getToastSignature(input: Pick<ToastInput, 'variant' | 'title' | 'description'>): string {
  return `${input.variant}::${input.title.trim()}::${(input.description || '').trim()}`;
}

export interface EnqueueToastResult {
  items: ToastItem[];
  id: string;
  deduplicated: boolean;
}

/**
 * Pure toast queue reducer supporting active duplicate suppression and bounded visibility.
 */
export function enqueueToast(
  prev: readonly ToastItem[],
  input: ToastInput,
  maxVisible: number,
  createId: () => string,
  now = Date.now()
): EnqueueToastResult {
  const sig = getToastSignature(input);
  const existing = prev.find((item) => getToastSignature(item) === sig);
  if (existing) {
    return {
      items: [...prev],
      id: existing.id,
      deduplicated: true,
    };
  }
  const id = createId();
  const nextItem: ToastItem = { ...input, id, createdAt: now };
  return {
    items: [...prev.slice(-(Math.max(1, maxVisible) - 1)), nextItem],
    id,
    deduplicated: false,
  };
}

const TOAST_STYLES: Record<
  ToastVariant,
  {
    container: string;
    icon: React.ReactNode;
    isAssertive: boolean;
  }
> = {
  success: {
    container: 'border-[var(--success)]/35 bg-[var(--surface-elevated)] text-[var(--ink)]',
    icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--success)]" aria-hidden="true" />,
    isAssertive: false,
  },
  error: {
    container: 'border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger-ink)]',
    icon: <AlertCircle className="h-4 w-4 shrink-0 text-[var(--danger)]" aria-hidden="true" />,
    isAssertive: true,
  },
  warning: {
    container: 'border-[var(--amber)]/45 bg-[var(--amber-soft)] text-[var(--amber-ink)]',
    icon: <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--amber)]" aria-hidden="true" />,
    isAssertive: false,
  },
  info: {
    container: 'border-[var(--info)]/35 bg-[var(--info-soft)] text-[var(--info-ink)]',
    icon: <Info className="h-4 w-4 shrink-0 text-[var(--info)]" aria-hidden="true" />,
    isAssertive: false,
  },
};

const ToastCard: React.FC<{
  item: ToastItem;
  onDismiss: (id: string) => void;
}> = ({ item, onDismiss }) => {
  const [paused, setPaused] = useState(false);
  const style = TOAST_STYLES[item.variant];
  const duration = item.durationMs ?? (item.variant === 'error' ? ERROR_DURATION_MS : DEFAULT_DURATION_MS);

  useEffect(() => {
    if (paused || duration <= 0) return;
    const timer = window.setTimeout(() => onDismiss(item.id), duration);
    return () => window.clearTimeout(timer);
  }, [duration, item.id, onDismiss, paused]);

  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onDismiss(item.id);
        }
      }}
      className={`pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-xl border py-2.5 pl-4 pr-2 shadow-sm transition-opacity duration-150 ${style.container}`}
    >
      <div className="mt-1 shrink-0">{style.icon}</div>
      <div className="min-w-0 flex-1 py-0.5">
        <p className="text-xs font-semibold leading-snug break-words">{item.title}</p>
        {item.description && (
          <p className="mt-1 text-xs leading-relaxed opacity-85 break-words">{item.description}</p>
        )}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label="Dismiss notification"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg opacity-75 transition-opacity hover:opacity-100 cursor-pointer"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [politeAnnouncement, setPoliteAnnouncement] = useState('');
  const [assertiveAnnouncement, setAssertiveAnnouncement] = useState('');
  const counterRef = useRef(0);
  const itemsRef = useRef<ToastItem[]>([]);
  const announceTimerRef = useRef<number | null>(null);

  itemsRef.current = items;

  useEffect(() => {
    return () => {
      if (announceTimerRef.current !== null) {
        window.clearTimeout(announceTimerRef.current);
      }
    };
  }, []);

  const announce = useCallback((input: ToastInput) => {
    const message = input.description ? `${input.title}. ${input.description}` : input.title;
    const isAssertive = TOAST_STYLES[input.variant].isAssertive;
    if (announceTimerRef.current !== null) {
      window.clearTimeout(announceTimerRef.current);
    }
    if (isAssertive) {
      setAssertiveAnnouncement('');
      announceTimerRef.current = window.setTimeout(() => {
        setAssertiveAnnouncement(message);
      }, 20);
    } else {
      setPoliteAnnouncement('');
      announceTimerRef.current = window.setTimeout(() => {
        setPoliteAnnouncement(message);
      }, 20);
    }
  }, []);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearAll = useCallback(() => {
    setItems([]);
    setPoliteAnnouncement('');
    setAssertiveAnnouncement('');
  }, []);

  const notify = useCallback(
    (input: ToastInput): string => {
      const result = enqueueToast(
        itemsRef.current,
        input,
        MAX_VISIBLE_TOASTS,
        () => {
          counterRef.current += 1;
          return `toast_${Date.now().toString(36)}_${counterRef.current}`;
        }
      );
      if (!result.deduplicated) {
        itemsRef.current = result.items;
        setItems(result.items);
        announce(input);
      }
      return result.id;
    },
    [announce]
  );

  const value = useMemo<ToastContextValue>(
    () => ({ notify, dismiss, clearAll }),
    [notify, dismiss, clearAll]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* Persistent always-mounted live regions prevent dropped or double screen-reader announcements */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {politeAnnouncement}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true" className="sr-only">
        {assertiveAnnouncement}
      </div>
      <div
        aria-label="Notifications"
        className="pointer-events-none fixed bottom-20 right-4 left-4 z-[60] flex flex-col items-end gap-2 sm:bottom-5 sm:left-auto sm:right-5 sm:w-full sm:max-w-sm"
      >
        {items.map((item) => (
          <ToastCard key={item.id} item={item} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
