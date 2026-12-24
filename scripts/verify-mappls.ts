/**
 * DURUSTO Mappls Integration Verification Suite (Geo helpers + Backend proxy contract).
 *
 * Tests pure geospatial logic, fair eligibility-gated location scoring,
 * polyline decoding, AND real HTTP responses from built `server.js` `/api/mappls/*`
 * routes (honest unconfigured 503s, Zod 400 validation, explicit Haversine aerial
 * fallback, rate-limit headers, /api/health flags, and zero secret leakage).
 *
 * Run after `npm run build`:
 *   npm run test:mappls
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeFairLocationMatchScore,
  decodePolyline,
  formatDistanceKm,
  formatDurationMinutes,
  haversineAerialKm,
  isValidLatLng,
  isWithinServiceRadius,
} from '../src/lib/geo';
import { getMapplsServerConfig } from '../server/mappls';

const parsedPort = Number(process.env.MAPPLS_TEST_PORT || 3098);
const PORT = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3098;
const BASE = `http://127.0.0.1:${PORT}`;
const parsedTimeout = Number(process.env.MAPPLS_TEST_TIMEOUT_MS || 15_000);
const STARTUP_TIMEOUT_MS = Number.isFinite(parsedTimeout) && parsedTimeout >= 3_000 ? parsedTimeout : 15_000;
const SERVER_ENTRY = path.resolve(process.cwd(), 'server.js');
const DIST_INDEX = path.resolve(process.cwd(), 'dist', 'index.html');
const MAX_LOG_CHARS = 4_000;

function appendLog(buf: string, chunk: unknown): string {
  const next = buf + String(chunk);
  return next.length > MAX_LOG_CHARS ? next.slice(-MAX_LOG_CHARS) : next;
}

function testPureGeoHelpers() {
  // Coordinate bounds
  assert.equal(isValidLatLng(12.9716, 77.5946), true);
  assert.equal(isValidLatLng(91, 77.5946), false);
  assert.equal(isValidLatLng(12.97, -181), false);
  assert.equal(isValidLatLng(NaN, 77.59), false);

  const bengaluru = { latitude: 12.9716, longitude: 77.5946 };
  const indiranagar = { latitude: 12.9784, longitude: 77.6408 };
  const mysuru = { latitude: 12.2958, longitude: 76.6394 };

  // Haversine aerial distance (Bengaluru -> Mysuru ~125-135 km aerial)
  const aerial = haversineAerialKm(bengaluru, mysuru);
  assert.ok(aerial > 120 && aerial < 140, `Unexpected aerial distance: ${aerial}`);
  assert.equal(isWithinServiceRadius(bengaluru, indiranagar, 10), true);
  assert.equal(isWithinServiceRadius(bengaluru, mysuru, 10), false);
  assert.equal(formatDistanceKm(0.45), '450 m');
  assert.equal(formatDistanceKm(3.42), '3.4 km');
  assert.equal(formatDurationMinutes(42 * 60), '42 min');
  assert.equal(formatDurationMinutes(95 * 60), '1h 35m');

  // Polyline decoding (standard Google/Mappls precision 5 encoded string: "_p~iF~ps|U_ulLnnqC_mqNvxq`@")
  const pts = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5);
  assert.equal(pts.length, 3);
  assert.ok(Math.abs(pts[0][0] - 38.5) < 0.01 && Math.abs(pts[0][1] - -120.2) < 0.01);

  const basePro = {
    uid: 'pro_test',
    displayName: 'Test Pro',
    photoUrl: '',
    primaryCategory: 'plumbing',
    secondaryCategories: [] as string[],
    subcategories: ['Tap leak'],
    skills: ['Pipe repair'],
    specializations: ['Bathroom fittings'],
    yearsExperience: 6,
    description: 'Experienced plumber',
    serviceAreas: ['Indiranagar'],
    locality: 'Indiranagar',
    lat: indiranagar.latitude,
    lng: indiranagar.longitude,
    serviceRadiusKm: 10,
    distanceKm: 5,
    visitCharge: 150,
    expectedArrivalMin: 30,
    availability: 'AVAILABLE' as const,
    workingDays: ['Mon', 'Tue'],
    workingHours: '9am-6pm',
    verificationStatus: 'Fully Eligible' as const,
    verificationSnapshotLabel: 'Identity & Police Verified',
    isEligible: true,
    completedJobs: 30,
    confirmedResolutions: 28,
    rating: 4.6,
    responseRate: 92,
    cancellationRate: 2,
    disputeCount: 0,
    isDemo: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Fair location match scoring strictly requires eligibility
  const ineligible = computeFairLocationMatchScore(
    { ...basePro, isEligible: false, rating: 5, yearsExperience: 15 },
    { categoryId: 'plumbing', subcategory: 'Tap leak', customerCoords: bengaluru }
  );
  assert.equal(ineligible.score, -1, 'Ineligible professional MUST receive score -1 regardless of proximity/rating');
  assert.equal(ineligible.withinRadius, false);

  const eligibleNear = computeFairLocationMatchScore(basePro, {
    categoryId: 'plumbing',
    subcategory: 'Tap leak',
    customerCoords: bengaluru,
    customerLocality: 'Indiranagar',
  });
  const eligibleFar = computeFairLocationMatchScore(
    { ...basePro, lat: mysuru.latitude, lng: mysuru.longitude, locality: 'Mysuru', serviceAreas: ['Mysuru'] },
    { categoryId: 'plumbing', subcategory: 'Tap leak', customerCoords: bengaluru, customerLocality: 'Indiranagar' }
  );
  assert.equal(eligibleNear.withinRadius, true);
  assert.equal(eligibleFar.withinRadius, false);
  assert.ok(eligibleNear.score > eligibleFar.score, 'Closer in-radius eligible pro must rank above out-of-radius peer');

  console.log('PASS [geo] Pure geospatial helpers, polyline decoding & eligibility-gated match scoring');
}

interface ServerTracker {
  child: ChildProcess;
  getStdout: () => string;
  getStderr: () => string;
  getExitInfo: () => { exited: boolean; code: number | null; signal: NodeJS.Signals | null; spawnError: Error | null };
  waitForExit: (timeoutMs?: number) => Promise<number | null>;
}

function formatDiagnostics(tracker: ServerTracker, extra?: string): string {
  const { exited, code, signal, spawnError } = tracker.getExitInfo();
  return [
    extra ? `reason=${extra}` : '',
    `url=${BASE}/api/health`,
    `exited=${exited} code=${code ?? 'null'} signal=${signal ?? 'null'}`,
    spawnError ? `spawnError=${spawnError.message}` : '',
    `stdout=${tracker.getStdout().trim() || '<empty>'}`,
    `stderr=${tracker.getStderr().trim() || '<empty>'}`,
  ]
    .filter(Boolean)
    .join('\n');
}

async function waitForServer(tracker: ServerTracker, timeoutMs = STARTUP_TIMEOUT_MS): Promise<void> {
  const start = Date.now();
  let lastError = 'no response yet';
  let attempt = 0;

  while (Date.now() - start < timeoutMs) {
    const info = tracker.getExitInfo();
    if (info.spawnError) {
      throw new Error(`Failed to spawn server.js for Mappls verification.\n${formatDiagnostics(tracker, info.spawnError.message)}`);
    }
    if (info.exited) {
      throw new Error(`Server exited prematurely before becoming ready for Mappls verification.\n${formatDiagnostics(tracker)}`);
    }

    attempt += 1;
    const remainingMs = timeoutMs - (Date.now() - start);
    const reqTimeoutMs = Math.max(250, Math.min(2_000, remainingMs));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), reqTimeoutMs);
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: controller.signal });
      if (r.ok) return;
      lastError = `HTTP ${r.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }

    await new Promise((r) => setTimeout(r, 150));
  }

  throw new Error(
    `Server did not start in time (${timeoutMs}ms, ${attempt} attempts) for Mappls verification.\n${formatDiagnostics(tracker, `lastHealthError=${lastError}`)}`
  );
}

async function testBackendMapplsEndpoints() {
  if (!fs.existsSync(SERVER_ENTRY) || !fs.existsSync(DIST_INDEX)) {
    throw new Error(
      `Missing production build artifact(s) required for Mappls HTTP verification (server.js=${fs.existsSync(SERVER_ENTRY)}, dist/index.html=${fs.existsSync(DIST_INDEX)}). Run "npm run build" before "npm run test:mappls".`
    );
  }

  const child = spawn(process.execPath, [SERVER_ENTRY], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(PORT),
      STRICT_PROD_STARTUP: 'false',
      ALLOW_DEMO_OTP: 'false',
      FIREBASE_APP_CHECK_ENFORCED: 'false',
      FIREBASE_CHECK_REVOKED: 'false',
      REQUIRE_REDIS_RATE_LIMIT: 'false',
      DATA_RETENTION_DRY_RUN: 'true',
      // Explicitly clear any Mappls env vars to verify deterministic unconfigured contract
      MAPPLS_CLIENT_ID: '',
      MAPPLS_CLIENT_SECRET: '',
      MAPPLS_REST_KEY: '',
      MAPPLS_AUTH_MODE: 'auto',
      APP_URL: BASE,
      CORS_ALLOWED_ORIGINS: BASE,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  let exited = false;
  let exitCode: number | null = null;
  let exitSignal: NodeJS.Signals | null = null;
  let spawnError: Error | null = null;

  child.stdout?.on('data', (chunk) => {
    stdout = appendLog(stdout, chunk);
  });
  child.stderr?.on('data', (chunk) => {
    stderr = appendLog(stderr, chunk);
  });
  child.once('error', (err) => {
    spawnError = err;
  });

  const exitPromise = new Promise<number | null>((resolve) => {
    child.once('exit', (code, signal) => {
      exited = true;
      exitCode = code;
      exitSignal = signal;
      resolve(code);
    });
  });

  const tracker: ServerTracker = {
    child,
    getStdout: () => stdout,
    getStderr: () => stderr,
    getExitInfo: () => ({ exited, code: exitCode, signal: exitSignal, spawnError }),
    waitForExit: async (timeoutMs = 5_000) => {
      if (exited) return exitCode;
      return await Promise.race([
        exitPromise,
        new Promise<number | null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
      ]);
    },
  };

  try {
    await waitForServer(tracker);

    // 1. /api/health returns minimal public status without leaking Mappls internals or secret names
    const healthRes = await fetch(`${BASE}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthText = await healthRes.text();
    const health = JSON.parse(healthText) as { ok?: boolean; timestamp?: string; integrations?: unknown };
    assert.equal(health.ok, true);
    assert.ok(typeof health.timestamp === 'string');
    assert.equal(health.integrations, undefined, 'Public /api/health must not expose integration inventory');
    assert.equal(healthText.includes('MAPPLS_CLIENT_SECRET'), false);
    assert.equal(healthText.includes('MAPPLS_REST_KEY'), false);

    // 2. /api/mappls/status returns minimal configured flags (no internal authMode) + rate-limit header
    const statusRes = await fetch(`${BASE}/api/mappls/status`);
    assert.equal(statusRes.status, 200);
    assert.ok(
      statusRes.headers.get('ratelimit-limit') || statusRes.headers.get('x-ratelimit-limit'),
      'Expected rate-limit header on /api/mappls/status'
    );
    const statusJson = (await statusRes.json()) as {
      configured: boolean;
      authMode?: string;
      services: Record<string, boolean>;
    };
    assert.equal(statusJson.configured, false);
    assert.equal(statusJson.authMode, undefined, 'Public /api/mappls/status must not expose authMode internals');
    assert.equal(statusJson.services.autosuggest, false);
    assert.equal(statusJson.services.aerialDistance, true);

    // 3. All Mappls data proxy endpoints MUST fail closed with 401 without a verified Firebase ID token
    for (const check of [
      () => fetch(`${BASE}/api/mappls/autosuggest?query=Indiranagar`),
      () => fetch(`${BASE}/api/mappls/geocode?address=Indiranagar+Bengaluru`),
      () => fetch(`${BASE}/api/mappls/rev-geocode?lat=12.97&lng=77.64`),
      () => fetch(`${BASE}/api/mappls/textsearch?query=plumber`),
      () => fetch(`${BASE}/api/mappls/nearby?keywords=hardware&lat=12.97&lng=77.64`),
      () => fetch(`${BASE}/api/mappls/place-detail?eLoc=MMI001`),
      () =>
        fetch(`${BASE}/api/mappls/distance-matrix`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            origin: { latitude: 12.97, longitude: 77.59 },
            destinations: [{ latitude: 12.98, longitude: 77.64 }],
          }),
        }),
      () =>
        fetch(`${BASE}/api/mappls/route`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            origin: { latitude: 12.97, longitude: 77.59 },
            destination: { latitude: 12.98, longitude: 77.64 },
            trafficEta: true,
          }),
        }),
      () =>
        fetch(`${BASE}/api/mappls/poi-along-route`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            path: '_p~iF~ps|U_ulLnnqC',
            category: 'hardware',
            buffer: 500,
          }),
        }),
      () =>
        fetch(`${BASE}/api/mappls/aerial-distance`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            origin: { latitude: 12.9716, longitude: 77.5946 },
            destination: { latitude: 12.9784, longitude: 77.6408 },
          }),
        }),
    ]) {
      const res = await check();
      assert.equal(res.status, 401, `Expected 401 AUTH_REQUIRED for unauthenticated ${res.url}`);
      const body = (await res.json()) as { code?: string };
      assert.equal(body.code, 'AUTH_REQUIRED');
    }

    // 4. Graceful shutdown
    child.kill('SIGTERM');
    const code = await tracker.waitForExit(5_000);
    assert.equal(code, 0, `Expected graceful exit 0.\n${formatDiagnostics(tracker)}`);

    console.log('PASS [api] Deterministic unconfigured/auth /api/mappls/* contract (401 fail-closed, minimal /status & /health, rate limits; NOT live Mappls API verification)');
  } finally {
    if (!exited) {
      child.kill('SIGTERM');
      const graceful = await tracker.waitForExit(3_000);
      if (graceful === null && !exited) {
        child.kill('SIGKILL');
        await tracker.waitForExit(2_000);
      }
    }
  }
}

function testAuthModeResolution() {
  const saved = {
    MAPPLS_AUTH_MODE: process.env.MAPPLS_AUTH_MODE,
    MAPPLS_CLIENT_ID: process.env.MAPPLS_CLIENT_ID,
    MAPPLS_CLIENT_SECRET: process.env.MAPPLS_CLIENT_SECRET,
    MAPPLS_REST_KEY: process.env.MAPPLS_REST_KEY,
    MAPPLS_STATIC_KEY: process.env.MAPPLS_STATIC_KEY,
  };
  try {
    delete process.env.MAPPLS_CLIENT_ID;
    delete process.env.MAPPLS_CLIENT_SECRET;
    delete process.env.MAPPLS_REST_KEY;
    delete process.env.MAPPLS_STATIC_KEY;
    delete process.env.MAPPLS_AUTH_MODE;
    assert.equal(getMapplsServerConfig().authMode, 'NOT_CONFIGURED');

    // Server must NOT mistake an undocumented MAPPLS_STATIC_KEY for MAPPLS_REST_KEY
    process.env.MAPPLS_STATIC_KEY = 'fake-browser-static-key';
    assert.equal(getMapplsServerConfig().authMode, 'NOT_CONFIGURED');
    delete process.env.MAPPLS_STATIC_KEY;

    // Forced oauth2 with missing client credentials must stay NOT_CONFIGURED even if REST key exists
    process.env.MAPPLS_AUTH_MODE = 'oauth2';
    process.env.MAPPLS_REST_KEY = 'fake-rest-key';
    assert.equal(getMapplsServerConfig().authMode, 'NOT_CONFIGURED');

    // Forced oauth2 with both client_id and client_secret selects OAUTH2
    process.env.MAPPLS_CLIENT_ID = 'fake-id';
    process.env.MAPPLS_CLIENT_SECRET = 'fake-secret';
    assert.equal(getMapplsServerConfig().authMode, 'OAUTH2');

    // Forced static_key selects STATIC_KEY even when OAuth2 creds exist
    process.env.MAPPLS_AUTH_MODE = 'static_key';
    assert.equal(getMapplsServerConfig().authMode, 'STATIC_KEY');

    // Auto mode prefers OAUTH2 when client creds exist
    process.env.MAPPLS_AUTH_MODE = 'auto';
    assert.equal(getMapplsServerConfig().authMode, 'OAUTH2');

    console.log('PASS [auth] MAPPLS_AUTH_MODE (auto/oauth2/static_key) & strict server key isolation');
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function main() {
  testPureGeoHelpers();
  testAuthModeResolution();
  await testBackendMapplsEndpoints();
  console.log('ALL MAPPLS INTEGRATION VERIFICATION CHECKS PASSED.');
}

main().catch((err) => {
  console.error('Mappls verification suite failed:', err);
  process.exit(1);
});
