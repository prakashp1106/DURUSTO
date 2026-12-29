import React, { useId } from 'react';
import { AlertCircle } from 'lucide-react';

export interface FormFieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  className?: string;
  children: (fieldProps: {
    id: string;
    'aria-invalid'?: boolean;
    'aria-describedby'?: string;
    required?: boolean;
  }) => React.ReactNode;
}

export const FormField: React.FC<FormFieldProps> = ({
  label,
  htmlFor,
  hint,
  error,
  required,
  className = '',
  children,
}) => {
  const generatedId = useId();
  const id = htmlFor || generatedId;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={`flex min-w-0 w-full flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="min-w-0 text-[15px] font-semibold leading-snug text-[var(--ink)] [overflow-wrap:anywhere]">
        {label}
        {required && (
          <span className="ms-0.5 text-[var(--danger)]" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children({
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy,
        required,
      })}
      {hint && !error && (
        <p id={hintId} className="min-w-0 text-[14px] leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
          {hint}
        </p>
      )}
      {error && (
        <p
          id={errorId}
          role="alert"
          className="inline-flex min-w-0 items-start gap-1.5 text-[14px] font-medium leading-snug text-[var(--danger-ink)] [overflow-wrap:anywhere]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" aria-hidden="true" />
          <span className="min-w-0">{error}</span>
        </p>
      )}
    </div>
  );
};

const CONTROL_BASE_CLASSES =
  'min-w-0 w-full max-w-full rounded-xl border bg-[var(--surface)] px-3.5 py-2.5 text-base leading-snug text-[var(--ink)] placeholder:text-[var(--muted)]/85 placeholder:truncate transition-colors disabled:cursor-not-allowed disabled:opacity-60';

function getControlStateClasses(invalid?: React.AriaAttributes['aria-invalid']): string {
  const isInvalid = invalid === true || invalid === 'true';
  return isInvalid
    ? 'border-[var(--danger)]'
    : 'border-[var(--line)] hover:border-[var(--brand)]/60 focus:border-[var(--brand)]';
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className = '', ...props }, ref) => (
    <input
      ref={ref}
      className={`min-h-[48px] ${CONTROL_BASE_CLASSES} ${getControlStateClasses(props['aria-invalid'])} ${className}`}
      {...props}
    />
  )
);
Input.displayName = 'Input';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className = '', rows = 3, ...props }, ref) => (
  <textarea
    ref={ref}
    rows={rows}
    className={`min-h-[96px] resize-y [overflow-wrap:anywhere] ${CONTROL_BASE_CLASSES} ${getControlStateClasses(props['aria-invalid'])} ${className}`}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className = '', ...props }, ref) => (
    <select
      ref={ref}
      className={`min-h-[48px] truncate ${CONTROL_BASE_CLASSES} ${getControlStateClasses(props['aria-invalid'])} ${className}`}
      {...props}
    />
  )
);
Select.displayName = 'Select';
