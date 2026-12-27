import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';

export type StatusTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

export interface StatusBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: StatusTone;
  label: string;
  showIcon?: boolean;
  icon?: React.ReactNode;
}

const TONE_CLASSES: Record<StatusTone, string> = {
  neutral: 'text-[var(--muted)]',
  brand: 'text-[var(--brand)]',
  success: 'text-[var(--success-ink)]',
  warning: 'text-[var(--amber-ink)]',
  danger: 'text-[var(--danger-ink)]',
  info: 'text-[var(--info-ink)]',
};

function getDefaultIcon(tone: StatusTone): React.ReactNode {
  switch (tone) {
    case 'success':
      return <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    case 'danger':
      return <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    case 'info':
      return <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    default:
      return null;
  }
}

/**
 * Accessible status indicator that never relies on color alone —
 * always renders an explicit text label paired with an optional semantic icon.
 */
export const StatusBadge: React.FC<StatusBadgeProps> = ({
  tone = 'neutral',
  label,
  showIcon = true,
  icon,
  className = '',
  ...props
}) => {
  const renderedIcon = showIcon ? (icon ?? getDefaultIcon(tone)) : null;
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-semibold leading-none whitespace-nowrap ${TONE_CLASSES[tone]} ${className}`}
      {...props}
    >
      {renderedIcon}
      <span>{label}</span>
    </span>
  );
};
