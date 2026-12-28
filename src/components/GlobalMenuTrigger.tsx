import React from 'react';
import { Menu } from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';

interface GlobalMenuTriggerProps {
  className?: string;
}

/**
 * Shared 40x40 accessible hamburger trigger opening the Global Navigation Drawer.
 */
export const GlobalMenuTrigger: React.FC<GlobalMenuTriggerProps> = ({ className = '' }) => {
  const { globalNavOpen, openGlobalNav } = useDurusto();

  return (
    <button
      type="button"
      onClick={(event) => {
        // Store opener indirectly via document.activeElement when drawer mounts.
        event.currentTarget.focus();
        openGlobalNav();
      }}
      aria-label="Open menu"
      aria-expanded={globalNavOpen}
      aria-haspopup="dialog"
      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] transition-colors hover:border-[var(--brand)] hover:text-[var(--brand)] cursor-pointer ${className}`}
    >
      <Menu className="h-5 w-5" aria-hidden="true" />
    </button>
  );
};
