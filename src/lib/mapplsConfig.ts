/**
 * Centralized Mappls (MapmyIndia) client-side configuration.
 *
 * SECURITY NOTE:
 * `VITE_MAPPLS_STATIC_KEY` is intentionally browser-visible (Vite exposes VITE_* to clients).
 * It MUST ONLY be used for the official Mappls Web Map JS SDK static key, restricted by domain
 * in the Mappls Console. NEVER store client_secret or confidential REST keys in VITE_* variables.
 */

export interface MapplsClientConfig {
  staticKey: string;
  sdkVersion: string;
  isConfigured: boolean;
  sdkUrl: string | null;
}

const DEFAULT_SDK_VERSION = '3.0';

export function getMapplsClientConfig(): MapplsClientConfig {
  const rawKey = (import.meta.env.VITE_MAPPLS_STATIC_KEY as string | undefined)?.trim() || '';
  const isPlaceholder = !rawKey || rawKey === 'YOUR_MAPPLS_STATIC_KEY' || rawKey.startsWith('MY_');
  const staticKey = isPlaceholder ? '' : rawKey;
  const sdkVersion = ((import.meta.env.VITE_MAPPLS_SDK_VERSION as string | undefined)?.trim()) || DEFAULT_SDK_VERSION;

  return {
    staticKey,
    sdkVersion,
    isConfigured: Boolean(staticKey),
    sdkUrl: staticKey
      ? `https://sdk.mappls.com/map/sdk/web?v=${encodeURIComponent(sdkVersion)}&access_token=${encodeURIComponent(staticKey)}`
      : null,
  };
}

let sdkLoadPromise: Promise<boolean> | null = null;

/**
 * Lazily injects the official Mappls Web Map JS SDK v3.0 once.
 * Returns `true` when `window.mappls.Map` is ready, or `false` on missing key / load failure / timeout.
 */
export function loadMapplsWebSdk(timeoutMs = 10_000): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);

  const win = window as unknown as { mappls?: { Map?: unknown } };
  if (win.mappls && typeof win.mappls.Map === 'function') {
    return Promise.resolve(true);
  }

  const cfg = getMapplsClientConfig();
  if (!cfg.isConfigured || !cfg.sdkUrl) {
    return Promise.resolve(false);
  }

  if (sdkLoadPromise) return sdkLoadPromise;

  sdkLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-mappls-sdk="true"]');
    const script = existing ?? document.createElement('script');
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (!ok) sdkLoadPromise = null;
      resolve(ok);
    };

    const timer = window.setTimeout(() => finish(false), timeoutMs);

    script.addEventListener('load', () => {
      const ready = Boolean((window as unknown as { mappls?: { Map?: unknown } }).mappls?.Map);
      finish(ready);
    });
    script.addEventListener('error', () => finish(false));

    if (!existing) {
      script.src = cfg.sdkUrl!;
      script.async = true;
      script.defer = true;
      script.dataset.mapplsSdk = 'true';
      document.head.appendChild(script);
    }
  });

  return sdkLoadPromise;
}
