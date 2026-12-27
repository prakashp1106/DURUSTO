import React from 'react';
import { AlertCircle, Inbox, Loader2, RefreshCw } from 'lucide-react';
import { Button } from './Button';

export interface LoadingSpinnerProps {
  label?: string;
  fullPage?: boolean;
  className?: string;
}

export const LoadingSpinner: React.FC<LoadingSpinnerProps> = ({
  label = 'Loading...',
  fullPage = false,
  className = '',
}) => (
  <div
    role="status"
    aria-live="polite"
    className={`flex flex-col items-center justify-center gap-2 text-center text-[var(--muted)] ${
      fullPage ? 'min-h-screen bg-[var(--bg)] px-4' : 'py-8'
    } ${className}`}
  >
    <Loader2 className="h-5 w-5 animate-spin text-[var(--brand)]" aria-hidden="true" />
    <span className="text-xs font-medium">{label}</span>
  </div>
);

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  rounded?: 'sm' | 'md' | 'lg' | 'full';
}

const SKELETON_RADIUS = {
  sm: 'rounded-md',
  md: 'rounded-lg',
  lg: 'rounded-2xl',
  full: 'rounded-full',
};

export const Skeleton: React.FC<SkeletonProps> = ({
  rounded = 'md',
  className = '',
  ...props
}) => (
  <div
    aria-hidden="true"
    className={`animate-pulse bg-[var(--surface-subtle)] ${SKELETON_RADIUS[rounded]} ${className}`}
    {...props}
  />
);

export const SkeletonCard: React.FC<{ lines?: number; className?: string }> = ({
  lines = 3,
  className = '',
}) => (
  <div
    role="status"
    aria-label="Loading content"
    className={`rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 sm:p-6 ${className}`}
  >
    <Skeleton className="h-5 w-2/5" />
    <div className="mt-4 space-y-2.5">
      {Array.from({ length: lines }).map((_, idx) => (
        <Skeleton key={idx} className={`h-3.5 ${idx === lines - 1 ? 'w-3/5' : 'w-full'}`} />
      ))}
    </div>
  </div>
);

export interface EmptyStateProps {
  title: string;
  description: string;
  icon?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  icon,
  actionLabel,
  onAction,
  className = '',
}) => (
  <div
    className={`flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface)] px-6 py-10 text-center ${className}`}
  >
    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--surface-subtle)] text-[var(--muted)]">
      {icon ?? <Inbox className="h-5 w-5" aria-hidden="true" />}
    </div>
    <h3 className="font-display mt-4 text-base font-bold text-[var(--ink)]">{title}</h3>
    <p className="mt-1.5 max-w-md text-sm leading-relaxed text-[var(--muted)]">{description}</p>
    {actionLabel && onAction && (
      <Button variant="primary" size="md" onClick={onAction} className="mt-5">
        {actionLabel}
      </Button>
    )}
  </div>
);

export interface ErrorStateProps {
  title?: string;
  message: string;
  retryLabel?: string;
  onRetry?: () => void;
  dismissLabel?: string;
  onDismiss?: () => void;
  compact?: boolean;
  className?: string;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title = 'Something went wrong',
  message,
  retryLabel = 'Try again',
  onRetry,
  dismissLabel = 'Dismiss',
  onDismiss,
  compact = false,
  className = '',
}) => {
  if (compact) {
    return (
      <div
        role="alert"
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-4 py-3 text-xs text-[var(--danger-ink)] ${className}`}
      >
        <div className="flex min-w-0 items-start gap-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" aria-hidden="true" />
          <span className="break-words">{message}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex min-h-[40px] items-center px-2 font-semibold underline underline-offset-2 cursor-pointer"
            >
              {retryLabel}
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="inline-flex min-h-[40px] items-center px-2 font-semibold underline underline-offset-2 cursor-pointer"
            >
              {dismissLabel}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className={`flex flex-col items-center justify-center rounded-2xl border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-6 py-8 text-center ${className}`}
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--surface)] text-[var(--danger)]">
        <AlertCircle className="h-5 w-5" aria-hidden="true" />
      </div>
      <h3 className="font-display mt-4 text-base font-bold text-[var(--ink)]">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm leading-relaxed text-[var(--danger-ink)]">{message}</p>
      {(onRetry || onDismiss) && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          {onRetry && (
            <Button variant="primary" size="md" onClick={onRetry}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>{retryLabel}</span>
            </Button>
          )}
          {onDismiss && (
            <Button variant="secondary" size="md" onClick={onDismiss}>
              {dismissLabel}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
