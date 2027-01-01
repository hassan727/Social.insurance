import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SignJWT } from 'jose';
import { isAdminSessionTokenValid } from '../lib/rebuild/adminSession.ts';

const secret = 'test-only-admin-session-secret-with-at-least-32-chars';
const sign = (payload, options = {}) => {
  let jwt = new SignJWT(payload).setProtectedHeader({ alg: 'HS256' }).setIssuedAt();
  if (options.expired) {
    jwt = jwt.setExpirationTime(Math.floor(Date.now() / 1000) - 60);
  } else if (options.noExpiry) {
    // Deliberately omit exp to verify the edge guard fails closed.
  } else {
    jwt = jwt.setExpirationTime('5m');
  }
  return jwt.sign(new TextEncoder().encode(secret));
};

const adminToken = await sign({ role: 'admin' });
const nonAdminToken = await sign({ role: 'user' });
const expiredAdminToken = await sign({ role: 'admin' }, { expired: true });
const noExpiryToken = await sign({ role: 'admin' }, { noExpiry: true });

assert.equal(await isAdminSessionTokenValid(adminToken, secret), true, 'valid admin session is accepted');
assert.equal(await isAdminSessionTokenValid(nonAdminToken, secret), false, 'non-admin session is rejected');
assert.equal(await isAdminSessionTokenValid(expiredAdminToken, secret), false, 'expired session is rejected');
assert.equal(await isAdminSessionTokenValid(noExpiryToken, secret), false, 'session without expiry is rejected');
assert.equal(await isAdminSessionTokenValid(adminToken, 'wrong-secret-that-is-long-enough-to-fail'), false, 'wrong signing key is rejected');
assert.equal(await isAdminSessionTokenValid(adminToken, 'short'), false, 'short signing key is rejected');
assert.equal(await isAdminSessionTokenValid(undefined, secret), false, 'missing cookie is rejected');
assert.equal(await isAdminSessionTokenValid('not-a-jwt', secret), false, 'malformed cookie is rejected');

const middleware = readFileSync(new URL('../middleware.ts', import.meta.url), 'utf8');
assert.match(middleware, /isAdminSessionTokenValid\(token, process\.env\.APP_JWT_SECRET\)/);
assert.match(middleware, /isRebuildApiPath\(pathname\) \|\| isRebuildPagePath\(pathname\)/);
assert.match(middleware, /ADMIN_AUTH_REQUIRED/);
assert.match(middleware, /STAGING_DATABASE_NOT_CONFIGURED/);

console.log('PASS rebuild admin-session guard');
