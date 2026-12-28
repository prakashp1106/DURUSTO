import React from 'react';

export const DURUSTO_BRAND_NAME = 'DURUSTO';
export const DURUSTO_TAGLINE = 'Every Problem Deserves a Helping Hand.';

export type DurustoLogoVariant = 'emblem' | 'horizontal' | 'wordmark' | 'mobile';
export type DurustoLogoTone = 'auto' | 'light' | 'dark' | 'monochrome';

interface DurustoLogoProps {
  variant?: DurustoLogoVariant;
  tone?: DurustoLogoTone;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  showSublabel?: string;
}

const EMBLEM_SIZES: Record<NonNullable<DurustoLogoProps['size']>, string> = {
  sm: 'h-7 w-7',
  md: 'h-8 w-8',
  lg: 'h-10 w-10',
  xl: 'h-16 w-16',
};

const TEXT_SIZES: Record<NonNullable<DurustoLogoProps['size']>, string> = {
  sm: 'text-sm tracking-[0.06em]',
  md: 'text-base tracking-[0.07em]',
  lg: 'text-xl tracking-[0.08em]',
  xl: 'text-3xl sm:text-4xl tracking-[0.12em]',
};

/**
 * Official DURUSTO vector emblem:
 * Two interlocking supportive hands rising into a restorative arch around a
 * central keystone diamond representing trust, accountability, and connection.
 */
export const DurustoEmblem: React.FC<{
  className?: string;
  tone?: DurustoLogoTone;
}> = ({ className = 'h-8 w-8', tone = 'auto' }) => {
  const isMono = tone === 'monochrome';
  const isDark = tone === 'dark';
  const bgFill = isMono ? 'currentColor' : isDark ? '#17383B' : '#0F5C5A';
  const leftFill = isMono ? '#FFFFFF' : '#EAF3F2';
  const rightFill = isMono ? '#FFFFFF' : isDark ? '#5CCFC3' : '#7ADBD1';
  const coreFill = isMono ? '#FFFFFF' : isDark ? '#FFC233' : '#F5B82E';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <rect
        width="64"
        height="64"
        rx="16"
        fill={bgFill}
        fillOpacity={isMono ? 0.92 : 1}
      />
      <path
        d="M16 40C16 28.5 23.2 19 32 16.2C27.2 21 24.4 27.6 24.4 34.4C24.4 40.4 27.6 44.5 32 46.8C22.9 46.4 16 44.3 16 40Z"
        fill={leftFill}
      />
      <path
        d="M48 40C48 28.5 40.8 19 32 16.2C36.8 21 39.6 27.6 39.6 34.4C39.6 40.4 36.4 44.5 32 46.8C41.1 46.4 48 44.3 48 40Z"
        fill={rightFill}
        fillOpacity={isMono ? 0.72 : 1}
      />
      <path d="M32 25.5L36.5 32L32 38.5L27.5 32Z" fill={coreFill} />
    </svg>
  );
};

export const DurustoLogo: React.FC<DurustoLogoProps> = ({
  variant = 'horizontal',
  tone = 'auto',
  size = 'md',
  className = '',
  showSublabel,
}) => {
  const wordmarkColor =
    tone === 'dark'
      ? 'text-[#EAF3F2]'
      : tone === 'light'
        ? 'text-[#0D2A2B]'
        : tone === 'monochrome'
          ? 'text-current'
          : 'text-[var(--brand)]';

  if (variant === 'emblem') {
    return (
      <span className={`inline-flex shrink-0 items-center ${className}`}>
        <DurustoEmblem className={EMBLEM_SIZES[size]} tone={tone} />
      </span>
    );
  }

  if (variant === 'wordmark') {
    return (
      <span
        className={`font-display inline-flex shrink-0 items-center font-extrabold whitespace-nowrap ${TEXT_SIZES[size]} ${wordmarkColor} ${className}`}
      >
        {DURUSTO_BRAND_NAME}
      </span>
    );
  }

  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 min-[360px]:gap-2 ${className}`}>
      <DurustoEmblem
        className={variant === 'mobile' ? EMBLEM_SIZES.sm : EMBLEM_SIZES[size]}
        tone={tone}
      />
      <span className="flex min-w-0 flex-col leading-none">
        <span
          className={`font-display font-extrabold whitespace-nowrap ${
            variant === 'mobile' ? TEXT_SIZES.sm : TEXT_SIZES[size]
          } ${wordmarkColor}`}
        >
          {DURUSTO_BRAND_NAME}
        </span>
        {showSublabel && (
          <span className="mt-0.5 truncate text-[11px] font-medium tracking-normal text-[var(--muted)]">
            {showSublabel}
          </span>
        )}
      </span>
    </span>
  );
};
