import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  Award,
  Bell,
  Briefcase,
  CalendarClock,
  ClipboardList,
  ExternalLink,
  FileBadge2,
  FileText,
  Globe,
  Grid,
  Heart,
  HelpCircle,
  History,
  Home,
  Inbox,
  LayoutDashboard,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  MessageSquare,
  MessageSquarePlus,
  Moon,
  Scale,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  UserCheck,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { useDurusto } from '../context/DurustoContext';
import { POLICY_DOCUMENTS } from '../data/policyContent';
import { DurustoLogo } from './DurustoLogo';
import {
  SUPPORT_DISCLAIMERS,
  SUPPORT_EMAIL,
  SUPPORT_LINKEDIN_URL,
  buildSupportMailto,
} from '../data/supportContacts';
import { SUPPORTED_LANGUAGES } from '../data/i18n';
import { navigateTo, parseAppRoute } from '../lib/routing';
import {
  FOCUSABLE_SELECTOR,
  StatusBadge,
  acquireOverlayLock,
  computeFocusTrapTarget,
  getOverlayZIndex,
  isFocusableElementVisible,
  isTopOverlay,
  releaseOverlayLock,
} from './ui';

interface NavItemDef {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  active?: boolean;
  badge?: string;
  onSelect: () => void;
}

/**
 * Role-based accessible global navigation drawer.
 * - Distinct product navigation for Guest, Customer, Service Professional, and Admin.
 * - Never exposes Admin routes to non-admins.
 * - Active-page indicators, keyboard Escape + Tab focus trap, and focus restoration.
 */
export const GlobalNavDrawer: React.FC = () => {
  const {
    globalNavOpen,
    closeGlobalNav,
    openHelpCenter,
    openFeedbackModal,
    openContactUs,
    openPrivacyPreferences,
    openPolicyViewer,
    openOfficialSupport,
    guestView,
    setGuestView,
    navigatePortalTab,
    activeRole,
    isSandboxMode,
    isAuthorizedAdmin,
    firebaseUser,
    currentUserProfile,
    currentProProfile,
    notifications,
    isDark,
    toggleDark,
    lang,
    setLang,
    signOut,
  } = useDurusto();

  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const drawerIdRef = useRef<symbol>(Symbol('durusto-global-nav'));
  const restoreFocusOnCloseRef = useRef<boolean>(true);
  const closeGlobalNavRef = useRef(closeGlobalNav);
  closeGlobalNavRef.current = closeGlobalNav;

  useEffect(() => {
    if (!globalNavOpen) return;

    const drawerId = drawerIdRef.current;
    restoreFocusOnCloseRef.current = true;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    acquireOverlayLock(drawerId);

    const raf = window.requestAnimationFrame(() => {
      if (!isTopOverlay(drawerId)) return;
      const panel = panelRef.current;
      if (!panel) return;
      const first = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).find(
        isFocusableElementVisible
      );
      (first ?? panel).focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopOverlay(drawerId)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeGlobalNavRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusables = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        isFocusableElementVisible
      );
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const target = computeFocusTrapTarget<HTMLElement>({
        focusables,
        active,
        panel,
        panelContainsActive: active ? panel.contains(active) : false,
        shiftKey: event.shiftKey,
      });
      if (target === 'panel') {
        event.preventDefault();
        panel.focus();
      } else if (target === 'first') {
        event.preventDefault();
        focusables[0].focus();
      } else if (target === 'last') {
        event.preventDefault();
        focusables[focusables.length - 1].focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('keydown', handleKeyDown);
      releaseOverlayLock(drawerId);
      const prev = previousFocusRef.current;
      if (restoreFocusOnCloseRef.current && prev?.isConnected) {
        window.requestAnimationFrame(() => {
          if (prev.isConnected) prev.focus();
        });
      }
    };
  }, [globalNavOpen]);

  if (!globalNavOpen || typeof document === 'undefined') return null;

  const isAuthenticated = Boolean(activeRole);
  const isLive = !isSandboxMode && Boolean(firebaseUser);
  const canShowAdminNav = activeRole === 'ADMIN' && (isAuthorizedAdmin || isSandboxMode);

  const parsedRoute =
    typeof window !== 'undefined'
      ? parseAppRoute(window.location.pathname, window.location.search)
      : { kind: 'entry' as const };
  const activeTab = parsedRoute.kind === 'portal' ? parsedRoute.tab : null;

  const activeUid =
    activeRole === 'SERVICE_PROFESSIONAL' ? currentProProfile?.uid : currentUserProfile?.uid;
  const unreadCount = notifications.filter(
    (n) => !n.read && (n.recipientId === activeUid || n.recipientRole === activeRole)
  ).length;

  const accountLabel = !isAuthenticated
    ? 'Browsing as Guest'
    : activeRole === 'SERVICE_PROFESSIONAL'
      ? currentProProfile?.displayName || 'Service Professional'
      : currentUserProfile?.displayName || firebaseUser?.displayName || 'Member Account';

  const runAndClose = (action: () => void, restoreFocus = false) => {
    restoreFocusOnCloseRef.current = restoreFocus;
    closeGlobalNav();
    window.requestAnimationFrame(action);
  };

  const guestItems: NavItemDef[] = [
    {
      id: 'guest-home',
      label: 'Home',
      icon: Home,
      active: parsedRoute.kind === 'entry' && guestView === 'home',
      onSelect: () => {
        setGuestView('home');
        navigateTo('/');
        window.dispatchEvent(new PopStateEvent('popstate'));
      },
    },
    {
      id: 'guest-pros',
      label: 'Find Professionals',
      icon: Search,
      active: parsedRoute.kind === 'entry' && guestView === 'find-pros',
      onSelect: () => {
        setGuestView('find-pros');
        navigateTo('/');
        window.dispatchEvent(new PopStateEvent('popstate'));
      },
    },
    {
      id: 'guest-services',
      label: 'Browse Services',
      icon: Grid,
      active: parsedRoute.kind === 'entry' && guestView === 'services',
      onSelect: () => {
        setGuestView('services');
        navigateTo('/');
        window.dispatchEvent(new PopStateEvent('popstate'));
      },
    },
    {
      id: 'guest-signin',
      label: 'Sign In / Create Account',
      icon: LogIn,
      active: parsedRoute.kind === 'auth',
      onSelect: () => {
        navigateTo('/auth/user/login');
        window.dispatchEvent(new PopStateEvent('popstate'));
      },
    },
  ];

  const customerItems: NavItemDef[] = [
    {
      id: 'cust-overview',
      label: 'Overview',
      icon: LayoutDashboard,
      active: !activeTab || activeTab === 'overview',
      onSelect: () => navigatePortalTab('overview'),
    },
    {
      id: 'cust-find-pros',
      label: 'Find Professionals',
      icon: Search,
      active: activeTab === 'find-pros',
      onSelect: () => navigatePortalTab('find-pros'),
    },
    {
      id: 'cust-services',
      label: 'Browse Services',
      icon: Grid,
      active: activeTab === 'categories',
      onSelect: () => navigatePortalTab('categories'),
    },
    {
      id: 'cust-bookings',
      label: 'My Bookings',
      icon: ClipboardList,
      active: activeTab === 'bookings',
      onSelect: () => navigatePortalTab('bookings'),
    },
    {
      id: 'cust-history',
      label: 'Service History',
      icon: History,
      active: activeTab === 'history',
      onSelect: () => navigatePortalTab('history'),
    },
    {
      id: 'cust-saved',
      label: 'Saved Professionals',
      icon: Heart,
      active: activeTab === 'saved',
      onSelect: () => navigatePortalTab('saved'),
    },
    {
      id: 'cust-cards',
      label: 'My Service Cards',
      icon: FileBadge2,
      active: activeTab === 'cards',
      onSelect: () => navigatePortalTab('cards'),
    },
    {
      id: 'cust-messages',
      label: 'Messages',
      icon: MessageSquare,
      active: activeTab === 'messages',
      onSelect: () => navigatePortalTab('messages'),
    },
    {
      id: 'cust-addresses',
      label: 'My Addresses',
      icon: MapPin,
      active: activeTab === 'addresses',
      onSelect: () => navigatePortalTab('addresses'),
    },
    {
      id: 'cust-notifications',
      label: 'Notifications',
      icon: Bell,
      active: activeTab === 'notifications',
      badge: unreadCount > 0 ? String(unreadCount) : undefined,
      onSelect: () => navigatePortalTab('notifications'),
    },
    {
      id: 'cust-support',
      label: 'Complaints & Disputes',
      icon: ShieldAlert,
      active: activeTab === 'support',
      onSelect: () => navigatePortalTab('support'),
    },
    {
      id: 'cust-profile',
      label: 'Profile & Settings',
      icon: Settings,
      active: activeTab === 'profile',
      onSelect: () => navigatePortalTab('profile'),
    },
    {
      id: 'cust-privacy',
      label: 'Privacy & Data Rights',
      icon: ShieldCheck,
      active: activeTab === 'privacy',
      onSelect: () => navigatePortalTab('privacy'),
    },
  ];

  const proItems: NavItemDef[] = [
    {
      id: 'pro-overview',
      label: 'Overview',
      icon: LayoutDashboard,
      active: !activeTab || activeTab === 'overview',
      onSelect: () => navigatePortalTab('overview'),
    },
    {
      id: 'pro-requests',
      label: 'New Service Requests',
      icon: Inbox,
      active: activeTab === 'requests',
      onSelect: () => navigatePortalTab('requests'),
    },
    {
      id: 'pro-active',
      label: 'Active Jobs',
      icon: Briefcase,
      active: activeTab === 'active',
      onSelect: () => navigatePortalTab('active'),
    },
    {
      id: 'pro-history',
      label: 'Service History',
      icon: History,
      active: activeTab === 'history',
      onSelect: () => navigatePortalTab('history'),
    },
    {
      id: 'pro-schedule',
      label: 'Availability & Schedule',
      icon: CalendarClock,
      active: activeTab === 'schedule',
      onSelect: () => navigatePortalTab('schedule'),
    },
    {
      id: 'pro-services',
      label: 'My Services & Pricing',
      icon: Wrench,
      active: activeTab === 'services',
      onSelect: () => navigatePortalTab('services'),
    },
    {
      id: 'pro-earnings',
      label: 'Earnings & Transactions',
      icon: Wallet,
      active: activeTab === 'earnings',
      onSelect: () => navigatePortalTab('earnings'),
    },
    {
      id: 'pro-messages',
      label: 'Customer Messages',
      icon: MessageSquare,
      active: activeTab === 'messages',
      onSelect: () => navigatePortalTab('messages'),
    },
    {
      id: 'pro-reviews',
      label: 'Reviews & Performance',
      icon: Award,
      active: activeTab === 'reviews',
      onSelect: () => navigatePortalTab('reviews'),
    },
    {
      id: 'pro-verification',
      label: 'Verification & Documents',
      icon: UserCheck,
      active: activeTab === 'verification',
      onSelect: () => navigatePortalTab('verification'),
    },
    {
      id: 'pro-alerts',
      label: 'Notifications',
      icon: Bell,
      active: activeTab === 'alerts',
      badge: unreadCount > 0 ? String(unreadCount) : undefined,
      onSelect: () => navigatePortalTab('alerts'),
    },
    {
      id: 'pro-appeals',
      label: 'Complaints & Disputes',
      icon: ShieldAlert,
      active: activeTab === 'appeals',
      onSelect: () => navigatePortalTab('appeals'),
    },
    {
      id: 'pro-profile',
      label: 'Profile & Settings',
      icon: Settings,
      active: activeTab === 'profile',
      onSelect: () => navigatePortalTab('profile'),
    },
    {
      id: 'pro-privacy',
      label: 'Privacy & Data Rights',
      icon: ShieldCheck,
      active: activeTab === 'privacy',
      onSelect: () => navigatePortalTab('privacy'),
    },
  ];

  const adminItems: NavItemDef[] = [
    {
      id: 'adm-verifications',
      label: 'Verifications',
      icon: UserCheck,
      active: !activeTab || activeTab === 'verifications',
      onSelect: () => navigatePortalTab('verifications'),
    },
    {
      id: 'adm-bookings',
      label: 'Bookings',
      icon: ClipboardList,
      active: activeTab === 'bookings',
      onSelect: () => navigatePortalTab('bookings'),
    },
    {
      id: 'adm-complaints',
      label: 'Complaints',
      icon: Scale,
      active: activeTab === 'complaints',
      onSelect: () => navigatePortalTab('complaints'),
    },
    {
      id: 'adm-logs',
      label: 'Audit Logs',
      icon: Activity,
      active: activeTab === 'logs',
      onSelect: () => navigatePortalTab('logs'),
    },
    {
      id: 'adm-compliance',
      label: 'Compliance',
      icon: ShieldCheck,
      active: activeTab === 'compliance',
      onSelect: () => navigatePortalTab('compliance'),
    },
    {
      id: 'adm-support',
      label: 'Help & Support',
      icon: HelpCircle,
      active: activeTab === 'support',
      onSelect: () => navigatePortalTab('support'),
    },
  ];

  const primarySectionTitle = !isAuthenticated
    ? 'Explore DURUSTO'
    : canShowAdminNav
      ? 'Administration'
      : activeRole === 'SERVICE_PROFESSIONAL'
        ? 'Professional Workspace'
        : 'Customer Account';

  const primaryItems = !isAuthenticated
    ? guestItems
    : canShowAdminNav
      ? adminItems
      : activeRole === 'SERVICE_PROFESSIONAL'
        ? proItems
        : customerItems;

  return createPortal(
    <div
      style={{ zIndex: getOverlayZIndex(drawerIdRef.current, 80) }}
      className="fixed inset-0 flex justify-end bg-black/55 backdrop-blur-sm durusto-overlay-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-overlay-variant="drawer"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && isTopOverlay(drawerIdRef.current)) {
          closeGlobalNav();
        }
      }}
      onTouchMove={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault();
        }
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="flex h-[var(--durusto-vv-height,100dvh)] max-h-[var(--durusto-vv-height,100dvh)] w-full max-w-sm flex-col overflow-hidden border-l border-[var(--line)] bg-[var(--surface-elevated)] text-[var(--ink)] shadow-2xl outline-none pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--line)] px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="sr-only">DURUSTO Navigation</h2>
            <DurustoLogo variant="horizontal" size="sm" showSublabel={accountLabel} />
          </div>
          <button
            type="button"
            onClick={closeGlobalNav}
            aria-label="Close menu"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto durusto-overlay-scroll px-4 py-4 space-y-5">
          {/* Session Mode Indicator */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-3.5 py-2.5">
            <div className="text-xs">
              <p className="font-semibold text-[var(--ink)]">
                {canShowAdminNav
                  ? 'Admin Portal'
                  : activeRole === 'SERVICE_PROFESSIONAL'
                    ? 'Professional Account'
                    : activeRole === 'USER'
                      ? 'Customer Account'
                      : 'Guest Access'}
              </p>
              <p className="text-[11px] text-[var(--muted)]">
                {isLive
                  ? 'Signed in'
                  : isSandboxMode
                    ? 'Demo experience (sample data)'
                    : 'Sign in for bookings & history'}
              </p>
            </div>
            <StatusBadge
              tone={isLive ? 'success' : isSandboxMode ? 'warning' : 'neutral'}
              label={isLive ? 'Active' : isSandboxMode ? 'Demo' : 'Guest'}
            />
          </div>

          {/* Role-Specific Primary Navigation */}
          <nav aria-label={primarySectionTitle} className="space-y-0.5">
            <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
              {primarySectionTitle}
            </p>
            {primaryItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={item.active ? 'page' : undefined}
                  onClick={() => runAndClose(item.onSelect)}
                  className={`flex min-h-[42px] w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-sm transition-colors cursor-pointer ${
                    item.active
                      ? 'bg-[var(--brand-soft)] font-semibold text-[var(--brand)]'
                      : 'font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon className={`h-4 w-4 shrink-0 ${item.active ? 'text-[var(--brand)]' : 'text-[var(--muted)]'}`} aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge && (
                    <span className="rounded-md bg-[var(--brand)] px-1.5 py-0.5 text-[11px] font-bold text-white">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Help, Feedback & Privacy */}
          <nav aria-label="Help and privacy navigation" className="space-y-0.5 border-t border-[var(--line)] pt-4">
            <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
              Help &amp; Privacy
            </p>
            <button
              type="button"
              onClick={() => runAndClose(openHelpCenter)}
              className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
            >
              <HelpCircle className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
              <span>Help Centre &amp; FAQs</span>
            </button>
            <button
              type="button"
              onClick={() => runAndClose(openFeedbackModal)}
              className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
            >
              <MessageSquarePlus className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
              <span>Send Feedback</span>
            </button>
            <button
              type="button"
              onClick={() => runAndClose(openContactUs)}
              className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
            >
              <Mail className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
              <span>Contact Us</span>
            </button>
            <button
              type="button"
              onClick={() => runAndClose(openPrivacyPreferences)}
              className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
            >
              <SlidersHorizontal className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
              <span>Privacy Preferences</span>
            </button>
            {isAuthenticated && (
              <button
                type="button"
                onClick={() => runAndClose(openOfficialSupport)}
                className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                <span>Complaints &amp; Support</span>
              </button>
            )}
          </nav>

          {/* Policies & Legal */}
          <nav aria-label="Policies and legal documents" className="space-y-0.5 border-t border-[var(--line)] pt-4">
            <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
              Policies &amp; Legal
            </p>
            {POLICY_DOCUMENTS.map((doc) => (
              <button
                key={doc.id}
                type="button"
                onClick={() => runAndClose(() => openPolicyViewer(doc.id))}
                className="flex min-h-[38px] w-full items-center gap-3 rounded-xl px-3 text-left text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" aria-hidden="true" />
                <span>{doc.shortLabel}</span>
              </button>
            ))}
          </nav>

          {/* Direct Contact */}
          <div className="space-y-1.5 border-t border-[var(--line)] pt-4">
            <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
              Direct Contact
            </p>
            <a
              href={buildSupportMailto()}
              className="flex min-h-[40px] items-center gap-3 rounded-xl px-3 text-xs font-medium text-[var(--brand)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{SUPPORT_EMAIL}</span>
            </a>
            <a
              href={SUPPORT_LINKEDIN_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-[40px] items-center gap-3 rounded-xl px-3 text-xs font-medium text-[var(--brand)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>LinkedIn Profile</span>
            </a>
            <p className="px-3 text-[11px] leading-relaxed text-[var(--muted)]">
              {SUPPORT_DISCLAIMERS.additionalChannelOnly}
            </p>
          </div>

          {/* Appearance & Language */}
          <div className="space-y-2.5 border-t border-[var(--line)] pt-4">
            <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
              Preferences
            </p>
            <button
              type="button"
              onClick={toggleDark}
              className="flex min-h-[40px] w-full items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--brand)] cursor-pointer"
            >
              <span className="flex items-center gap-2">
                {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
                <span>Appearance</span>
              </span>
              <span className="text-[var(--muted)]">{isDark ? 'Dark' : 'Light'}</span>
            </button>

            <label className="flex min-h-[40px] items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 text-xs font-medium text-[var(--ink)]">
              <span className="flex shrink-0 items-center gap-2">
                <Globe className="h-4 w-4" aria-hidden="true" />
                <span>Language</span>
              </span>
              <select
                aria-label="Select language"
                value={lang}
                onChange={(e) => setLang(e.target.value)}
                className="min-h-[36px] max-w-[140px] cursor-pointer bg-transparent text-right text-xs font-medium text-[var(--ink)] outline-none"
              >
                {SUPPORTED_LANGUAGES.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.nativeLabel}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {isAuthenticated && (
          <div className="border-t border-[var(--line)] p-4">
            <button
              type="button"
              onClick={() =>
                runAndClose(() => {
                  void signOut();
                })
              }
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--line)] text-sm font-semibold text-[var(--danger-ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
