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
  assert.ok(dialogSrc.includes('globalDialogStack.isTop(dialogId)'), 'Dialog must gate Escape/Tab on top-of-stack');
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
  assert.ok(compactCls.includes('whitespace-nowrap'), 'inline button stays single-line');
  assert.ok(compactCls.includes('shrink-0'), 'inline button avoids flex crushing');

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

  // L2: EntryScreen language picker keyboard & outside-click handling
  const entrySrc = readSource('src/components/EntryScreen.tsx');
  assert.ok(entrySrc.includes("document.addEventListener('mousedown', handleOutsideClick)"), 'Language menu must close on outside click');
  assert.ok(entrySrc.includes("event.key === 'ArrowDown'"), 'Language menu must handle ArrowDown navigation');
  assert.ok(entrySrc.includes("event.key === 'ArrowUp'"), 'Language menu must handle ArrowUp navigation');
  assert.ok(entrySrc.includes('langTriggerRef.current?.focus()'), 'Language menu must restore focus to trigger');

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
  assert.ok(entrySrc.includes('<StatusBadge'), 'EntryScreen must use StatusBadge primitive');
  assert.equal(entrySrc.includes('Demo fallback'), false, 'EntryScreen must not contain Demo fallback literal');
  assert.equal(entrySrc.includes('Local preview'), false, 'EntryScreen must not contain Local preview literal');
  assert.ok(entrySrc.includes('tabular-nums'), 'EntryScreen step indices must use tabular-nums');

  // AuthPortal: unmistakable live vs sandbox separation, field-level validation & >=40px aria-pressed toggles
  const authSrc = readSource('src/components/AuthPortal.tsx');
  assert.ok(authSrc.includes('Live Firebase Auth'), 'AuthPortal must explicitly label Live Firebase Auth');
  assert.ok(authSrc.includes('Sandbox / Local Demo Only'), 'AuthPortal must explicitly label Sandbox / Local Demo Only');
  assert.ok(authSrc.includes('noValidate'), 'AuthPortal form must disable native bubbles for accessible inline errors');
  assert.ok(authSrc.includes('fieldErrors'), 'AuthPortal must provide field-level validation state');
  assert.ok(authSrc.includes('<FormField'), 'AuthPortal must use accessible FormField wrapper');
  assert.ok(authSrc.includes('aria-pressed={active}'), 'AuthPortal subcategory & working day toggles must set aria-pressed');
  assert.ok(authSrc.includes('aria-pressed={mode === '), 'AuthPortal mode toggles must set aria-pressed');
  assert.ok(authSrc.includes('min-h-[40px]'), 'AuthPortal interactive toggles must meet 40px touch floor');
  assert.ok(authSrc.includes('Hide password') && authSrc.includes('Show password'), 'AuthPortal must expose accessible password toggle labels');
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
  assert.ok(udSrc.includes('handlePickCategoryDirect(cat.id, sub)'), 'UserDashboard Categories tab must keep quick-pick behavior');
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
  assert.ok(entrySrc.includes('inline-flex min-h-[40px] items-center hover:text-[var(--ink)]'), 'EntryScreen Admin header button must meet 40px touch floor');
  assert.equal(udSrc.includes('min-h-[38px]'), false, 'UserDashboard sidebar footer buttons must meet 40px touch floor');

  // Anti-regression: zero static pill badge borders introduced on StatusBadge usage
  assert.equal(udSrc.includes('rounded-full border px-2 py-0.5'), false, 'Avoid static pill badge chrome in UserDashboard');

  console.log('PASS [UI-5] M3.2 onboarding, AuthPortal live/sandbox separation, field errors, Discovery EmptyState/SkeletonCard, cascade/QA fixes & >=40px touch floors');
}

testRoutingAndAuthRedirects();
testNestedDialogStackAndFocusTrap();
testToastDedupeAndAccessibilityContracts();
testButtonErrorBoundaryAndPolishContracts();
testMission032PolishContracts();
console.log('ALL M3.1 & M3.2 UI FOUNDATION REGRESSION CHECKS PASSED.');
