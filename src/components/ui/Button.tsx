import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--brand)] text-[var(--brand-ink)] hover:bg-[var(--brand-hover)] border border-transparent',
  secondary:
    'bg-[var(--surface-subtle)] text-[var(--ink)] hover:bg-[var(--line)]/60 border border-[var(--line)]',
  outline:
    'bg-transparent text-[var(--brand)] border border-[var(--brand)] hover:bg-[var(--surface-subtle)]',
  ghost:
    'bg-transparent text-[var(--muted)] border border-transparent hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]',
  danger:
    'bg-[var(--danger-soft)] text-[var(--danger-ink)] border border-[var(--danger)]/35 hover:bg-[var(--danger)]/15',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[40px] px-3 py-2 text-[13px] rounded-lg gap-1.5',
  md: 'min-h-[44px] px-4 py-2.5 text-[15px] rounded-xl gap-2',
  lg: 'min-h-[50px] px-6 py-3 text-base rounded-xl gap-2',
  icon: 'h-10 w-10 p-0 rounded-lg shrink-0',
};

export function getButtonLayoutClasses(fullWidth: boolean): string {
  return fullWidth
    ? 'w-full max-w-full whitespace-normal text-center leading-snug [overflow-wrap:anywhere]'
    : 'max-w-full whitespace-normal text-center leading-snug sm:whitespace-nowrap [overflow-wrap:anywhere]';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      fullWidth = false,
      disabled,
      type = 'button',
      className = '',
      children,
      ...props
    },
    ref
  ) => {
    const isDisabled = disabled || loading;

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        className={`inline-flex items-center justify-center font-semibold transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-55 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${getButtonLayoutClasses(fullWidth)} ${className}`}
        {...props}
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';
