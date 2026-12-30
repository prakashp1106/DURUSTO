import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildAuthPath,
  buildPortalPath,
  parseAppRoute,
  resolveRouteRedirect,
} from '../src/lib/routing';
import {
  computeFocusTrapTarget,
  createDialogStackController,
} from '../src/components/ui/Dialog';
import {
  enqueueToast,
  getToastSignature,
  MAX_VISIBLE_TOASTS,
  type ToastItem,
} from '../src/components/ui/Toast';
import { getButtonLayoutClasses } from '../src/components/ui/Button';
import {
  buildDeterministicTermsRecordId,
  evaluateAiConsentStatus,
  evaluateTermsAcceptance,
  formatConsentPurposeLabel,
} from '../src/lib/privacyEngine';
import { PRIVACY_NOTICE_VERSION, TERMS_VERSION, POLICY_DOCUMENTS } from '../src/data/policyContent';
import {
  buildFirstVisitPreferences,
  FIRST_VISIT_PREFS_KEY,
  OPTIONAL_PURPOSE_MAPPINGS,
  parseFirstVisitPreferences,
  shouldShowFirstVisitBanner,
} from '../src/lib/firstVisitPrefs';
import { HELP_CATEGORIES, HELP_FAQ_ITEMS } from '../src/data/helpCenterContent';
import {
  buildUnifiedHistory,
  computeCustomerOverviewMetrics,
  computeProEarningsSummary,
  computeProOverviewMetrics,
  filterAndPaginateHistory,
} from '../src/lib/accountMetrics';
import {
  mapVoiceErrorMessage,
  mergeTranscriptWithExistingText,
  resolveSpeechLocale,
} from '../src/lib/voiceAssist';
import {
  LINKEDIN_READY_MESSAGE,
  SUPPORT_EMAIL,
  SUPPORT_EXPECTATION_NOTE,
  SUPPORT_LINKEDIN_URL,
  SUPPORT_STAGE_NOTE,
  buildSupportEmailDraft,
} from '../src/data/supportContacts';
import type {
  ComplaintRecord,
  ConsentRecord,
  RepairCardRecord,
  ServiceRequestRecord,
} from '../src/types';

function readSource(relPath: string): string {
  return fs.readFileSync(path.resolve(relPath), 'utf8');
}

function testRoutingAndAuthRedirects(): void {
  // Base parsing & canonical builders
  assert.deepEqual(parseAppRoute('/'), { kind: 'entry' });
  assert.deepEqual(parseAppRoute('/index.html'), { kind: 'entry' });
  assert.deepEqual(parseAppRoute('/unknown/path'), { kind: 'entry' });
  assert.deepEqual(parseAppRoute('/auth/admin/register'), {
    kind: 'auth',
    role: 'ADMIN',
    mode: 'login',
  });
  assert.deepEqual(parseAppRoute('/auth/pro/register/'), {
    kind: 'auth',
    role: 'SERVICE_PROFESSIONAL',
    mode: 'register',
  });
  assert.deepEqual(parseAppRoute('/user', '?tab=bookings'), {
    kind: 'portal',
    role: 'USER',
    tab: 'bookings',
  });
  assert.deepEqual(parseAppRoute('/pro', '?tab=../../etc/passwd'), {
    kind: 'portal',
    role: 'SERVICE_PROFESSIONAL',
    tab: null,
  });
  assert.equal(buildAuthPath('ADMIN', 'register'), '/auth/admin/login');
  assert.equal(buildPortalPath('USER', 'bookings'), '/user?tab=bookings');
  assert.equal(buildPortalPath('USER', 'bad/tab'), '/user');

  // H1.1: Authenticated user presses browser Back to '/' -> redirects back to /user
  assert.deepEqual(
    resolveRouteRedirect({ pathname: '/', search: '', activeRole: 'USER' }),
    { targetPath: '/user', authSelection: null }
  );

  // H1.2: Authenticated user navigates to unauthorized portal URL -> redirects to own portal
  assert.deepEqual(
    resolveRouteRedirect({ pathname: '/admin', search: '?tab=audit', activeRole: 'USER' }),
    { targetPath: '/user', authSelection: null }
  );
  assert.deepEqual(
    resolveRouteRedirect({ pathname: '/user', search: '?tab=cards', activeRole: 'SERVICE_PROFESSIONAL' }),
    { targetPath: '/pro', authSelection: null }
  );
  assert.deepEqual(
    resolveRouteRedirect({ pathname: '/pro', search: '', activeRole: 'ADMIN' }),
    { targetPath: '/admin', authSelection: null }
  );

  // H1.3: Browser Forward after role-guard redirection -> still stays pinned to authorized portal
  assert.deepEqual(
    resolveRouteRedirect({ pathname: '/auth/pro/login', search: '', activeRole: 'USER' }),
    { targetPath: '/user', authSelection: null }
  );
  assert.deepEqual(
    resolveRouteRedirect({ pathname: '/user', search: '?tab=bookings', activeRole: 'USER' }),
    { targetPath: null, authSelection: null }
  );

  // H1.4: Sign-out followed by Back/Forward onto protected portal URLs -> redirects to '/'
  for (const portal of ['/user', '/pro', '/admin']) {
    assert.deepEqual(
      resolveRouteRedirect({ pathname: portal, search: '?tab=bookings', activeRole: null }),
      { targetPath: '/', authSelection: null }
    );
  }

  // L1: Unknown unauthenticated routes & /index.html normalize to '/'
  assert.deepEqual(
    resolveRouteRedirect({ pathname: '/does-not-exist', search: '', activeRole: null }),
    { targetPath: '/', authSelection: null }
  );
  assert.deepEqual(
    resolveRouteRedirect({ pathname: '/index.html', search: '', activeRole: null }),
    { targetPath: '/', authSelection: null }
  );
  assert.deepEqual(
    resolveRouteRedirect({ pathname: '/', search: '', activeRole: null }),
    { targetPath: null, authSelection: null }
  );

  // Auth canonicalization
  assert.deepEqual(
    resolveRouteRedirect({ pathname: '/auth/admin/register', search: '', activeRole: null }),
    { targetPath: '/auth/admin/login', authSelection: { role: 'ADMIN', mode: 'login' } }
  );
  assert.deepEqual(
    resolveRouteRedirect({ pathname: '/auth/user/login', search: '', activeRole: null }),
    { targetPath: null, authSelection: { role: 'USER', mode: 'login' } }
  );

  // Static contract checks for App.tsx & AuthPortal.tsx
  const appSrc = readSource('src/App.tsx');
  assert.ok(appSrc.includes('routeTick'), 'App.tsx must trigger route alignment on every popstate');
  assert.ok(appSrc.includes('resolveRouteRedirect'), 'App.tsx must use resolveRouteRedirect');
  assert.ok(appSrc.includes('onReset={handleShellReset}'), 'workspace-shell ErrorBoundary must wire onReset');
  assert.ok(appSrc.includes('key={shellResetKey}'), 'workspace-shell reset must remount crashing subtree');
  const appFn = appSrc.slice(appSrc.indexOf('export default function App()'));
  assert.ok(
    appFn.includes('<ErrorBoundary scope="app-root">') &&
      appFn.indexOf('<DurustoProvider>') < appFn.indexOf('<DurustoAppShell />'),
    'App() must mount DurustoProvider outside DurustoAppShell so workspace-shell ErrorBoundary preserves auth state'
  );
  assert.ok(
    appSrc.indexOf('<ErrorBoundary scope="workspace-shell"') < appSrc.indexOf('export default function App()'),
    'workspace-shell ErrorBoundary must live inside DurustoAppShell (below DurustoProvider in component tree)'
  );

  const authPortalSrc = readSource('src/components/AuthPortal.tsx');
  assert.ok(
    authPortalSrc.includes('setMode(role === \'ADMIN\' ? \'login\' : initialMode)'),
    'AuthPortal must sync mode when initialMode or role changes'
  );

  console.log('PASS [UI-1] Routing, popstate sync, role-guard redirects, sign-out Back/Forward, L1 canonicalization & AuthPortal sync');
}

function testNestedDialogStackAndFocusTrap(): void {
  let bodyOverflow = 'auto';
  const stack = createDialogStackController();
  const dialogA = Symbol('A');
  const dialogB = Symbol('B');
  const dialogC = Symbol('C');

  // Open A -> locks overflow to 'hidden'
  stack.open(dialogA, () => bodyOverflow, (v) => { bodyOverflow = v; });
  assert.equal(stack.size(), 1);
  assert.equal(stack.isTop(dialogA), true);
  assert.equal(bodyOverflow, 'hidden');

  // Duplicate open ignored
  stack.open(dialogA, () => bodyOverflow, (v) => { bodyOverflow = v; });
  assert.equal(stack.size(), 1);

  // Open B nested inside A -> only B is top
  stack.open(dialogB, () => bodyOverflow, (v) => { bodyOverflow = v; });
  assert.equal(stack.size(), 2);
  assert.equal(stack.isTop(dialogA), false);
  assert.equal(stack.isTop(dialogB), true);
  assert.equal(bodyOverflow, 'hidden');

  // Close B (simulates Escape on top dialog) -> A becomes top, overflow stays hidden
  stack.close(dialogB, (v) => { bodyOverflow = v; });
  assert.equal(stack.size(), 1);
  assert.equal(stack.isTop(dialogA), true);
  assert.equal(bodyOverflow, 'hidden');

  // Re-open B, then close A FIRST (out-of-order close) -> overflow MUST remain hidden while B is open
  stack.open(dialogB, () => bodyOverflow, (v) => { bodyOverflow = v; });
  stack.close(dialogA, (v) => { bodyOverflow = v; });
  assert.equal(stack.size(), 1);
  assert.equal(stack.isTop(dialogB), true);
  assert.equal(bodyOverflow, 'hidden');

  // Close final dialog B -> original 'auto' overflow is restored
  stack.close(dialogB, (v) => { bodyOverflow = v; });
  assert.equal(stack.size(), 0);
  assert.equal(stack.isTop(dialogB), false);
  assert.equal(bodyOverflow, 'auto');

  // Unexpected unmount cleanup with empty initial overflow
  bodyOverflow = '';
  stack.open(dialogC, () => bodyOverflow, (v) => { bodyOverflow = v; });
  assert.equal(bodyOverflow, 'hidden');
  stack.close(dialogC, (v) => { bodyOverflow = v; });
  stack.close(dialogC, (v) => { bodyOverflow = v; }); // idempotent double-close
  assert.equal(stack.size(), 0);
  assert.equal(bodyOverflow, '');

  // Focus trap decision matrix (M2)
  const panel = { id: 'panel' };
  const btn1 = { id: 'btn1' };
  const btn2 = { id: 'btn2' };
  const btn3 = { id: 'btn3' };
  const outside = { id: 'outside' };

  assert.equal(
    computeFocusTrapTarget({
      focusables: [],
      active: panel,
      panel,
      panelContainsActive: true,
      shiftKey: false,
    }),
    'panel'
  );
  assert.equal(
    computeFocusTrapTarget({
      focusables: [btn1, btn2, btn3],
      active: outside,
      panel,
      panelContainsActive: false,
      shiftKey: false,
    }),
    'first'
  );
  assert.equal(
    computeFocusTrapTarget({
      focusables: [btn1, btn2, btn3],
      active: outside,
      panel,
      panelContainsActive: false,
      shiftKey: true,
    }),
    'last'
  );
  assert.equal(
    computeFocusTrapTarget({
      focusables: [btn1, btn2, btn3],
      active: btn1,
      panel,
      panelContainsActive: true,
      shiftKey: true,
    }),
    'last'
  );
  assert.equal(
    computeFocusTrapTarget({
      focusables: [btn1, btn2, btn3],
      active: btn3,
      panel,
      panelContainsActive: true,
      shiftKey: false,
    }),
    'first'
  );
  assert.equal(
    computeFocusTrapTarget({
      focusables: [btn1, btn2, btn3],
      active: btn2,
      panel,
      panelContainsActive: true,
      shiftKey: false,
    }),
    null
  );

  // Dialog source contract checks
  const dialogSrc = readSource('src/components/ui/Dialog.tsx');
  assert.ok(dialogSrc.includes('isTopOverlay(dialogId)'), 'Dialog must gate Escape/Tab on top-of-stack');
  assert.ok(dialogSrc.includes('event.stopImmediatePropagation()'), 'Dialog Escape must stop sibling document listeners');
  assert.ok(dialogSrc.includes('getClientRects().length === 0'), 'Dialog visibility must support fixed-position controls');
  assert.equal(dialogSrc.includes('offsetParent'), false, 'Dialog must not rely on broken offsetParent visibility check');
  assert.ok(dialogSrc.includes('prev.isConnected'), 'Dialog must restore focus safely to connected trigger element');

  console.log('PASS [UI-2] Nested Dialog stack, out-of-order scroll lock restoration, Escape isolation & focus trap recapture');
}

function testToastDedupeAndAccessibilityContracts(): void {
  let seq = 0;
  const makeId = () => `t_${++seq}`;

  let queue: ToastItem[] = [];
  const r1 = enqueueToast(queue, { variant: 'error', title: 'Save failed', description: 'Try again.' }, MAX_VISIBLE_TOASTS, makeId, 100);
  queue = r1.items;
  assert.equal(r1.deduplicated, false);
  assert.equal(queue.length, 1);

  // Exact duplicate (with extra whitespace) is suppressed
  const dup = enqueueToast(queue, { variant: 'error', title: ' Save failed ', description: 'Try again. ' }, MAX_VISIBLE_TOASTS, makeId, 101);
  assert.equal(dup.deduplicated, true);
  assert.equal(dup.id, r1.id);
  assert.equal(dup.items.length, 1);

  // Same title with different variant is allowed
  const r2 = enqueueToast(queue, { variant: 'info', title: 'Save failed', description: 'Try again.' }, MAX_VISIBLE_TOASTS, makeId, 102);
  assert.equal(r2.deduplicated, false);
  queue = r2.items;
  assert.equal(queue.length, 2);

  // Bounded max visible count (adding 3 more distinct items keeps only 4)
  for (let i = 1; i <= 3; i += 1) {
    queue = enqueueToast(queue, { variant: 'success', title: `Saved ${i}` }, MAX_VISIBLE_TOASTS, makeId, 200 + i).items;
  }
  assert.equal(queue.length, MAX_VISIBLE_TOASTS);
  assert.equal(queue[0].title, 'Save failed');
  assert.equal(queue[0].variant, 'info');

  // After dismissing, identical signature can be enqueued again
  queue = queue.filter((t) => t.title !== 'Saved 3');
  const reAdd = enqueueToast(queue, { variant: 'success', title: 'Saved 3' }, MAX_VISIBLE_TOASTS, makeId, 300);
  assert.equal(reAdd.deduplicated, false);
  assert.equal(getToastSignature({ variant: 'success', title: 'A', description: 'B' }), 'success::A::B');

  // Live-region & timer cleanup contracts
  const toastSrc = readSource('src/components/ui/Toast.tsx');
  assert.ok(toastSrc.includes('role="status" aria-live="polite" aria-atomic="true" className="sr-only"'), 'ToastProvider must mount persistent polite live region');
  assert.ok(toastSrc.includes('role="alert" aria-live="assertive" aria-atomic="true" className="sr-only"'), 'ToastProvider must mount persistent assertive live region');
  assert.ok(toastSrc.includes('h-10 w-10'), 'Toast dismiss button must meet 40x40 touch target');
  assert.ok(toastSrc.includes('window.clearTimeout(timer)'), 'ToastCard must clean up auto-dismiss timer on unmount');
  assert.ok(toastSrc.includes('window.clearTimeout(announceTimerRef.current)'), 'ToastProvider must clean up announce timer on unmount');

  console.log('PASS [UI-3] Toast deduplication, bounded queue, persistent polite/assertive live regions & timer cleanup');
}

function testButtonErrorBoundaryAndPolishContracts(): void {
  // M6: Button fullWidth wrapping & touch target floor
  const fullCls = getButtonLayoutClasses(true);
  assert.ok(fullCls.includes('w-full'), 'fullWidth button must span width');
  assert.ok(fullCls.includes('whitespace-normal'), 'fullWidth button must permit wrapping');
  assert.equal(fullCls.includes('whitespace-nowrap'), false, 'fullWidth button must not force nowrap');
  assert.equal(fullCls.includes('shrink-0'), false, 'fullWidth button must not use shrink-0');

  const compactCls = getButtonLayoutClasses(false);
  assert.ok(compactCls.includes('sm:whitespace-nowrap'), 'inline button stays single-line on desktop');
  assert.ok(compactCls.includes('whitespace-normal'), 'inline button wraps cleanly for long mobile scripts');
  assert.ok(compactCls.includes('max-w-full'), 'inline button stays bounded within container width');

  const btnSrc = readSource('src/components/ui/Button.tsx');
  assert.equal(btnSrc.includes('min-h-[36px]'), false, 'Button sizes must meet 40px minimum touch target');

  // M5: ErrorBoundary diagnostic sanitization & recovery contract
  const ebSrc = readSource('src/components/ui/ErrorBoundary.tsx');
  assert.ok(ebSrc.includes('sanitizeDiagnosticName(error)'), 'ErrorBoundary must sanitize error name');
  assert.ok(ebSrc.includes('sanitizeComponentStack(info.componentStack)'), 'ErrorBoundary must sanitize component stack');
  assert.equal(ebSrc.includes('error.message'), false, 'ErrorBoundary must not log raw error.message');
  assert.equal(ebSrc.includes('window.location.search'), false, 'ErrorBoundary must not log query strings');
  assert.ok(ebSrc.includes('this.props.onReset?.()'), 'ErrorBoundary must invoke onReset callback');
  assert.ok(ebSrc.includes('Reload page'), 'ErrorBoundary must keep reload fallback');

  // M4: UserDashboard detailPro avatar responsive flex guard
  const udSrc = readSource('src/components/UserDashboard.tsx');
  assert.ok(udSrc.includes('h-16 w-16 shrink-0 rounded-xl object-cover'), 'detailPro avatar must include shrink-0');
  assert.ok(udSrc.includes('flex min-w-0 flex-1 items-start gap-2'), 'detailPro verification box must use min-w-0 flex-1');

  // L2: EntryScreen opens the accessible global LanguagePickerModal powered by Dialog (outside-click, Escape, focus trap & restoration)
  const entrySrc = readSource('src/components/EntryScreen.tsx');
  assert.ok(entrySrc.includes('openLanguagePicker'), 'EntryScreen must trigger the global LanguagePickerModal');
  assert.ok(entrySrc.includes('data-testid="entry-language-trigger"'), 'EntryScreen language trigger must expose stable test id');
  const langScreenSrc = readSource('src/components/LanguageSelectionScreen.tsx');
  assert.ok(langScreenSrc.includes('LanguagePickerModal') && langScreenSrc.includes('<Dialog'), 'LanguagePickerModal must reuse global Dialog primitive');
  const dialogSrc = readSource('src/components/ui/Dialog.tsx');
  assert.ok(dialogSrc.includes("event.key === 'Escape'"), 'Global Dialog must close on Escape');
  assert.ok(dialogSrc.includes('returnFocusRef') || dialogSrc.includes('.focus()'), 'Global Dialog must restore focus on close');

  // L3: Compact ErrorState touch targets
  const statesSrc = readSource('src/components/ui/States.tsx');
  assert.ok(statesSrc.includes('inline-flex min-h-[40px] items-center px-2'), 'Compact ErrorState actions must meet 40px touch target');

  // L4: FormField aria-invalid narrowing
  const formSrc = readSource('src/components/ui/FormField.tsx');
  assert.ok(formSrc.includes("invalid === true || invalid === 'true'"), 'FormField must treat only true/\"true\" aria-invalid as danger');

  // Asset check: zero raw '/src/assets/' paths in src/
  const walk = (dir: string, acc: string[] = []): string[] => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, acc);
      else if (/\.(ts|tsx|css|js)$/.test(entry.name)) acc.push(full);
    }
    return acc;
  };
  const rawAssetHits = walk(path.resolve('src')).filter((file) =>
    fs.readFileSync(file, 'utf8').includes('/src/assets/')
  );
  assert.deepEqual(rawAssetHits, [], `Found raw /src/assets/ string paths: ${rawAssetHits.join(', ')}`);

  console.log('PASS [UI-4] Button wrapping/40px floor, ErrorBoundary recovery/non-PII logging, M4 avatar guard, L2-L4 polish & ES asset imports');
}

function testMission032PolishContracts(): void {
  // EntryScreen: M3.1 primitive reuse & prohibited-literal guard
  const entrySrc = readSource('src/components/EntryScreen.tsx');
  assert.ok(entrySrc.includes("from './ui'"), 'EntryScreen must reuse M3.1 UI primitives');
  assert.ok(entrySrc.includes('<Card'), 'EntryScreen must use Card primitive');
  assert.ok(entrySrc.includes('<Button'), 'EntryScreen must use Button primitive');
  assert.ok(entrySrc.includes('<VisualServiceDiscovery'), 'EntryScreen must embed VisualServiceDiscovery');
  assert.equal(entrySrc.includes('<StatusBadge'), false, 'EntryScreen must avoid static pill StatusBadge clutter');
  assert.equal(entrySrc.includes('Demo fallback'), false, 'EntryScreen must not contain Demo fallback literal');
  assert.equal(entrySrc.includes('Local preview'), false, 'EntryScreen must not contain Local preview literal');
  assert.ok(entrySrc.includes('tabular-nums'), 'EntryScreen step indices must use tabular-nums');

  // AuthPortal: live Firebase Google + Email/Password primary auth, field-level validation & >=40px aria-pressed toggles
  const authSrc = readSource('src/components/AuthPortal.tsx');
  assert.ok(authSrc.includes('authSecureSignInBadge'), 'AuthPortal must explicitly label Secure Sign-In via i18n key');
  assert.equal(authSrc.includes('authDemoBadge'), false, 'AuthPortal primary auth form must not display Demo Experience badge');
  assert.equal(authSrc.includes('authDemoCreateCustomerCta'), false, 'AuthPortal must not label customer registration as Browser Demo Account');
  assert.equal(authSrc.includes('authDemoSubmitProCta'), false, 'AuthPortal must not label pro registration as Browser Demo Application');
  assert.equal(authSrc.includes('authCheckSignInOptions'), false, 'AuthPortal must not render Check Sign-In Options placeholder');
  assert.ok(authSrc.includes("'registration-form'"), 'AuthPortal registration form must be directly visible under Register');
  assert.equal(authSrc.includes('showDemoForm'), false, 'AuthPortal must not hide registration forms behind a collapsible Demo toggle');
  assert.ok(authSrc.includes('noValidate'), 'AuthPortal form must disable native bubbles for accessible inline errors');
  assert.ok(authSrc.includes('fieldErrors'), 'AuthPortal must provide field-level validation state');
  assert.ok(authSrc.includes('<AssistedFieldHeader'), 'AuthPortal must use accessible AssistedFieldHeader label wrapper');
  assert.ok(authSrc.includes('aria-pressed={active}'), 'AuthPortal subcategory & working day toggles must set aria-pressed');
  assert.ok(authSrc.includes('aria-pressed={mode === '), 'AuthPortal mode toggles must set aria-pressed');
  assert.ok(authSrc.includes('min-h-[40px]'), 'AuthPortal interactive toggles must meet 40px touch floor');
  assert.ok(authSrc.includes('authHidePassword') && authSrc.includes('authShowPassword'), 'AuthPortal must expose accessible localized password toggle labels');
  assert.ok(authSrc.includes('<ErrorState'), 'AuthPortal must use ErrorState for form-level errors');

  // UserDashboard: accessible intake label, EmptyState, SkeletonCard, ErrorState, aria-pressed sort/select & >=40px category buttons
  const udSrc = readSource('src/components/UserDashboard.tsx');
  assert.ok(udSrc.includes('label="Describe your issue"'), 'UserDashboard intake textarea must have explicit FormField label');
  assert.ok(udSrc.includes('label="Add details to refine"'), 'UserDashboard follow-up input must have explicit FormField label');
  assert.ok(udSrc.includes('matchingProsMeta.length === 0') && udSrc.includes('<EmptyState'), 'UserDashboard discovery must render EmptyState when no pros match');
  assert.ok(udSrc.includes('livePickerLoading') && udSrc.includes('<SkeletonCard'), 'UserDashboard must render SkeletonCard while live availability loads');
  assert.ok(udSrc.includes('aria-pressed={sortMode === m}'), 'UserDashboard sortMode buttons must set aria-pressed');
  assert.ok(udSrc.includes('aria-pressed={isSel}'), 'UserDashboard pro Select button must set aria-pressed');
  assert.ok(udSrc.includes('onDismiss={() => setAiError(\'\')}'), 'UserDashboard aiError must use dismissible ErrorState');
  assert.ok(udSrc.includes('onDismiss={() => setDispatchError(\'\')}'), 'UserDashboard dispatchError must use dismissible ErrorState');
  assert.ok(udSrc.includes('aria-label="Remove attachment"'), 'UserDashboard attachment removal must retain accessible label');
  assert.ok(udSrc.includes('handlePickCategoryDirect(catId, sub)'), 'UserDashboard Categories tab must keep quick-pick behavior via VisualServiceDiscovery');
  assert.ok(udSrc.includes('tabular-nums'), 'UserDashboard discovery metrics must use tabular-nums');

  // Regression guards from Stage 1 diff review (CSS cascade, busy isolation, focus preservation)
  assert.ok(authSrc.includes("busyAction === 'google'") && authSrc.includes("busyAction === 'form'"), 'AuthPortal must isolate google vs form busy spinners');
  assert.equal(authSrc.includes('variant="secondary"\n                size="lg"\n                fullWidth\n                loading={busy}'), false, 'AuthPortal submit must not collide Button secondary variant with bg-[var(--ink)] text-[var(--surface)]');
  assert.equal(entrySrc.includes('className="mt-6 bg-[var(--surface)]"'), false, 'EntryScreen Pro button must not carry dead bg-[var(--surface)] override on variant="outline"');
  assert.ok(udSrc.includes('livePickerLoading && !previewSchedule'), 'UserDashboard must keep SlotPickerCard mounted when refreshing dates');

  // Regression guards from Browser QA (HeadlessChrome/155.0.8059.12)
  const slotSrc = readSource('src/components/SlotPickerCard.tsx');
  assert.ok(slotSrc.includes('htmlFor={dateInputId}') && slotSrc.includes('id={dateInputId}'), 'SlotPickerCard date input must have linked label');
  assert.ok(slotSrc.includes('htmlFor={noteInputId}') && slotSrc.includes('id={noteInputId}'), 'SlotPickerCard note input must have linked label');
  assert.ok(slotSrc.includes('aria-pressed={isSelected}'), 'SlotPickerCard slot buttons must set aria-pressed');
  assert.ok(slotSrc.includes('bg-[var(--brand)] text-[var(--brand-ink)]'), 'SlotPickerCard selected slot must use WCAG AA semantic brand tokens');
  assert.equal(slotSrc.includes('bg-teal-600 text-white'), false, 'SlotPickerCard must not use low-contrast bg-teal-600 text-white (3.67:1)');
  assert.ok(slotSrc.includes('min-h-[40px]'), 'SlotPickerCard controls must meet 40px touch floor');
  assert.equal(entrySrc.includes("tr(lang, 'entryAdminPortal')"), false, 'EntryScreen footer must NOT publicly advertise the developer-only Admin Portal link');
  assert.equal(udSrc.includes('min-h-[38px]'), false, 'UserDashboard sidebar footer buttons must meet 40px touch floor');

  // Anti-regression: zero static pill badge borders introduced on StatusBadge usage
  assert.equal(udSrc.includes('rounded-full border px-2 py-0.5'), false, 'Avoid static pill badge chrome in UserDashboard');

  console.log('PASS [UI-5] M3.2 onboarding, AuthPortal live/sandbox separation, field errors, Discovery EmptyState/SkeletonCard, cascade/QA fixes & >=40px touch floors');
}

function testMission0331PrivacyFoundationContracts(): void {
  // 1. evaluateAiConsentStatus matrix (strict deny-by-default)
  assert.equal(evaluateAiConsentStatus([], PRIVACY_NOTICE_VERSION).status, 'MISSING');
  const makeRec = (overrides: Partial<ConsentRecord>): ConsentRecord => ({
    id: overrides.id || 'c1',
    userId: overrides.userId || 'u1',
    purposeId: overrides.purposeId || 'AI_PROBLEM_CLASSIFICATION',
    granted: overrides.granted ?? true,
    noticeVersion: overrides.noticeVersion || PRIVACY_NOTICE_VERSION,
    source: overrides.source || 'PRIVACY_CENTER',
    recordedAt: overrides.recordedAt || '2026-12-20T10:00:00.000Z',
    ...(overrides.withdrawnAt ? { withdrawnAt: overrides.withdrawnAt } : {}),
  });
  assert.equal(
    evaluateAiConsentStatus([makeRec({ granted: true })], PRIVACY_NOTICE_VERSION).status,
    'GRANTED'
  );
  assert.equal(
    evaluateAiConsentStatus([makeRec({ granted: false })], PRIVACY_NOTICE_VERSION).status,
    'DENIED'
  );
  assert.equal(
    evaluateAiConsentStatus(
      [makeRec({ granted: false, withdrawnAt: '2026-12-20T10:05:00.000Z' })],
      PRIVACY_NOTICE_VERSION
    ).status,
    'REVOKED'
  );
  assert.equal(
    evaluateAiConsentStatus([makeRec({ noticeVersion: '2025-01-old' })], PRIVACY_NOTICE_VERSION).status,
    'STALE_VERSION'
  );
  // Same-timestamp tie-break: withdrawal/denial MUST beat grant
  const tieGrant = makeRec({ id: 'z_grant', granted: true, recordedAt: '2026-12-20T10:00:00.000Z' });
  const tieWithdraw = makeRec({
    id: 'a_withdraw',
    granted: false,
    withdrawnAt: '2026-12-20T10:00:00.000Z',
    recordedAt: '2026-12-20T10:00:00.000Z',
  });
  assert.equal(
    evaluateAiConsentStatus([tieGrant, tieWithdraw], PRIVACY_NOTICE_VERSION).status,
    'REVOKED'
  );
  assert.equal(
    evaluateAiConsentStatus([tieWithdraw, tieGrant], PRIVACY_NOTICE_VERSION).status,
    'REVOKED'
  );

  // 2. evaluateTermsAcceptance matrix (separate from optional AI consent)
  assert.equal(evaluateTermsAcceptance([], TERMS_VERSION).status, 'REQUIRED');
  assert.equal(
    evaluateTermsAcceptance([makeRec({ purposeId: 'AI_PROBLEM_CLASSIFICATION', granted: true })], TERMS_VERSION).status,
    'REQUIRED',
    'Optional AI grant must never satisfy Terms acceptance'
  );
  assert.equal(
    evaluateTermsAcceptance(
      [makeRec({ purposeId: 'TERMS_OF_SERVICE', noticeVersion: TERMS_VERSION, granted: true })],
      TERMS_VERSION
    ).status,
    'ACCEPTED'
  );
  assert.equal(
    evaluateTermsAcceptance(
      [makeRec({ purposeId: 'TERMS_OF_SERVICE', noticeVersion: '2025-01-old', granted: true })],
      TERMS_VERSION
    ).status,
    'UPDATE_REQUIRED'
  );
  assert.equal(
    evaluateTermsAcceptance([], TERMS_VERSION, '2026-06-01T00:00:00.000Z').status,
    'UPDATE_REQUIRED',
    'Legacy termsAcceptedAt timestamp must prompt re-acknowledgement under versioned Terms'
  );

  // 3. Deterministic Terms record ID uniqueness & Firestore length limit
  const id1 = buildDeterministicTermsRecordId('uid_alpha', TERMS_VERSION);
  const id2 = buildDeterministicTermsRecordId('uid_alpha', TERMS_VERSION);
  const id3 = buildDeterministicTermsRecordId('uid_beta', TERMS_VERSION);
  const longPrefix = 'u'.repeat(80);
  const longA = buildDeterministicTermsRecordId(`${longPrefix}_A`, TERMS_VERSION);
  const longB = buildDeterministicTermsRecordId(`${longPrefix}_B`, TERMS_VERSION);
  assert.equal(id1, id2, 'Deterministic ID must match for identical user+version');
  assert.notEqual(id1, id3, 'Deterministic ID must differ across users');
  assert.notEqual(longA, longB, 'Long UIDs sharing prefix must not collide');
  assert.ok(longA.length <= 128 && longB.length <= 128, 'Firestore doc ID must stay <= 128 chars');

  // 4. Plain-language labels & complete draft policy set
  assert.equal(formatConsentPurposeLabel('AI_PROBLEM_CLASSIFICATION').includes('AI_PROBLEM_CLASSIFICATION'), false);
  assert.equal(POLICY_DOCUMENTS.length, 6, 'All 6 core draft policy documents must be registered');
  assert.ok(
    POLICY_DOCUMENTS.every((d) => d.statusLabel === 'Pre-launch edition' && !d.title.includes('(Draft)')),
    'All policy documents must display clean Pre-launch edition status without (Draft) alarm labels'
  );
  assert.ok(
    POLICY_DOCUMENTS.every((d) => d.requiresLegalReview.length > 0),
    'Internal requiresLegalReview tracking metadata must remain preserved for launch readiness'
  );

  // 5. Source invariants (no silent stamping, global consent sync, no Auth churn, no auto-submit)
  const fsSrc = readSource('src/lib/firestoreService.ts');
  assert.equal(fsSrc.includes('termsAcceptedAt: new Date().toISOString()'), false, 'firestoreService must not silently stamp termsAcceptedAt on create');
  assert.equal(fsSrc.includes('termsAcceptedAt: priv.termsAcceptedAt || toIso(uData.createdAt)'), false, 'firestoreService must not fabricate termsAcceptedAt from createdAt');
  assert.ok(fsSrc.includes('export async function recordTermsAcceptanceFs('), 'firestoreService must export race-safe recordTermsAcceptanceFs');

  const ctxSrc = readSource('src/context/DurustoContext.tsx');
  assert.ok(ctxSrc.includes('subscribeUserConsents('), 'DurustoContext must maintain global live consent subscription');
  assert.ok(ctxSrc.includes("const DEMO_CONSENTS_KEY = 'durusto_demo_consents_v1'"), 'Demo consents must persist under isolated Demo key');
  assert.ok(ctxSrc.includes('}, [reportDbError]);'), 'onAuthStateChanged listener must not depend on lang');
  assert.equal(ctxSrc.includes('termsAcceptedAt: now,\n      isDemo: useSandbox'), false, 'registerUserAccount must not silently stamp termsAcceptedAt');

  const udSrc = readSource('src/components/UserDashboard.tsx');
  assert.equal(udSrc.includes('hasAiConsentOptInHint'), false, 'UserDashboard must use authoritative global consent state instead of localStorage hint');
  assert.equal(udSrc.includes('AI_PROBLEM_CLASSIFICATION'), false, 'UserDashboard must not expose internal AI_PROBLEM_CLASSIFICATION identifier to customers');
  assert.ok(udSrc.includes('<AiConsentDialog'), 'UserDashboard must render inline AiConsentDialog');
  assert.ok(udSrc.includes('Try AI classification again'), 'UserDashboard must require explicit retry click after granting AI consent');

  const authSrc = readSource('src/components/AuthPortal.tsx');
  assert.ok(authSrc.includes('const [aiConsentOptIn, setAiConsentOptIn] = useState(false);'), 'Optional AI consent must be unbundled and default OFF');
  assert.ok(authSrc.includes("openPolicyViewer('terms')") && authSrc.includes("openPolicyViewer('privacy')"), 'AuthPortal must link Terms and Privacy directly');

  const entrySrc = readSource('src/components/EntryScreen.tsx');
  assert.ok(entrySrc.includes("openPolicyViewer(item.id)"), 'EntryScreen footer must open PolicyModal for all 6 documents');

  const privacySrc = readSource('src/components/PrivacyRightsPanel.tsx');
  assert.equal(privacySrc.includes('subscribeUserConsents'), false, 'PrivacyRightsPanel must reuse global context consent subscription');
  assert.ok(privacySrc.includes('Consent &amp; policy history'), 'PrivacyRightsPanel must render Consent History');
  assert.ok(privacySrc.includes('aria-pressed={granted}'), 'PrivacyRightsPanel consent controls must expose aria-pressed');

  console.log('PASS [UI-6] M3.3.1 privacy evaluators, tie-break rules, deterministic Terms ID, draft policies & consent invariants');
}

function testBatch1PrivacyPrefsAndGlobalHelpContracts(): void {
  // 1. firstVisitPrefs pure helper logic
  const rejected = buildFirstVisitPreferences('REJECT_ALL', PRIVACY_NOTICE_VERSION, undefined, '2026-12-28T00:00:00.000Z');
  assert.equal(rejected.decision, 'REJECT_ALL');
  assert.equal(Object.values(rejected.optional).every((v) => v === false), true);

  const accepted = buildFirstVisitPreferences('ACCEPT_ALL', PRIVACY_NOTICE_VERSION, undefined, '2026-12-28T00:00:00.000Z');
  assert.equal(accepted.decision, 'ACCEPT_ALL');
  assert.equal(Object.values(accepted.optional).every((v) => v === true), true);

  const custom = buildFirstVisitPreferences(
    'CUSTOM',
    PRIVACY_NOTICE_VERSION,
    { aiAssistance: true, locationEnhancement: false, evidenceMetadata: true, productUpdates: false },
    '2026-12-28T00:00:00.000Z'
  );
  assert.equal(custom.optional.aiAssistance, true);
  assert.equal(custom.optional.locationEnhancement, false);
  assert.equal(custom.optional.evidenceMetadata, true);
  assert.equal(custom.optional.productUpdates, false);

  const roundTripped = parseFirstVisitPreferences(JSON.stringify(custom));
  assert.deepEqual(roundTripped, custom);
  assert.equal(parseFirstVisitPreferences(null), null);
  assert.equal(parseFirstVisitPreferences('{not-json'), null);
  assert.equal(parseFirstVisitPreferences(JSON.stringify({ version: PRIVACY_NOTICE_VERSION, decision: 'MAYBE' })), null);

  assert.equal(shouldShowFirstVisitBanner(null, PRIVACY_NOTICE_VERSION), true);
  assert.equal(shouldShowFirstVisitBanner({ ...rejected, version: '2025-old' }, PRIVACY_NOTICE_VERSION), true);
  assert.equal(shouldShowFirstVisitBanner(rejected, PRIVACY_NOTICE_VERSION), false);
  assert.equal(FIRST_VISIT_PREFS_KEY, 'durusto_first_visit_prefs_v1');
  assert.equal(OPTIONAL_PURPOSE_MAPPINGS.some((m) => m.purposeId === 'TERMS_OF_SERVICE'), false, 'First-visit prefs must never bundle TERMS_OF_SERVICE');
  assert.equal(OPTIONAL_PURPOSE_MAPPINGS.some((m) => m.purposeId === 'CORE_BOOKING_FULFILLMENT'), false, 'First-visit prefs must never bundle CORE_BOOKING_FULFILLMENT');

  // 2. Help Centre content integrity (non-empty, unique IDs, all categories covered, no placeholder phones)
  assert.equal(HELP_CATEGORIES.length, 7, 'Help Centre should cover all 7 categories');
  assert.ok(HELP_FAQ_ITEMS.length >= 14, 'Help Centre should include comprehensive FAQ coverage');
  const seenIds = new Set<string>();
  for (const item of HELP_FAQ_ITEMS) {
    assert.equal(seenIds.has(item.id), false, `Duplicate FAQ id: ${item.id}`);
    seenIds.add(item.id);
    assert.ok(item.answer.length > 0, `FAQ ${item.id} must have answer text`);
    const combined = `${item.question} ${item.answer.join(' ')}`;
    assert.equal(/\+91[\s-]?\d{5}/.test(combined), false, `FAQ ${item.id} must not fabricate phone numbers`);
  }
  for (const cat of HELP_CATEGORIES) {
    assert.ok(HELP_FAQ_ITEMS.some((i) => i.category === cat.id), `Category ${cat.id} must have at least one FAQ`);
  }

  // 3. Banner & Customize modal dark-pattern-free invariants
  const bannerSrc = readSource('src/components/PrivacyPreferencesBanner.tsx');
  assert.ok(bannerSrc.includes('Customize Preferences') && bannerSrc.includes('Reject All') && bannerSrc.includes('Accept All'));
  assert.ok(bannerSrc.includes('termsGateActive'), 'Banner must not stack behind mandatory live Terms gate');
  const prefsModalSrc = readSource('src/components/PrivacyPreferencesModal.tsx');
  assert.ok(prefsModalSrc.includes('role="switch"') && prefsModalSrc.includes('aria-checked={enabled}'));
  assert.ok(prefsModalSrc.includes('Always on') || prefsModalSrc.includes("tr(lang, 'privAlwaysOn')"), 'Essential storage must be clearly labeled always on');

  // 4. GlobalNavDrawer accessibility & Help/Feedback separation
  const drawerSrc = readSource('src/components/GlobalNavDrawer.tsx');
  assert.ok(drawerSrc.includes('role="dialog"') && drawerSrc.includes('aria-modal="true"'));
  assert.ok(drawerSrc.includes("event.key === 'Escape'") && drawerSrc.includes('prev?.isConnected'));
  assert.ok(
    (drawerSrc.includes('Help Centre &amp; FAQs') || drawerSrc.includes("tr(lang, 'navHelpCentreFaqs')")) &&
      (drawerSrc.includes('Send Feedback') || drawerSrc.includes("tr(lang, 'sendFeedback')")) &&
      (drawerSrc.includes('Privacy Preferences') || drawerSrc.includes("tr(lang, 'privacyPreferences')"))
  );

  const feedbackSrc = readSource('src/components/FeedbackModal.tsx');
  assert.ok(
    feedbackSrc.includes('Not for booking disputes or safety emergencies') ||
      feedbackSrc.includes("tr(lang, 'fbWarningStrong')"),
    'FeedbackModal must distinguish itself from official complaints'
  );
  assert.ok(feedbackSrc.includes('aria-pressed={active}'), 'Feedback rating buttons must expose aria-pressed');

  const helpSrc = readSource('src/components/HelpCenterModal.tsx');
  assert.ok(helpSrc.includes('aria-expanded={isOpen}') && helpSrc.includes('aria-controls={panelId}'), 'HelpCenter accordions must expose aria-expanded and aria-controls');
  const contactSectionSrc = readSource('src/components/ContactUsSection.tsx');
  assert.ok(helpSrc.includes('<ContactUsSection'), 'HelpCenter must embed ContactUsSection');
  assert.ok(
    contactSectionSrc.includes('SUPPORT_EMAIL') && contactSectionSrc.includes('SUPPORT_LINKEDIN_URL'),
    'ContactUsSection must reuse verified supportContacts.ts links'
  );

  // 5. Isolation in DurustoContext & firestoreService
  const ctxSrc = readSource('src/context/DurustoContext.tsx');
  assert.ok(ctxSrc.includes("const DEMO_FEEDBACK_KEY = 'durusto_demo_feedback_v1'"), 'Demo product feedback must stay isolated');
  assert.ok(ctxSrc.includes('subscribeOwnProductFeedback('), 'Live product feedback must use owner-scoped subscription');
  assert.ok(ctxSrc.includes('createProductFeedbackFs('), 'Live product feedback must write via Firestore helper');
  const fsSrc = readSource('src/lib/firestoreService.ts');
  assert.ok(fsSrc.includes("collection(db, 'productFeedback')"), 'Product feedback must use separate productFeedback collection');

  // 6. All 5 main screens mount GlobalMenuTrigger & App mounts global overlays
  for (const screen of [
    'src/components/EntryScreen.tsx',
    'src/components/AuthPortal.tsx',
    'src/components/UserDashboard.tsx',
    'src/components/ProfessionalDashboard.tsx',
    'src/components/AdminDashboard.tsx',
  ]) {
    assert.ok(readSource(screen).includes('<GlobalMenuTrigger'), `${screen} must render <GlobalMenuTrigger />`);
  }
  const appSrc = readSource('src/App.tsx');
  for (const overlay of [
    '<PrivacyPreferencesBanner />',
    '<GlobalNavDrawer />',
    '<HelpCenterModal />',
    '<FeedbackModal />',
    '<PrivacyPreferencesModal />',
  ]) {
    assert.ok(appSrc.includes(overlay), `App.tsx must mount ${overlay}`);
  }

  console.log('PASS [UI-7] Batch 1 first-visit prefs, Help Centre registry, GlobalNavDrawer, separate Product Feedback & GlobalMenuTrigger across all 5 screens');
}

function testProductExperienceCorrectionContracts(): void {
  const sampleCards: RepairCardRecord[] = [
    {
      id: 'DR-2026-4812',
      requestId: 'req_sample_1',
      userId: 'demo_user_anita',
      proId: 'demo_pro_ramesh',
      proName: 'Ramesh Kulkarni',
      proVerificationSnapshot: 'Verified (Sample)',
      categoryId: 'plumbing',
      subcategory: 'Tap repair',
      problemText: 'Kitchen mixer tap dripping.',
      visitCharge: 150,
      initialEstimate: 450,
      approvedEstimate: 450,
      additionalWorkTotal: 0,
      finalReportedPrice: 600,
      customerConfirmedPaid: 600,
      hasPriceDiscrepancy: false,
      beforeEvidenceSummary: 'Recorded',
      afterEvidenceSummary: 'Recorded',
      completionStatus: 'Confirmed',
      resolutionStatus: 'RESOLVED',
      feedback: { rating: 5, comment: 'Arrived on time.' },
      timeline: [],
      isDemo: true,
      createdAt: '2026-12-10T10:15:00.000Z',
      updatedAt: '2026-12-10T11:10:00.000Z',
    },
    {
      id: 'DR-2026-4903',
      requestId: 'req_sample_2',
      userId: 'demo_user_anita',
      proId: 'demo_pro_arjun',
      proName: 'Arjun Nair',
      proVerificationSnapshot: 'Verified (Sample)',
      categoryId: 'electrical',
      subcategory: 'MCB issue',
      problemText: 'Living room MCB tripped.',
      visitCharge: 180,
      initialEstimate: 650,
      approvedEstimate: 650,
      additionalWorkTotal: 0,
      finalReportedPrice: 830,
      customerConfirmedPaid: 830,
      hasPriceDiscrepancy: false,
      beforeEvidenceSummary: 'Recorded',
      afterEvidenceSummary: 'Recorded',
      completionStatus: 'Confirmed',
      resolutionStatus: 'RESOLVED',
      feedback: { rating: 5, comment: 'Balanced load.' },
      timeline: [],
      isDemo: true,
      createdAt: '2026-11-24T09:00:00.000Z',
      updatedAt: '2026-11-24T11:45:00.000Z',
    },
    {
      id: 'DR-2026-4958',
      requestId: 'req_sample_3',
      userId: 'demo_user_anita',
      proId: 'demo_pro_meera',
      proName: 'Meera Deshmukh',
      proVerificationSnapshot: 'Verified (Sample)',
      categoryId: 'ac-cooling',
      subcategory: 'AC servicing',
      problemText: 'Bedroom split AC dripping water.',
      visitCharge: 200,
      initialEstimate: 750,
      approvedEstimate: 950,
      additionalWorkTotal: 200,
      finalReportedPrice: 1150,
      customerConfirmedPaid: 1150,
      hasPriceDiscrepancy: false,
      beforeEvidenceSummary: 'Recorded',
      afterEvidenceSummary: 'Recorded',
      completionStatus: 'Confirmed',
      resolutionStatus: 'RESOLVED',
      feedback: { rating: 4, comment: 'Thorough cleaning.' },
      timeline: [],
      isDemo: true,
      createdAt: '2026-10-18T14:00:00.000Z',
      updatedAt: '2026-10-18T16:45:00.000Z',
    },
  ];
  const sampleRequests: ServiceRequestRecord[] = [
    {
      id: 'req_demo_active_slot',
      repairId: 'DR-2026-5104',
      userId: 'demo_user_anita',
      userName: 'Anita Rao',
      assignedProId: 'demo_pro_ramesh',
      assignedProName: 'Ramesh Kulkarni',
      categoryId: 'plumbing',
      subcategory: 'Drain blockage',
      problemText: 'Utility sink drain slow.',
      status: 'MUTUAL_AGREEMENT_PENDING',
      visitCharge: 150,
      initialEstimate: 350,
      approvedEstimate: 0,
      additionalWork: [],
      agreementVersion: 1,
      userAgreedVersion: 0,
      proAgreedVersion: 1,
      agreements: [],
      slotProposalVersion: 1,
      slotProposals: [],
      invitations: [],
      messages: [],
      evidence: [],
      timeline: [],
      isDemo: true,
      createdAt: '2026-12-26T14:55:00.000Z',
      updatedAt: '2026-12-26T15:12:00.000Z',
    },
    {
      id: 'req_demo_cancelled',
      repairId: 'DR-2026-4701',
      userId: 'demo_user_anita',
      userName: 'Anita Rao',
      assignedProId: 'demo_pro_karthik',
      assignedProName: 'Karthik Reddy',
      categoryId: 'plumbing',
      subcategory: 'Kitchen fittings',
      problemText: 'Bracket quote cancelled.',
      status: 'CANCELLED',
      visitCharge: 120,
      initialEstimate: 0,
      approvedEstimate: 0,
      additionalWork: [],
      agreementVersion: 0,
      userAgreedVersion: 0,
      proAgreedVersion: 0,
      agreements: [],
      slotProposalVersion: 0,
      slotProposals: [],
      invitations: [],
      messages: [],
      evidence: [],
      timeline: [],
      isDemo: true,
      createdAt: '2026-11-05T09:00:00.000Z',
      updatedAt: '2026-11-05T10:20:00.000Z',
    },
  ];
  const sampleComplaints: ComplaintRecord[] = [
    {
      id: 'CMP-1042',
      requestId: 'req_sample_dispute',
      repairId: 'DR-2026-3990',
      raisedBy: 'demo_user_vikram',
      raisedByName: 'Vikram Shetty',
      againstProId: 'demo_pro_ramesh',
      againstProName: 'Ramesh Kulkarni',
      status: 'PRO_RESPONDED',
      reason: 'Fitting cost discrepancy',
      details: 'Extra coupling cost.',
      createdAt: '2026-12-16T14:20:00.000Z',
      updatedAt: '2026-12-17T09:10:00.000Z',
    },
  ];

  // 1. Account Overview KPIs & Authoritative Pro Earnings (zero fabricated payouts)
  const custMetrics = computeCustomerOverviewMetrics(
    sampleRequests,
    sampleCards,
    sampleComplaints,
    ['demo_pro_ramesh']
  );
  assert.ok(custMetrics.completedServices >= 3, 'Customer demo should show 3 completed sample services');
  assert.equal(custMetrics.activeBookings, 1, 'Customer demo should show 1 active request');
  assert.equal(custMetrics.cancelledBookings, 1, 'Customer demo should show 1 cancelled request');
  assert.equal(custMetrics.savedProsCount, 1);

  const proMetrics = computeProOverviewMetrics(
    'demo_pro_ramesh',
    sampleRequests,
    sampleCards,
    sampleComplaints
  );
  assert.equal(custMetrics.pendingActions, 1, 'Customer has 1 pending agreement confirmation');
  assert.equal(proMetrics.completedJobs, 1, 'Ramesh has 1 sample repair card');
  assert.equal(proMetrics.pendingResponses, 0, 'Ramesh already agreed (proAgreedVersion === agreementVersion)');
  assert.equal(proMetrics.averageRating, 5);

  const earnings = computeProEarningsSummary(
    'demo_pro_ramesh',
    sampleRequests,
    sampleCards
  );
  assert.equal(earnings.onlinePaymentsEnabled, false, 'Online payments must stay honestly disabled');
  assert.equal(earnings.bankPayoutsEnabled, false, 'Bank payouts must stay honestly disabled');
  assert.equal(earnings.customerConfirmedTotal, 600, 'Confirmed total matches sample card DR-2026-4812');
  assert.equal(earnings.completedReportedTotal, 600);
  assert.equal(earnings.pendingEstimateTotal, 350, 'Pending estimate derived from active sample booking');

  // 2. Unified History search, filter, sort & pagination
  const historyAll = buildUnifiedHistory('customer', sampleCards, sampleRequests);
  const page1 = filterAndPaginateHistory(historyAll, { sort: 'amount_high', page: 1, pageSize: 2 });
  assert.equal(page1.items.length, 2);
  assert.ok(page1.items[0].amount >= page1.items[1].amount, 'amount_high must sort descending');
  const filteredAc = filterAndPaginateHistory(historyAll, { search: 'split AC', categoryId: 'ac-cooling' });
  assert.equal(filteredAc.total, 1, 'Search + category filter must isolate AC sample card');

  // 3. Voice Assistance pure helpers (locale, granular errors, text preservation)
  assert.equal(resolveSpeechLocale('hi'), 'hi-IN');
  assert.equal(resolveSpeechLocale('en'), 'en-IN');
  assert.ok(mapVoiceErrorMessage('not-allowed').toLowerCase().includes('permission'));
  assert.ok(mapVoiceErrorMessage('no-speech').toLowerCase().includes('no speech'));
  assert.ok(mapVoiceErrorMessage('audio-capture').toLowerCase().includes('microphone'));
  assert.ok(mapVoiceErrorMessage('language-not-supported').toLowerCase().includes('language'));
  assert.equal(
    mergeTranscriptWithExistingText('Kitchen tap leaking', 'under the sink'),
    'Kitchen tap leaking under the sink',
    'Voice transcription must preserve existing typed text'
  );
  assert.equal(mergeTranscriptWithExistingText('', 'AC not cooling'), 'AC not cooling');

  // 4. Official 4-color Google G branding
  const googleIconSrc = readSource('src/components/GoogleGIcon.tsx');
  for (const hex of ['#4285F4', '#34A853', '#FBBC05', '#EA4335']) {
    assert.ok(googleIconSrc.includes(hex), `GoogleGIcon must include official brand color ${hex}`);
  }
  const authSrc = readSource('src/components/AuthPortal.tsx');
  assert.ok(authSrc.includes('<GoogleGIcon'), 'AuthPortal must render GoogleGIcon inside Continue with Google');
  assert.ok(authSrc.includes('authContinueGoogle'), 'AuthPortal must reference authContinueGoogle i18n key');

  // 5. Role-based GlobalNavDrawer & Guest Find Professionals
  const drawerSrc = readSource('src/components/GlobalNavDrawer.tsx');
  assert.ok(drawerSrc.includes('canShowAdminNav'), 'Admin navigation must be strictly gated');
  assert.ok(
    (drawerSrc.includes('Find Professionals') || drawerSrc.includes("tr(lang, 'findProsButton')")) &&
      (drawerSrc.includes('Browse Services') || drawerSrc.includes("tr(lang, 'browseServices')"))
  );
  assert.ok(
    (drawerSrc.includes('Earnings & Transactions') || drawerSrc.includes("tr(lang, 'navEarningsTransactions')")) &&
      (drawerSrc.includes('Saved Professionals') || drawerSrc.includes("tr(lang, 'navSavedPros')"))
  );

  const entrySrc = readSource('src/components/EntryScreen.tsx');
  assert.ok(entrySrc.includes('<FindProfessionalsPanel'), 'Guests must be able to browse/search professionals directly');

  // 6. Pro Earnings honesty notice
  const proSrc = readSource('src/components/ProfessionalDashboard.tsx');
  assert.ok(proSrc.includes('Online payments &amp; bank payouts are not yet enabled'), 'Pro dashboard must honestly disclose payouts are not enabled');

  // 7. Customer-facing technical jargon guard
  const customerFiles = [
    'src/components/EntryScreen.tsx',
    'src/components/AuthPortal.tsx',
    'src/components/UserDashboard.tsx',
    'src/components/ProfessionalDashboard.tsx',
    'src/components/GlobalNavDrawer.tsx',
    'src/components/PrivacyPreferencesBanner.tsx',
    'src/components/FindProfessionalsPanel.tsx',
    'src/components/ServiceHistoryPanel.tsx',
    'src/components/BookingWorkspace.tsx',
    'src/components/HelpSupportPanel.tsx',
    'src/components/PrivacyRightsPanel.tsx',
    'src/data/i18n.ts',
  ];
  for (const file of customerFiles) {
    const src = readSource(file);
    assert.equal(/DEMO_FALLBACK|GEMINI_API_KEY|Sandbox Demo|Your Sandbox Code|Local Demo Only|Live Firebase Auth|Firestore Admin IAM/.test(src), false, `Remove technical jargon from ${file}`);
  }
  const catSrc = readSource('src/data/categories.ts');
  assert.equal(/Phase [1-4] —/.test(catSrc), false, 'Remove Phase 1-4 jargon from customer-facing category headings');

  // 8. Owner-scoped savedProfessionalIds contract across rules, blueprint, types, and service layer
  assert.ok(readSource('firestore.rules').includes("'savedProfessionalIds'"));
  assert.ok(readSource('firebase-blueprint.json').includes('"savedProfessionalIds"'));
  assert.ok(readSource('src/types.ts').includes('savedProfessionalIds?: string[];'));
  assert.ok(readSource('src/lib/firestoreService.ts').includes('privFields.savedProfessionalIds'));
  assert.ok(readSource('src/context/DurustoContext.tsx').includes('toggleSavedProfessional'));

  console.log('PASS [UI-8] Role-based nav, Overview KPIs, authoritative Pro earnings, voice helpers, Google G icon, jargon-free copy & savedProfessionalIds');
}

function testMasterBrandAndLaunchReadinessContracts(): void {
  // 1. All 9 official SVG vector brand assets exist and are valid SVGs
  const requiredBrandSvgs = [
    'public/brand/durusto-primary-horizontal.svg',
    'public/brand/durusto-emblem.svg',
    'public/brand/durusto-wordmark.svg',
    'public/brand/durusto-favicon.svg',
    'public/brand/durusto-mobile-header.svg',
    'public/brand/durusto-app-icon.svg',
    'public/brand/durusto-light.svg',
    'public/brand/durusto-dark.svg',
    'public/brand/durusto-monochrome.svg',
  ];
  for (const rel of requiredBrandSvgs) {
    const svg = readSource(rel);
    assert.ok(svg.includes('<svg') && svg.includes('viewBox='), `${rel} must be a valid SVG with viewBox`);
  }

  // 2. Exact official brand identity & tagline consistency
  const TAGLINE = 'Every Problem Deserves a Helping Hand.';
  assert.ok(readSource('src/components/DurustoLogo.tsx').includes(TAGLINE), 'DurustoLogo must export exact official tagline');
  assert.ok(readSource('index.html').includes(TAGLINE), 'index.html must include exact official tagline');
  assert.ok(readSource('index.html').includes('/brand/durusto-favicon.svg'), 'index.html must reference official SVG favicon');
  assert.ok(readSource('src/data/i18n/en.ts').includes(TAGLINE), 'i18n EN brandTagline must match official tagline exactly');

  // 3. First-visit cinematic BrandIntroSplash invariants
  const splashSrc = readSource('src/components/BrandIntroSplash.tsx');
  assert.ok(splashSrc.includes('useReducedMotion'), 'BrandIntroSplash must respect prefers-reduced-motion');
  assert.ok(splashSrc.includes('sessionStorage'), 'BrandIntroSplash must play once per session');
  assert.ok(splashSrc.includes('Skip'), 'BrandIntroSplash must offer immediate Skip control');
  assert.ok(splashSrc.includes('DURUSTO_TAGLINE'), 'BrandIntroSplash must display official tagline directly below brand name');

  // 4. DurustoLogo mounted globally across every screen & overlay header
  for (const file of [
    'src/App.tsx',
    'src/components/EntryScreen.tsx',
    'src/components/AuthPortal.tsx',
    'src/components/UserDashboard.tsx',
    'src/components/ProfessionalDashboard.tsx',
    'src/components/AdminDashboard.tsx',
    'src/components/GlobalNavDrawer.tsx',
  ]) {
    assert.ok(readSource(file).includes('<DurustoLogo'), `${file} must render <DurustoLogo />`);
  }

  // 5. Clean legal document viewer (no internal checklists or Draft alarm banners)
  const policyModalSrc = readSource('src/components/PolicyModal.tsx');
  assert.ok(policyModalSrc.includes('In this document'), 'PolicyModal must render a Table of Contents for longer documents');
  assert.equal(policyModalSrc.includes('Items Pending Legal Counsel Review'), false, 'PolicyModal must not expose internal review checklists');
  assert.equal(policyModalSrc.includes('DRAFT —'), false, 'PolicyModal must not render alarm DRAFT banners');
  assert.ok(policyModalSrc.includes('Pre-launch edition'), 'PolicyModal must honestly identify pre-launch edition without claiming legal approval');

  // 6. Demo mode deterministic local suggestion (no frightening 401 message)
  const udSrc = readSource('src/components/UserDashboard.tsx');
  assert.ok(udSrc.includes('if (isSandboxMode)') && udSrc.includes('fallbackClassifyProblem'), 'Demo mode must classify locally without triggering 401');
  assert.ok(udSrc.includes("'Demo suggestion'"), 'Demo mode must clearly label local suggestions as Demo suggestion');
  assert.equal(udSrc.includes('Automated assistance requires a signed-in account'), false, 'Remove frightening 401 signed-in message');

  // 7. Expanded jargon check across Admin, Drawer, Help Centre, and Auth
  assert.equal(readSource('src/components/GlobalNavDrawer.tsx').includes('Policies (Draft)'), false);
  assert.equal(readSource('src/data/helpCenterContent.ts').includes('Demo Sandbox'), false);
  assert.equal(readSource('src/components/AdminDashboard.tsx').includes('· Sandbox'), false);
  assert.equal(readSource('src/components/AuthPortal.tsx').includes('P{c.phase}'), false);

  // 8. Browser locale suggestion helper
  assert.ok(readSource('src/data/i18n.ts').includes('export function detectSuggestedLanguage('));
  assert.ok(readSource('src/context/DurustoContext.tsx').includes('detectSuggestedLanguage()'));

  console.log('PASS [UI-9] Master Brand Identity (9 SVGs, exact tagline, BrandIntroSplash), clean PolicyModal, Demo AI fix, global logo & expanded jargon guard');
}

function testP0SplashAndContactSupportContracts(): void {
  // 1. P0 BrandIntroSplash invariants: prevent stuck invisible overlay and unresponsive Skip
  const splashSrc = readSource('src/components/BrandIntroSplash.tsx');
  assert.ok(
    splashSrc.includes("pointerEvents: exiting ? 'none' : 'auto'"),
    'BrandIntroSplash must immediately disable pointer events when exiting begins'
  );
  assert.ok(
    splashSrc.includes('[minHoldDone, prefersReducedMotion, ready, unlockRoot]'),
    'Auto-exit useEffect must NOT depend on exiting state (prevents clearing exitTimerRef)'
  );
  assert.ok(
    splashSrc.includes('completedRef.current = true') &&
      splashSrc.includes('onCompleteRef.current()'),
    'finishImmediately must idempotently mark completed and invoke onComplete synchronously'
  );
  assert.ok(
    splashSrc.includes("data-testid=\"brand-intro-skip\"") &&
      splashSrc.includes('onClick={finishImmediately}') &&
      splashSrc.includes('onPointerUp={finishImmediately}'),
    'Skip button must trigger finishImmediately on both click and pointerUp with stable testid'
  );
  assert.ok(
    splashSrc.includes("event.key === 'Escape'"),
    'BrandIntroSplash must support Escape key fast dismissal'
  );
  assert.ok(
    splashSrc.includes('6500'),
    'BrandIntroSplash must include a hard safety watchdog timeout'
  );
  assert.ok(
    splashSrc.includes('min-h-[44px]'),
    'Skip button must meet 44px touch target floor'
  );

  // 2. Verified official support contact constants
  assert.equal(SUPPORT_EMAIL, 'durusto00@gmail.com');
  assert.equal(
    SUPPORT_LINKEDIN_URL,
    'https://www.linkedin.com/in/prakashpathak1306?utm_source=share_via&utm_content=profile&utm_medium=member_android'
  );

  // 3. Honest support expectation wording (no unapproved 24-hour resolution guarantee)
  assert.ok(
    SUPPORT_EXPECTATION_NOTE.includes('keep you informed about the next steps'),
    'SUPPORT_EXPECTATION_NOTE must use honest non-guaranteed wording'
  );
  assert.equal(
    /24[- ]?hour/i.test(`${SUPPORT_EXPECTATION_NOTE} ${SUPPORT_STAGE_NOTE}`),
    false,
    'Support expectation wording must not publish an unapproved 24-hour resolution guarantee'
  );
  for (const stage of ['initial acknowledgement', 'human review', 'investigation', 'final resolution']) {
    assert.ok(
      SUPPORT_STAGE_NOTE.toLowerCase().includes(stage),
      `SUPPORT_STAGE_NOTE must distinguish stage: ${stage}`
    );
  }

  // 4. Email draft generator across all 3 categories with safe URL encoding & zero invented sender
  for (const category of ['GENERAL', 'FEEDBACK', 'COMPLAINT'] as const) {
    const draft = buildSupportEmailDraft({
      category,
      accountType: 'Customer',
      bookingId: 'DUR-TEST-101',
      complaintId: category === 'COMPLAINT' ? 'CMP-99' : undefined,
    });
    assert.ok(draft.mailtoUrl.startsWith(`mailto:${SUPPORT_EMAIL}?subject=`));
    assert.ok(draft.mailtoUrl.includes('&body='));
    assert.ok(draft.mailtoUrl.includes(encodeURIComponent(draft.subject)));
    assert.ok(draft.mailtoUrl.includes(encodeURIComponent(draft.body)));
    assert.ok(draft.body.includes('[Your Name]'), 'Draft must not invent a fake sender identity');
    assert.ok(draft.body.includes('DUR-TEST-101'));
  }

  // 5. LinkedIn copy-ready message present and free of fake prefill URL hacks
  assert.ok(LINKEDIN_READY_MESSAGE.includes('Hello DURUSTO Team,'));
  assert.ok(LINKEDIN_READY_MESSAGE.includes('[Write your message here.]'));

  // 6. ContactUsModal & ContactUsSection wired across every required surface
  assert.ok(readSource('src/App.tsx').includes('<ContactUsModal />'));
  assert.ok(readSource('src/components/GlobalNavDrawer.tsx').includes('openContactUs'));
  assert.ok(readSource('src/components/EntryScreen.tsx').includes('openContactUs'));
  assert.ok(readSource('src/components/HelpCenterModal.tsx').includes('<ContactUsSection'));
  assert.ok(readSource('src/components/HelpSupportPanel.tsx').includes('<ContactUsSection'));
  assert.ok(readSource('src/components/FeedbackModal.tsx').includes('openContactUs'));

  console.log('PASS [UI-10] P0 BrandIntroSplash recovery invariants & complete Contact Us / honest support system');
}

function testCi117SplashAndGlobalOverlayContracts(): void {
  // 1. CI Run #117 Firestore test suite fixes & workflow description sync
  const rulesTestSrc = readSource('firestore.rules.test.ts');
  const firestoreImportMatch = rulesTestSrc.match(/import\s+\{([\s\S]*?)\}\s+from\s+'firebase\/firestore';/);
  assert.ok(firestoreImportMatch, 'firestore.rules.test.ts must import from firebase/firestore');
  assert.ok(
    /\bdeleteDoc\b/.test(firestoreImportMatch[1]),
    'firestore.rules.test.ts must import deleteDoc from firebase/firestore (CI Run #117 fix)'
  );
  assert.ok(
    rulesTestSrc.includes("const unverifiedUser = testEnv.authenticatedContext('user_unverified'"),
    'firestore.rules.test.ts must declare unverifiedUser context used in tests [24] and [25]'
  );
  const ciSrc = readSource('.github/workflows/firestore-rules-ci.yml');
  assert.ok(ciSrc.includes('PASS [1]-[29]'), 'CI workflow step description must match tests [1]-[29]');
  assert.equal(ciSrc.includes('PASS [1]-[23]'), false, 'CI workflow must not retain stale [1]-[23] description');

  // 2. Single-mount BrandIntroSplash lifecycle (prevents double appearance on authReady flip)
  const appSrc = readSource('src/App.tsx');
  assert.equal(
    (appSrc.match(/<BrandIntroSplash\b/g) || []).length,
    1,
    'App.tsx must mount <BrandIntroSplash /> in exactly ONE stable tree position'
  );
  assert.ok(
    appSrc.includes("bg-[#051617]"),
    'App.tsx must render an opaque matching backdrop while authReady is pending under the splash'
  );
  const splashSrc = readSource('src/components/BrandIntroSplash.tsx');
  assert.ok(splashSrc.includes('createPortal('), 'BrandIntroSplash must portal into document.body');
  assert.ok(splashSrc.includes('BRAND_INTRO_MIN_VISIBLE_MS = 2100'), 'Splash minimum visible duration must be >= 2000ms');
  assert.ok(splashSrc.includes('brandIntroCompletedInMemory'), 'Splash must retain in-memory single-run guard');
  assert.ok(splashSrc.includes("rootEl.setAttribute('inert', '')"), 'Splash must isolate background #root while active');
  assert.ok(splashSrc.includes('unlockRoot()'), 'Splash must unlock #root immediately on exit, Skip, and unmount');

  // 3. Global overlay architecture: portal, shared stack, inert, scrollY restoration, safe-area & 100dvh
  const indexHtml = readSource('index.html');
  assert.ok(indexHtml.includes('viewport-fit=cover'), 'index.html viewport must include viewport-fit=cover');

  const dialogSrc = readSource('src/components/ui/Dialog.tsx');
  assert.ok(dialogSrc.includes('createPortal('), 'Dialog must portal into document.body');
  assert.ok(dialogSrc.includes("rootEl.setAttribute('inert', '')"), 'Overlay lock must set inert on #root');
  assert.ok(dialogSrc.includes('window.scrollTo'), 'Overlay unlock must restore exact saved scrollY');
  assert.ok(dialogSrc.includes('visualViewport'), 'Overlay lock must adapt to mobile visualViewport resize');
  assert.ok(dialogSrc.includes('durusto-overlay-scroll'), 'Dialog body must use overscroll-contained scrolling');
  assert.ok(dialogSrc.includes("'fullscreen-mobile'"), 'Dialog must support fullscreen-mobile presentation variant');
  assert.ok(dialogSrc.includes('getOverlayZIndex'), 'Dialog must compute dynamic stacked z-index');

  const drawerSrc = readSource('src/components/GlobalNavDrawer.tsx');
  assert.ok(drawerSrc.includes('createPortal('), 'GlobalNavDrawer must portal into document.body');
  assert.ok(drawerSrc.includes('acquireOverlayLock(') && drawerSrc.includes('releaseOverlayLock('), 'GlobalNavDrawer must share global overlay stack lock');
  assert.equal(drawerSrc.includes('savedOverflowRef'), false, 'GlobalNavDrawer must not manage an isolated body.style.overflow lock');
  assert.ok(drawerSrc.includes('100dvh'), 'GlobalNavDrawer must use dynamic viewport height');

  // 4. Key mobile overlays opt into fullscreen-mobile presentation & bottom banner clears mobile nav
  for (const modalFile of [
    'src/components/ContactUsModal.tsx',
    'src/components/HelpCenterModal.tsx',
    'src/components/PolicyModal.tsx',
    'src/components/FeedbackModal.tsx',
    'src/components/PrivacyPreferencesModal.tsx',
    'src/components/TermsAcceptanceDialog.tsx',
    'src/components/FindProfessionalsPanel.tsx',
    'src/components/UserDashboard.tsx',
  ]) {
    assert.ok(
      readSource(modalFile).includes('variant="fullscreen-mobile"'),
      `${modalFile} must use fullscreen-mobile variant for clean mobile presentation`
    );
  }
  const bannerSrc = readSource('src/components/PrivacyPreferencesBanner.tsx');
  assert.ok(
    bannerSrc.includes('hasMobileBottomNav'),
    'PrivacyPreferencesBanner must clear the mobile bottom navigation bar on dashboard routes'
  );

  // 5. Out-of-order stack isolation functional test via exported controller
  const stack = createDialogStackController();
  let ov = '';
  const a = Symbol('drawer');
  const b = Symbol('modal');
  const c = Symbol('nested-policy');
  stack.open(a, () => ov, (v) => { ov = v; });
  stack.open(b, () => ov, (v) => { ov = v; });
  stack.open(c, () => ov, (v) => { ov = v; });
  assert.equal(ov, 'hidden');
  assert.equal(stack.indexOf(a), 0);
  assert.equal(stack.indexOf(b), 1);
  assert.equal(stack.indexOf(c), 2);
  assert.equal(stack.isTop(c), true);
  // Closing middle overlay must keep scroll locked and top unchanged
  stack.close(b, (v) => { ov = v; });
  assert.equal(ov, 'hidden');
  assert.equal(stack.isTop(c), true);
  assert.equal(stack.size(), 2);
  stack.close(c, (v) => { ov = v; });
  assert.equal(ov, 'hidden');
  assert.equal(stack.isTop(a), true);
  stack.close(a, (v) => { ov = v; });
  assert.equal(ov, '');
  assert.equal(stack.size(), 0);

  console.log('PASS [UI-11] CI Run #117 fixes, single-mount 2.1s BrandIntroSplash & unified global overlay portal/inert/scroll architecture');
}

testRoutingAndAuthRedirects();
testNestedDialogStackAndFocusTrap();
testToastDedupeAndAccessibilityContracts();
testButtonErrorBoundaryAndPolishContracts();
testMission032PolishContracts();
testMission0331PrivacyFoundationContracts();
testBatch1PrivacyPrefsAndGlobalHelpContracts();
testProductExperienceCorrectionContracts();
testMasterBrandAndLaunchReadinessContracts();
testP0SplashAndContactSupportContracts();
testCi117SplashAndGlobalOverlayContracts();
console.log('ALL M3.1, M3.2, M3.3.1, M3.3.2, PRODUCT EXPERIENCE, MASTER BRAND, P0 SUPPORT & MASTER RECOVERY CHECKS PASSED.');
