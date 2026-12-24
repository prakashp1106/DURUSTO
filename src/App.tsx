import React, { Suspense, lazy, useState } from 'react';
import { DurustoProvider, useDurusto } from './context/DurustoContext';
import type { AccountRole } from './types';

// Role-based lazy code splitting so customers do not download admin/pro bundles upfront
const EntryScreen = lazy(() =>
  import('./components/EntryScreen').then((m) => ({ default: m.EntryScreen }))
);
const AuthPortal = lazy(() =>
  import('./components/AuthPortal').then((m) => ({ default: m.AuthPortal }))
);
const UserDashboard = lazy(() =>
  import('./components/UserDashboard').then((m) => ({ default: m.UserDashboard }))
);
const ProfessionalDashboard = lazy(() =>
  import('./components/ProfessionalDashboard').then((m) => ({ default: m.ProfessionalDashboard }))
);
const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);

const WorkspaceLoader: React.FC = () => (
  <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] text-[var(--ink)]">
    <div className="text-center">
      <p className="font-display text-lg font-extrabold text-[var(--brand)]">DURUSTO</p>
      <p className="mt-1 text-xs text-[var(--muted)]">Loading workspace...</p>
    </div>
  </div>
);

const DurustoAppShell: React.FC = () => {
  const { authReady, activeRole } = useDurusto();
  const [selectedAuth, setSelectedAuth] = useState<{ role: AccountRole; mode: 'register' | 'login' } | null>(null);

  if (!authReady) {
    return <WorkspaceLoader />;
  }

  return (
    <Suspense fallback={<WorkspaceLoader />}>
      {activeRole === 'USER' ? (
        <UserDashboard />
      ) : activeRole === 'SERVICE_PROFESSIONAL' ? (
        <ProfessionalDashboard />
      ) : activeRole === 'ADMIN' ? (
        <AdminDashboard />
      ) : selectedAuth ? (
        <AuthPortal
          role={selectedAuth.role}
          initialMode={selectedAuth.mode}
          onBack={() => setSelectedAuth(null)}
          onSwitchRole={(role, mode) => setSelectedAuth({ role, mode })}
        />
      ) : (
        <EntryScreen onSelectRole={(role, mode) => setSelectedAuth({ role, mode })} />
      )}
    </Suspense>
  );
};

export default function App() {
  return (
    <DurustoProvider>
      <DurustoAppShell />
    </DurustoProvider>
  );
}
