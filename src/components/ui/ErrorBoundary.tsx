import React from 'react';
import { AlertCircle, RefreshCw, RotateCcw } from 'lucide-react';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: string;
  onReset?: () => void;
  fallbackTitle?: string;
  fallbackDescription?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorRefId: string | null;
}

function sanitizeDiagnosticName(error: Error): string {
  const raw = typeof error?.name === 'string' && error.name.trim() ? error.name.trim() : 'RenderError';
  return raw.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 64) || 'RenderError';
}

function sanitizeComponentStack(componentStack?: string | null): string {
  if (!componentStack) return 'unavailable';
  // Extract only component names — never include prop values, user data, or URLs.
  const names = componentStack
    .split('\n')
    .map((line) => line.trim().match(/^at\s+([A-Za-z0-9_$]+)/)?.[1])
    .filter((name): name is string => Boolean(name))
    .slice(0, 6);
  return names.length > 0 ? names.join(' > ') : 'anonymous';
}

function generateRefId(): string {
  const stamp = Date.now().toString(36).slice(-5).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `ERR-${stamp}-${rand}`;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorRefId: null,
  };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return {
      hasError: true,
      errorRefId: generateRefId(),
    };
  }

  public componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // Log strictly non-sensitive diagnostic metadata (no tokens, emails, messages, or query strings).
    console.error('[DURUSTO UI Boundary]', {
      scope: this.props.scope || 'app',
      errorType: sanitizeDiagnosticName(error),
      componentPath: sanitizeComponentStack(info.componentStack),
      pathname: typeof window !== 'undefined' ? window.location.pathname : '',
    });
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorRefId: null });
    this.props.onReset?.();
  };

  private handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const title = this.props.fallbackTitle || 'We ran into an unexpected display issue';
    const description =
      this.props.fallbackDescription ||
      'Your account session has been kept safe. Try returning to the workspace or reload the page to continue.';

    return (
      <div
        role="alert"
        className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-4 py-12 text-[var(--ink)]"
      >
        <div className="w-full max-w-md rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 text-center sm:p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--danger-soft)] text-[var(--danger)]">
            <AlertCircle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="font-display mt-5 text-xl font-bold text-[var(--ink)]">{title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{description}</p>
          {this.state.errorRefId && (
            <p className="font-mono-data mt-3 text-xs text-[var(--muted)]">
              Reference: {this.state.errorRefId}
            </p>
          )}
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--brand)] px-4 py-2.5 text-sm font-semibold text-[var(--brand-ink)] transition-colors hover:bg-[var(--brand-hover)] cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Try again</span>
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-4 py-2.5 text-sm font-semibold text-[var(--ink)] transition-colors hover:border-[var(--brand)] cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Reload page</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
