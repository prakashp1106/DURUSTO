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
  SUPPORT_EMAIL,
  SUPPORT_LINKEDIN_URL,
  buildSupportMailto,
} from '../data/supportContacts';
import { getLanguageMeta, tr, type TranslationKey } from '../data/i18n';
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
    openLanguagePicker,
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
    ? tr(lang, 'navBrowsingAsGuest')
    : activeRole === 'SERVICE_PROFESSIONAL'
      ? currentProProfile?.displayName || tr(lang, 'roleProTitle')
      : currentUserProfile?.displayName || firebaseUser?.displayName || tr(lang, 'navMemberAccount');

  const runAndClose = (action: () => void, restoreFocus = false) => {
    restoreFocusOnCloseRef.current = restoreFocus;
    closeGlobalNav();
    window.requestAnimationFrame(action);
  };

  const POLICY_KEY_MAP: Record<string, TranslationKey> = {
    terms: 'termsOfService',
    privacy: 'privacyPolicy',
    cookies: 'cookiesAndStorage',
    safety: 'safetyGuidelines',
    grievance: 'complaintsAndGrievance',
    'data-rights': 'dataRights',
  };

  const guestItems: NavItemDef[] = [
    {
      id: 'guest-home',
      label: tr(lang, 'home'),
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
      label: tr(lang, 'findProsButton'),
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
      label: tr(lang, 'browseServices'),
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
      label: tr(lang, 'navSignInOrCreate'),
      icon: LogIn,
      active: parsedRoute.kind === 'auth',
      onSelect: () => {
        navigateTo('/auth/user/login');
        window.dispatchEvent(new PopStateEvent('popstate'));
      },
    },
  ];

  const customerItems: NavItemDef[] = [
    { id: 'cust-overview', label: tr(lang, 'navOverview'), icon: LayoutDashboard, active: !activeTab || activeTab === 'overview', onSelect: () => navigatePortalTab('overview') },
    { id: 'cust-find-pros', label: tr(lang, 'findProsButton'), icon: Search, active: activeTab === 'find-pros', onSelect: () => navigatePortalTab('find-pros') },
    { id: 'cust-services', label: tr(lang, 'browseServices'), icon: Grid, active: activeTab === 'categories', onSelect: () => navigatePortalTab('categories') },
    { id: 'cust-bookings', label: tr(lang, 'navMyBookings'), icon: ClipboardList, active: activeTab === 'bookings', onSelect: () => navigatePortalTab('bookings') },
    { id: 'cust-history', label: tr(lang, 'navServiceHistory'), icon: History, active: activeTab === 'history', onSelect: () => navigatePortalTab('history') },
    { id: 'cust-saved', label: tr(lang, 'navSavedPros'), icon: Heart, active: activeTab === 'saved', onSelect: () => navigatePortalTab('saved') },
    { id: 'cust-cards', label: tr(lang, 'navMyServiceCards'), icon: FileBadge2, active: activeTab === 'cards', onSelect: () => navigatePortalTab('cards') },
    { id: 'cust-messages', label: tr(lang, 'navMessages'), icon: MessageSquare, active: activeTab === 'messages', onSelect: () => navigatePortalTab('messages') },
    { id: 'cust-addresses', label: tr(lang, 'navMyAddresses'), icon: MapPin, active: activeTab === 'addresses', onSelect: () => navigatePortalTab('addresses') },
    { id: 'cust-notifications', label: tr(lang, 'navNotifications'), icon: Bell, active: activeTab === 'notifications', badge: unreadCount > 0 ? String(unreadCount) : undefined, onSelect: () => navigatePortalTab('notifications') },
    { id: 'cust-support', label: tr(lang, 'complaintsDisputes'), icon: ShieldAlert, active: activeTab === 'support', onSelect: () => navigatePortalTab('support') },
    { id: 'cust-profile', label: tr(lang, 'navProfileSettings'), icon: Settings, active: activeTab === 'profile', onSelect: () => navigatePortalTab('profile') },
    { id: 'cust-privacy', label: tr(lang, 'navPrivacyDataRights'), icon: ShieldCheck, active: activeTab === 'privacy', onSelect: () => navigatePortalTab('privacy') },
  ];

  const proItems: NavItemDef[] = [
    { id: 'pro-overview', label: tr(lang, 'navOverview'), icon: LayoutDashboard, active: !activeTab || activeTab === 'overview', onSelect: () => navigatePortalTab('overview') },
    { id: 'pro-requests', label: tr(lang, 'navNewRequests'), icon: Inbox, active: activeTab === 'requests', onSelect: () => navigatePortalTab('requests') },
    { id: 'pro-active', label: tr(lang, 'navActiveJobs'), icon: Briefcase, active: activeTab === 'active', onSelect: () => navigatePortalTab('active') },
    { id: 'pro-history', label: tr(lang, 'navServiceHistory'), icon: History, active: activeTab === 'history', onSelect: () => navigatePortalTab('history') },
    { id: 'pro-schedule', label: tr(lang, 'navAvailabilitySchedule'), icon: CalendarClock, active: activeTab === 'schedule', onSelect: () => navigatePortalTab('schedule') },
    { id: 'pro-services', label: tr(lang, 'navMyServicesPricing'), icon: Wrench, active: activeTab === 'services', onSelect: () => navigatePortalTab('services') },
    { id: 'pro-earnings', label: tr(lang, 'navEarningsTransactions'), icon: Wallet, active: activeTab === 'earnings', onSelect: () => navigatePortalTab('earnings') },
    { id: 'pro-messages', label: tr(lang, 'navCustomerMessages'), icon: MessageSquare, active: activeTab === 'messages', onSelect: () => navigatePortalTab('messages') },
    { id: 'pro-reviews', label: tr(lang, 'navReviewsPerformance'), icon: Award, active: activeTab === 'reviews', onSelect: () => navigatePortalTab('reviews') },
    { id: 'pro-verification', label: tr(lang, 'navVerificationDocs'), icon: UserCheck, active: activeTab === 'verification', onSelect: () => navigatePortalTab('verification') },
    { id: 'pro-alerts', label: tr(lang, 'navNotifications'), icon: Bell, active: activeTab === 'alerts', badge: unreadCount > 0 ? String(unreadCount) : undefined, onSelect: () => navigatePortalTab('alerts') },
    { id: 'pro-appeals', label: tr(lang, 'complaintsDisputes'), icon: ShieldAlert, active: activeTab === 'appeals', onSelect: () => navigatePortalTab('appeals') },
    { id: 'pro-profile', label: tr(lang, 'navProfileSettings'), icon: Settings, active: activeTab === 'profile', onSelect: () => navigatePortalTab('profile') },
    { id: 'pro-privacy', label: tr(lang, 'navPrivacyDataRights'), icon: ShieldCheck, active: activeTab === 'privacy', onSelect: () => navigatePortalTab('privacy') },
  ];

  const adminItems: NavItemDef[] = [
    { id: 'adm-verifications', label: tr(lang, 'navVerifications'), icon: UserCheck, active: !activeTab || activeTab === 'verifications', onSelect: () => navigatePortalTab('verifications') },
    { id: 'adm-bookings', label: tr(lang, 'navBookings'), icon: ClipboardList, active: activeTab === 'bookings', onSelect: () => navigatePortalTab('bookings') },
    { id: 'adm-complaints', label: tr(lang, 'navComplaints'), icon: Scale, active: activeTab === 'complaints', onSelect: () => navigatePortalTab('complaints') },
    { id: 'adm-logs', label: tr(lang, 'navAuditLogs'), icon: Activity, active: activeTab === 'logs', onSelect: () => navigatePortalTab('logs') },
    { id: 'adm-compliance', label: tr(lang, 'navCompliance'), icon: ShieldCheck, active: activeTab === 'compliance', onSelect: () => navigatePortalTab('compliance') },
    { id: 'adm-support', label: tr(lang, 'navHelpSupport'), icon: HelpCircle, active: activeTab === 'support', onSelect: () => navigatePortalTab('support') },
  ];

  const primarySectionTitle = !isAuthenticated
    ? tr(lang, 'navExploreSection')
    : canShowAdminNav
      ? tr(lang, 'navAdminSection')
      : activeRole === 'SERVICE_PROFESSIONAL'
        ? tr(lang, 'navProSection')
        : tr(lang, 'navCustomerSection');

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
        className="flex h-[var(--durusto-vv-height,100dvh)] max-h-[var(--durusto-vv-height,100dvh)] w-full max-w-sm flex-col overflow-hidden border-s border-[var(--line)] bg-[var(--surface-elevated)] text-[var(--ink)] shadow-2xl outline-none pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--line)] px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="sr-only">{tr(lang, 'navTitleSrOnly')}</h2>
            <DurustoLogo variant="horizontal" size="sm" showSublabel={accountLabel} />
          </div>
          <button
            type="button"
            onClick={closeGlobalNav}
            aria-label={tr(lang, 'navCloseMenu')}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto durusto-overlay-scroll px-4 py-4 space-y-5">
          {/* Session Mode Indicator */}
          <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-3.5 py-2.5">
            <div className="min-w-0 text-xs">
              <p className="font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
                {canShowAdminNav
                  ? tr(lang, 'entryAdminPortal')
                  : activeRole === 'SERVICE_PROFESSIONAL'
                    ? tr(lang, 'roleProTitle')
                    : activeRole === 'USER'
                      ? tr(lang, 'navCustomerSection')
                      : tr(lang, 'navGuestAccess')}
              </p>
              <p className="text-[11px] text-[var(--muted)] [overflow-wrap:anywhere]">
                {isLive
                  ? tr(lang, 'navSignedIn')
                  : isSandboxMode
                    ? tr(lang, 'navDemoExperience')
                    : tr(lang, 'navSignInForHistory')}
              </p>
            </div>
            <StatusBadge
              tone={isLive ? 'success' : isSandboxMode ? 'warning' : 'neutral'}
              label={
                isLive
                  ? tr(lang, 'navBadgeActive')
                  : isSandboxMode
                    ? tr(lang, 'navBadgeDemo')
                    : tr(lang, 'navBadgeGuest')
              }
            />
          </div>

          {/* Role-Specific Primary Navigation */}
          <nav aria-label={primarySectionTitle} className="space-y-0.5">
            <p className="px-2 pb-1 text-[11px] font-semibold text-[var(--muted)]">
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
                  className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 text-start text-[15px] transition-colors cursor-pointer ${
                    item.active
                      ? 'bg-[var(--brand-soft)] font-semibold text-[var(--brand)]'
                      : 'font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon className={`h-4 w-4 shrink-0 ${item.active ? 'text-[var(--brand)]' : 'text-[var(--muted)]'}`} aria-hidden="true" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{item.label}</span>
                  </span>
                  {item.badge && (
                    <span className="shrink-0 rounded-md bg-[var(--brand)] px-1.5 py-0.5 text-[11px] font-bold text-white">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Help, Feedback & Privacy */}
          <nav aria-label={tr(lang, 'navHelpPrivacySection')} className="space-y-0.5 border-t border-[var(--line)] pt-4">
            <p className="px-2 pb-1 text-[11px] font-semibold text-[var(--muted)]">
              {tr(lang, 'navHelpPrivacySection')}
            </p>
            <button
              type="button"
              onClick={() => runAndClose(openHelpCenter)}
              className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-start text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
            >
              <HelpCircle className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{tr(lang, 'navHelpCentreFaqs')}</span>
            </button>
            <button
              type="button"
              onClick={() => runAndClose(openFeedbackModal)}
              className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-start text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
            >
              <MessageSquarePlus className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{tr(lang, 'sendFeedback')}</span>
            </button>
            <button
              type="button"
              onClick={() => runAndClose(openContactUs)}
              className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-start text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
            >
              <Mail className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{tr(lang, 'contactUs')}</span>
            </button>
            <button
              type="button"
              onClick={() => runAndClose(openPrivacyPreferences)}
              className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-start text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
            >
              <SlidersHorizontal className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{tr(lang, 'privacyPreferences')}</span>
            </button>
            {isAuthenticated && (
              <button
                type="button"
                onClick={() => runAndClose(openOfficialSupport)}
                className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-start text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{tr(lang, 'navComplaintsSupport')}</span>
              </button>
            )}
          </nav>

          {/* Policies & Legal */}
          <nav aria-label={tr(lang, 'navPoliciesLegalSection')} className="space-y-0.5 border-t border-[var(--line)] pt-4">
            <p className="px-2 pb-1 text-[11px] font-semibold text-[var(--muted)]">
              {tr(lang, 'navPoliciesLegalSection')}
            </p>
            {POLICY_DOCUMENTS.map((doc) => (
              <button
                key={doc.id}
                type="button"
                onClick={() => runAndClose(() => openPolicyViewer(doc.id))}
                className="flex min-h-[38px] w-full items-center gap-3 rounded-xl px-3 text-start text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" aria-hidden="true" />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {POLICY_KEY_MAP[doc.id] ? tr(lang, POLICY_KEY_MAP[doc.id]) : doc.shortLabel}
                </span>
              </button>
            ))}
          </nav>

          {/* Direct Contact */}
          <div className="space-y-1.5 border-t border-[var(--line)] pt-4">
            <p className="px-2 text-[11px] font-semibold text-[var(--muted)]">
              {tr(lang, 'navDirectContactSection')}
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
              <span className="min-w-0 [overflow-wrap:anywhere]">{tr(lang, 'navLinkedInProfile')}</span>
            </a>
            <p className="px-3 text-[11px] leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
              {tr(lang, 'ctAdditionalOnly')}
            </p>
          </div>

          {/* Appearance & Language */}
          <div className="space-y-2.5 border-t border-[var(--line)] pt-4">
            <p className="px-2 text-[11px] font-semibold text-[var(--muted)]">
              {tr(lang, 'navPreferencesSection')}
            </p>
            <button
              type="button"
              onClick={toggleDark}
              className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--brand)] cursor-pointer"
            >
              <span className="flex min-w-0 items-center gap-2">
                {isDark ? <Sun className="h-4 w-4 shrink-0" aria-hidden="true" /> : <Moon className="h-4 w-4 shrink-0" aria-hidden="true" />}
                <span className="min-w-0 [overflow-wrap:anywhere]">{tr(lang, 'navAppearance')}</span>
              </span>
              <span className="shrink-0 text-[var(--muted)]">
                {isDark ? tr(lang, 'navThemeDark') : tr(lang, 'navThemeLight')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => runAndClose(openLanguagePicker)}
              className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3.5 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--brand)] cursor-pointer"
            >
              <span className="flex shrink-0 items-center gap-2">
                <Globe className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" />
                <span>{tr(lang, 'language')}</span>
              </span>
              <span dir={getLanguageMeta(lang).dir} className="truncate font-semibold text-[var(--brand)]">
                {getLanguageMeta(lang).nativeLabel}
              </span>
            </button>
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
              <span>{tr(lang, 'signOut')}</span>
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
