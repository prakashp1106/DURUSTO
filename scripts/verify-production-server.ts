/**
 * Self-terminating production smoke test for Render deployment readiness.
 * Spawns `NODE_ENV=production PORT=3099 node server.js`, verifies endpoints,
 * security headers, CORS enforcement, SPA fallback, JSON 404 for unknown /api/*,
 * Zod validation, and graceful SIGTERM shutdown.
 *
 * Run after `npm run build`:
 *   npx tsx scripts/verify-production-server.ts
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const PORT = 3099;
const BASE = `http://127.0.0.1:${PORT}`;

async function waitForServer(timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Production server did not become ready in time.');
}

async function main() {
  const child = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(PORT),
      CORS_ALLOWED_ORIGINS: 'https://durusto-example.onrender.com',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (chunk) => { stdout += String(chunk); });
  child.stderr?.on('data', (chunk) => { stderr += String(chunk); });

  try {
    await waitForServer();

    // 1. /api/health returns 200 JSON, production mode, no secrets
    const healthRes = await fetch(`${BASE}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-powered-by'), null, 'X-Powered-By must be disabled');
    const coop = healthRes.headers.get('cross-origin-opener-policy');
    assert.equal(coop, 'same-origin-allow-popups', 'COOP must allow Google Sign-In popup');
    assert.ok(healthRes.headers.get('content-security-policy'), 'CSP must be enabled in production');
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.environment, 'production');
    const rawHealth = JSON.stringify(healthJson);
    assert.equal(rawHealth.includes('GEMINI_API_KEY'), false);
    assert.equal(rawHealth.includes('CLOUDINARY_API_SECRET'), false);
    const integrations = healthJson.integrations as Record<string, unknown>;
    assert.ok('cloudinaryMode' in integrations, 'Health check must expose honest cloudinaryMode');
    assert.ok('mapplsBackendConfigured' in integrations, 'Health check must expose mapplsBackendConfigured');
    assert.ok('mapplsAuthMode' in integrations, 'Health check must expose mapplsAuthMode');

    // 2. SPA root returns built index.html with no-cache header
    const rootRes = await fetch(`${BASE}/`);
    assert.equal(rootRes.status, 200);
    assert.match(rootRes.headers.get('content-type') || '', /text\/html/);
    assert.match(rootRes.headers.get('cache-control') || '', /no-cache/);
    const html = await rootRes.text();
    assert.ok(html.includes('<div id="root"></div>'), 'Built index.html must contain React root');

    // 3. Unknown client route serves SPA fallback
    const spaRes = await fetch(`${BASE}/bookings/some-id`);
    assert.equal(spaRes.status, 200);
    assert.match(spaRes.headers.get('content-type') || '', /text\/html/);

    // 4. Unknown API route returns JSON 404 (not HTML)
    const api404Res = await fetch(`${BASE}/api/does-not-exist`);
    assert.equal(api404Res.status, 404);
    assert.match(api404Res.headers.get('content-type') || '', /application\/json/);

    // 5. CORS allows configured origin and blocks unallowed origin
    const goodCors = await fetch(`${BASE}/api/health`, {
      headers: { Origin: 'https://durusto-example.onrender.com' },
    });
    assert.equal(goodCors.status, 200);
    assert.equal(goodCors.headers.get('access-control-allow-origin'), 'https://durusto-example.onrender.com');

    const badCors = await fetch(`${BASE}/api/health`, {
      headers: { Origin: 'https://untrusted.example.com' },
    });
    assert.equal(badCors.status, 403);

    // 6. Input validation & honest unconfigured responses
    const badOtp = await fetch(`${BASE}/api/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entered: 'abc', expected: '1234', purpose: 'START_SERVICE' }),
    });
    assert.equal(badOtp.status, 400);

    const badClassify = await fetch(`${BASE}/api/ai/classify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problemText: 'a' }),
    });
    assert.equal(badClassify.status, 400);

    const badMediaMime = await fetch(`${BASE}/api/media/upload-signature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repairId: 'REP-1001',
        stage: 'BEFORE',
        fileName: 'exploit.html',
        mimeType: 'text/html',
      }),
    });
    assert.equal(badMediaMime.status, 400);

    const badMediaRepairId = await fetch(`${BASE}/api/media/upload-signature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repairId: '../escape',
        stage: 'BEFORE',
        fileName: 'clip.mp4',
        mimeType: 'video/mp4',
      }),
    });
    assert.equal(badMediaRepairId.status, 400);

    const uncfgMedia = await fetch(`${BASE}/api/media/upload-signature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repairId: 'REP-1001',
        stage: 'BEFORE',
        fileName: 'clip.mp4',
        mimeType: 'video/mp4',
        durationSec: 35,
      }),
    });
    if (uncfgMedia.status === 503) {
      const mBody = (await uncfgMedia.json()) as { mode?: string };
      assert.equal(mBody.mode, 'LOCAL_PREVIEW_ONLY');
    } else {
      assert.equal(uncfgMedia.status, 200);
    }
    assert.ok(
      uncfgMedia.headers.get('ratelimit-limit') || uncfgMedia.headers.get('x-ratelimit-limit'),
      'Expected rate-limit header on /api/media/upload-signature'
    );

    // 7. Graceful shutdown check
    const exitPromise = new Promise<number | null>((resolve) => child.once('exit', resolve));
    child.kill('SIGTERM');
    const code = await exitPromise;
    assert.equal(code, 0, `Expected graceful exit 0, got ${code}. stderr=${stderr}`);

    console.log('ALL RENDER PRODUCTION SERVER SMOKE CHECKS PASSED.');
  } finally {
    if (!child.killed) {
      child.kill('SIGKILL');
    }
    if (stdout && process.env.DEBUG) console.log(stdout);
  }
}

main().catch((err) => {
  console.error('Production server smoke test failed:', err);
  process.exit(1);
});
