import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { DurustoProvider, useDurusto } from './context/DurustoContext';
import { ErrorBoundary, LoadingSpinner, ToastProvider } from './components/ui';
import {
  buildAuthPath,
  buildPortalPath,
  navigateTo,
  parseAppRoute,
  resolveRouteRedirect,
  type AuthMode,
} from './lib/routing';
import type { AccountRole } from './types';
import { PolicyModal } from './components/PolicyModal';
import { TermsAcceptanceDialog } from './components/TermsAcceptanceDialog';
import { PrivacyPreferencesBanner } from './components/PrivacyPreferencesBanner';
import { PrivacyPreferencesModal } from './components/PrivacyPreferencesModal';
import { GlobalNavDrawer } from './components/GlobalNavDrawer';
import { HelpCenterModal } from './components/HelpCenterModal';
import { FeedbackModal } from './components/FeedbackModal';
import { ContactUsModal } from './components/ContactUsModal';
import { BrandIntroSplash, shouldShowBrandIntro } from './components/BrandIntroSplash';
import { DurustoLogo } from './components/DurustoLogo';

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
  <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--bg)] text-[var(--ink)]">
    <DurustoLogo variant="horizontal" size="lg" />
    <LoadingSpinner label="Loading workspace..." className="py-1" />
  </div>
);

function getInitialAuthSelection(): { role: AccountRole; mode: AuthMode } | null {
  if (typeof window === 'undefined') return null;
  const parsed = parseAppRoute(window.location.pathname, window.location.search);
  if (parsed.kind === 'auth') {
    return { role: parsed.role, mode: parsed.mode };
  }
  return null;
}

const DurustoAppShell: React.FC = () => {
  const { authReady, activeRole } = useDurusto();
  const [selectedAuth, setSelectedAuth] = useState<{ role: AccountRole; mode: AuthMode } | null>(
    getInitialAuthSelection
  );
  const [routeTick, setRouteTick] = useState(0);
  const [shellResetKey, setShellResetKey] = useState(0);
  const [showBrandIntro, setShowBrandIntro] = useState<boolean>(shouldShowBrandIntro);
  const handleIntroComplete = useCallback(() => setShowBrandIntro(false), []);

  // Trigger deterministic re-alignment on every browser Back/Forward event,
  // even when selectedAuth was already null (fixes H1 desync).
  useEffect(() => {
    const handlePopState = () => {
      setRouteTick((n) => n + 1);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Enforce strict URL-to-role alignment on boot, auth/role changes, sign-out, and popstate.
  // Manually entered protected URLs (/user, /pro, /admin) never grant unauthorized access.
  useEffect(() => {
    if (!authReady) return;
    const resolution = resolveRouteRedirect({
      pathname: window.location.pathname,
      search: window.location.search,
      activeRole,
    });

    if (resolution.targetPath) {
      navigateTo(resolution.targetPath, { replace: true });
    }

    setSelectedAuth((prev) => {
      const next = resolution.authSelection;
      if (prev === next) return prev;
      if (prev && next && prev.role === next.role && prev.mode === next.mode) return prev;
      return next;
    });
  }, [activeRole, authReady, routeTick]);

  const handleSelectRole = useCallback((role: AccountRole, mode: AuthMode) => {
    const safeMode: AuthMode = role === 'ADMIN' ? 'login' : mode;
    setSelectedAuth({ role, mode: safeMode });
    navigateTo(buildAuthPath(role, safeMode));
  }, []);

  const handleBackToEntry = useCallback(() => {
    setSelectedAuth(null);
    navigateTo('/');
  }, []);

  // Reset the crashed subtree to a safe default route while preserving auth state inside DurustoProvider.
  const handleShellReset = useCallback(() => {
    if (activeRole) {
      navigateTo(buildPortalPath(activeRole), { replace: true });
    } else {
      setSelectedAuth(null);
      navigateTo('/', { replace: true });
    }
    setRouteTick((n) => n + 1);
    setShellResetKey((n) => n + 1);
  }, [activeRole]);

  return (
    <>
      {showBrandIntro && (
        <BrandIntroSplash ready={authReady} onComplete={handleIntroComplete} />
      )}
      {!authReady ? (
        showBrandIntro ? (
          <div className="min-h-screen bg-[#051617]" aria-hidden="true" />
        ) : (
          <WorkspaceLoader />
        )
      ) : (
        <ErrorBoundary scope="workspace-shell" onReset={handleShellReset}>
          <Suspense key={shellResetKey} fallback={<WorkspaceLoader />}>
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
                onBack={handleBackToEntry}
                onSwitchRole={handleSelectRole}
              />
            ) : (
              <EntryScreen onSelectRole={handleSelectRole} />
            )}
          </Suspense>
          <PrivacyPreferencesBanner />
          <GlobalNavDrawer />
          <HelpCenterModal />
          <FeedbackModal />
          <ContactUsModal />
          <PrivacyPreferencesModal />
          <TermsAcceptanceDialog />
          <PolicyModal />
        </ErrorBoundary>
      )}
    </>
  );
};

export default function App() {
  return (
    <ErrorBoundary scope="app-root">
      <ToastProvider>
        <DurustoProvider>
          <DurustoAppShell />
        </DurustoProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
