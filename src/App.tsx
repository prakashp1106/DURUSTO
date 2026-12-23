import React, { useState } from 'react';
import { DurustoProvider, useDurusto } from './context/DurustoContext';
import { EntryScreen } from './components/EntryScreen';
import { AuthPortal } from './components/AuthPortal';
import { UserDashboard } from './components/UserDashboard';
import { ProfessionalDashboard } from './components/ProfessionalDashboard';
import { AdminDashboard } from './components/AdminDashboard';
import type { AccountRole } from './types';

const DurustoAppShell: React.FC = () => {
  const { authReady, activeRole } = useDurusto();
  const [selectedAuth, setSelectedAuth] = useState<{ role: AccountRole; mode: 'register' | 'login' } | null>(null);

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] text-[var(--ink)]">
        <div className="text-center">
          <p className="font-display text-lg font-extrabold text-[var(--brand)]">DURUSTO</p>
          <p className="mt-1 text-xs text-[var(--muted)]">Loading workspace...</p>
        </div>
      </div>
    );
  }

  // Authenticated or explicitly opened role portal
  if (activeRole === 'USER') return <UserDashboard />;
  if (activeRole === 'SERVICE_PROFESSIONAL') return <ProfessionalDashboard />;
  if (activeRole === 'ADMIN') return <AdminDashboard />;

  // Explicit Account Type Registration / Login screen
  if (selectedAuth) {
    return (
      <AuthPortal
        role={selectedAuth.role}
        initialMode={selectedAuth.mode}
        onBack={() => setSelectedAuth(null)}
        onSwitchRole={(role, mode) => setSelectedAuth({ role, mode })}
      />
    );
  }

  // Mandatory First Screen: Account Type Selection
  return <EntryScreen onSelectRole={(role, mode) => setSelectedAuth({ role, mode })} />;
};

export default function App() {
  return (
    <DurustoProvider>
      <DurustoAppShell />
    </DurustoProvider>
  );
}
