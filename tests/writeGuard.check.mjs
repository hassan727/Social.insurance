// The session key and the session cookie.
//   node --experimental-strip-types tests/writeGuard.check.mjs
//
// Hassan has no login page and wants none (2026-12-15), so writes are not gated on
// a session. What still has to hold: the signing key has no default in the repo, a
// session is only minted with the server key, and an expired session is refused.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

let pass = 0;
let fail = 0;
const failures = [];
const check = (ok, label, detail = '') => {
  if (ok) pass++;
  else {
    fail++;
    failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  }
};

// Built inside the repo so node can resolve 'next/headers' and 'jose'.
const out = join(process.cwd(), '.test-build');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--skipLibCheck', '--esModuleInterop', '--outDir', out,
  'lib/auth.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);

// ── The key: no default, no legacy constant ────────────────────────────────
const authSrc = readFileSync(new URL('../lib/auth.ts', import.meta.url), 'utf8');
check(!authSrc.includes("|| 'default-fallback-secret-key-32-chars-long!!'"), 'the repository no longer carries a fallback signing key');
check(authSrc.includes('LEGACY_DEFAULT_SECRET'), 'and the old constant is refused even when it is set');
check(!authSrc.includes("process.env.APP_ADMIN_PASSWORD ||"), 'the admin password has no fallback either');

delete process.env.APP_JWT_SECRET;
process.env.NODE_ENV = 'test';
const auth = require(join(out, 'auth.js'));
(async () => {
  check(await auth.verifySessionToken('anything.at.all') === false, 'with no secret nothing verifies');
  let threw = false;
  try {
    await auth.createSessionToken();
  } catch {
    threw = true;
  }
  check(threw, 'with no secret no session is created');

  // A key that is present but too short, or the old constant, is refused too.
  process.env.APP_JWT_SECRET = 'short';
  check(await auth.verifySessionToken('x.y.z') === false, 'a short secret verifies nothing');
  process.env.APP_JWT_SECRET = 'default-fallback-secret-key-32-chars-long!!';
  check(await auth.verifySessionToken('x.y.z') === false, 'the old published constant verifies nothing');

  // ── 3. A real key works, and an expired session is refused ───────────────
  process.env.APP_JWT_SECRET = 'a-real-secret-for-the-test-only-32-chars';
  const token = await auth.createSessionToken();
  check(await auth.verifySessionToken(token) === true, 'a session signed with the server key verifies');

  const { SignJWT } = require('jose');
  const expired = await new SignJWT({ role: 'admin' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
    .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
    .sign(new TextEncoder().encode(process.env.APP_JWT_SECRET));
  check(await auth.verifySessionToken(expired) === false, 'an expired session is refused');

  // ── 4. The cookie the app hands out is HttpOnly, Secure and SameSite ─────
  const login = readFileSync(new URL('../app/api/auth/login/route.ts', import.meta.url), 'utf8');
  check(/httpOnly:\s*true/.test(login), 'the session cookie is HttpOnly');
  check(/secure:\s*process\.env\.NODE_ENV === 'production'/.test(login), 'the session cookie is Secure in production');
  check(/sameSite:\s*'lax'/.test(login), 'the session cookie is SameSite');

  // ── 5. clear_table is closed in production ───────────────────────────────
  // Moved to tests/route-behavior.check.mjs: it calls POST /api/database-control with
  // NODE_ENV=production and asserts the 403 and that no delete was attempted, instead of
  // matching the string CLEAR_TABLE_DISABLED in the source (2026-12-15 review).

  console.log(`writeGuard: ${pass} passed, ${fail} failed`);
  if (failures.length) {
    for (const f of failures) console.log('  FAIL', f);
    process.exit(1);
  }
})();
