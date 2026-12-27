import { useCallback, useEffect, useState } from 'react';
import type { AccountRole } from '../types';

export type AuthMode = 'register' | 'login';

export type ParsedRoute =
  | { kind: 'entry' }
  | { kind: 'auth'; role: AccountRole; mode: AuthMode }
  | { kind: 'portal'; role: AccountRole; tab: string | null };

const ROLE_TO_AUTH_SLUG: Record<AccountRole, string> = {
  USER: 'user',
  SERVICE_PROFESSIONAL: 'pro',
  ADMIN: 'admin',
};

const AUTH_SLUG_TO_ROLE: Record<string, AccountRole> = {
  user: 'USER',
  pro: 'SERVICE_PROFESSIONAL',
  admin: 'ADMIN',
};

const ROLE_TO_PORTAL_PATH: Record<AccountRole, string> = {
  USER: '/user',
  SERVICE_PROFESSIONAL: '/pro',
  ADMIN: '/admin',
};

function normalizePath(pathname: string): string {
  const cleaned = pathname.replace(/\/+$/, '');
  return cleaned || '/';
}

export function parseAppRoute(pathname: string, search = ''): ParsedRoute {
  const normalized = normalizePath(pathname).toLowerCase();
  const params = new URLSearchParams(search);
  const rawTab = params.get('tab');
  const tab = rawTab && /^[a-z0-9_-]{1,32}$/i.test(rawTab) ? rawTab.toLowerCase() : null;

  if (normalized === '/' || normalized === '/index.html') {
    return { kind: 'entry' };
  }

  if (normalized === '/user') {
    return { kind: 'portal', role: 'USER', tab };
  }
  if (normalized === '/pro') {
    return { kind: 'portal', role: 'SERVICE_PROFESSIONAL', tab };
  }
  if (normalized === '/admin') {
    return { kind: 'portal', role: 'ADMIN', tab };
  }

  const authMatch = normalized.match(/^\/auth\/(user|pro|admin)\/(login|register)$/);
  if (authMatch) {
    const role = AUTH_SLUG_TO_ROLE[authMatch[1]];
    // Admin registration is never exposed via URL.
    const mode: AuthMode = role === 'ADMIN' ? 'login' : (authMatch[2] as AuthMode);
    return { kind: 'auth', role, mode };
  }

  return { kind: 'entry' };
}

export interface RouteResolution {
  targetPath: string | null;
  authSelection: { role: AccountRole; mode: AuthMode } | null;
}

/**
 * Pure, deterministic route guard and canonicalizer.
 * Never grants portal access when unauthenticated or for a different role.
 */
export function resolveRouteRedirect(input: {
  pathname: string;
  search?: string;
  activeRole: AccountRole | null;
}): RouteResolution {
  const { pathname, search = '', activeRole } = input;
  const current = `${pathname}${search}`;
  const normalizedPath = normalizePath(pathname).toLowerCase();
  const parsed = parseAppRoute(pathname, search);

  if (activeRole) {
    if (parsed.kind !== 'portal' || parsed.role !== activeRole) {
      return {
        targetPath: buildPortalPath(activeRole),
        authSelection: null,
      };
    }
    return {
      targetPath: normalizedPath !== ROLE_TO_PORTAL_PATH[activeRole] ? buildPortalPath(activeRole, parsed.tab) : null,
      authSelection: null,
    };
  }

  // Unauthenticated visitor
  if (parsed.kind === 'portal') {
    return { targetPath: '/', authSelection: null };
  }

  if (parsed.kind === 'auth') {
    const canonical = buildAuthPath(parsed.role, parsed.mode);
    return {
      targetPath: current !== canonical ? canonical : null,
      authSelection: { role: parsed.role, mode: parsed.mode },
    };
  }

  // Entry or unknown route -> normalize unknown URLs back to '/'
  const needsRootReset = pathname !== '/' || Boolean(search);
  return {
    targetPath: needsRootReset ? '/' : null,
    authSelection: null,
  };
}

export function buildAuthPath(role: AccountRole, mode: AuthMode): string {
  const safeMode: AuthMode = role === 'ADMIN' ? 'login' : mode;
  return `/auth/${ROLE_TO_AUTH_SLUG[role]}/${safeMode}`;
}

export function buildPortalPath(role: AccountRole, tab?: string | null): string {
  const base = ROLE_TO_PORTAL_PATH[role];
  if (tab && /^[a-z0-9_-]{1,32}$/i.test(tab)) {
    return `${base}?tab=${encodeURIComponent(tab.toLowerCase())}`;
  }
  return base;
}

export function navigateTo(path: string, options?: { replace?: boolean }): void {
  if (typeof window === 'undefined') return;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === path) return;
  if (options?.replace) {
    window.history.replaceState(null, '', path);
  } else {
    window.history.pushState(null, '', path);
  }
}

/**
 * Syncs a dashboard's active tab with the `?tab=` query parameter using an
 * explicit allowlist so invalid or manually altered URLs always fall back safely.
 * Preserves browser Back/Forward navigation and page refreshes.
 */
export function useRouteTab<T extends string>(
  role: AccountRole,
  allowedTabs: readonly T[],
  defaultTab: T
): [T, (next: T) => void] {
  const resolveTab = useCallback((): T => {
    if (typeof window === 'undefined') return defaultTab;
    const parsed = parseAppRoute(window.location.pathname, window.location.search);
    if (parsed.kind === 'portal' && parsed.role === role && parsed.tab) {
      const match = allowedTabs.find((candidate) => candidate === parsed.tab);
      if (match) return match;
    }
    return defaultTab;
  }, [allowedTabs, defaultTab, role]);

  const [tab, setTabState] = useState<T>(resolveTab);

  // Clean invalid or redundant ?tab= parameters in place without adding history entries.
  const normalizeCurrentTabUrl = useCallback(() => {
    if (typeof window === 'undefined') return;
    const parsed = parseAppRoute(window.location.pathname, window.location.search);
    if (parsed.kind !== 'portal' || parsed.role !== role) return;
    const rawParams = new URLSearchParams(window.location.search);
    if (!rawParams.has('tab')) return;
    const validMatch = parsed.tab ? allowedTabs.find((candidate) => candidate === parsed.tab) : undefined;
    if (!validMatch || validMatch === defaultTab) {
      navigateTo(buildPortalPath(role, null), { replace: true });
    }
  }, [allowedTabs, defaultTab, role]);

  useEffect(() => {
    normalizeCurrentTabUrl();
  }, [normalizeCurrentTabUrl]);

  useEffect(() => {
    const handlePopState = () => {
      setTabState(resolveTab());
      normalizeCurrentTabUrl();
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [normalizeCurrentTabUrl, resolveTab]);

  const setTab = useCallback(
    (next: T) => {
      const safeNext = allowedTabs.includes(next) ? next : defaultTab;
      setTabState(safeNext);
      const portalPath = buildPortalPath(role, safeNext === defaultTab ? null : safeNext);
      navigateTo(portalPath);
    },
    [allowedTabs, defaultTab, role]
  );

  return [tab, setTab];
}
