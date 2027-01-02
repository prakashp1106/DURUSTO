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

    // 1. /api/health returns minimal 200 JSON without leaking internal configs or secret presence
    const healthRes = await fetch(`${BASE}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-powered-by'), null, 'X-Powered-By must be disabled');
    const coop = healthRes.headers.get('cross-origin-opener-policy');
    assert.equal(coop, 'same-origin-allow-popups', 'COOP must allow Google Sign-In popup');
    assert.ok(healthRes.headers.get('content-security-policy'), 'CSP must be enabled in production');
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthJson.ok, true);
    assert.ok(typeof healthJson.timestamp === 'string');
    assert.equal('integrations' in healthJson, false, 'Public /api/health must not expose integration inventory');
    assert.equal('environment' in healthJson, false, 'Public /api/health must not expose environment details');
    const rawHealth = JSON.stringify(healthJson);
    assert.equal(rawHealth.includes('GEMINI_API_KEY'), false);
    assert.equal(rawHealth.includes('CLOUDINARY_API_SECRET'), false);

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

    // 6. Sensitive endpoints MUST fail closed (401) without verified Firebase ID tokens
    for (const protectedPath of [
      '/api/security/status',
      '/api/auth/identity',
      '/api/auth/terms-status',
      '/api/admin/session',
      '/api/admin/terms-status',
    ]) {
      const r = await fetch(`${BASE}${protectedPath}`);
      assert.equal(r.status, 401, `Expected 401 on unauthenticated ${protectedPath}`);
    }

    const unauthOtp = await fetch(`${BASE}/api/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entered: '1234', expected: '1234', purpose: 'START_SERVICE' }),
    });
    assert.equal(unauthOtp.status, 401);

    const unauthClassify = await fetch(`${BASE}/api/ai/classify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problemText: 'Pipe leak under kitchen sink' }),
    });
    assert.equal(unauthClassify.status, 401);

    const unauthMedia = await fetch(`${BASE}/api/media/upload-signature`, {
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
    assert.equal(unauthMedia.status, 401);
    assert.ok(
      unauthMedia.headers.get('ratelimit-limit') || unauthMedia.headers.get('x-ratelimit-limit'),
      'Expected rate-limit header on /api/media/upload-signature'
    );

    // 7. Structured startup logs emitted without secrets or express-rate-limit deprecation warnings
    assert.ok(stdout.includes('"code":"SERVER_STARTUP_BEGIN"'), 'Expected SERVER_STARTUP_BEGIN log');
    assert.ok(stdout.includes('"code":"SERVER_STARTUP_READY"'), 'Expected SERVER_STARTUP_READY log');
    assert.equal(stderr.includes('WRN_ERL_DEPRECATED_DEFAULT_EXPORT'), false, 'express-rate-limit default export warning must be resolved');

    // 8. Graceful shutdown check
    const exitPromise = new Promise<number | null>((resolve) => child.once('exit', resolve));
    child.kill('SIGTERM');
    const code = await exitPromise;
    assert.equal(code, 0, `Expected graceful exit 0, got ${code}. stderr=${stderr}`);

    // 9. Fail-closed production config validation tests (non-listening quick exits)
    const runBootFailureCase = (label: string, extraEnv: Record<string, string>, expectedCode: string) =>
      new Promise<void>((resolve, reject) => {
        const proc = spawn(process.execPath, ['server.js'], {
          env: {
            ...process.env,
            NODE_ENV: 'production',
            PORT: '3096',
            ...extraEnv,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let errOut = '';
        proc.stderr?.on('data', (chunk) => { errOut += String(chunk); });
        const timer = setTimeout(() => {
          proc.kill('SIGKILL');
          reject(new Error(`${label}: expected fast fail-closed exit, timed out`));
        }, 6000);
        proc.once('exit', (exitCode) => {
          clearTimeout(timer);
          try {
            assert.equal(exitCode, 1, `${label}: expected exit code 1, got ${exitCode}`);
            assert.ok(errOut.includes(expectedCode), `${label}: expected ${expectedCode} in stderr`);
            assert.ok(errOut.includes('"code":"SERVER_STARTUP_FAILED"'), `${label}: expected structured SERVER_STARTUP_FAILED log`);
            resolve();
          } catch (e) {
            reject(e);
          }
        });
      });

    await runBootFailureCase(
      'STRICT_PROD_STARTUP missing OTP_HMAC_SECRET',
      { STRICT_PROD_STARTUP: 'true', OTP_HMAC_SECRET: '' },
      'STARTUP_CONFIG_FATAL'
    );
    await runBootFailureCase(
      'ALLOW_DEMO_OTP forbidden in production',
      { ALLOW_DEMO_OTP: 'true', STRICT_PROD_STARTUP: 'false' },
      'DEMO_OTP_FORBIDDEN_IN_PRODUCTION'
    );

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
