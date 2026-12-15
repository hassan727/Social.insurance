import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';

/**
 * The signing key comes from the server environment and nowhere else.
 *
 * It used to fall back to a constant written in this file, which meant anyone who
 * could read the repository could mint a valid admin session. There is no fallback
 * now: with no APP_JWT_SECRET on the server, no session is created and no session
 * verifies (Hassan, 2026-12-15). The old constant is refused even if it is set.
 */
const LEGACY_DEFAULT_SECRET = 'default-fallback-secret-key-32-chars-long!!';

function secretKey(): Uint8Array | null {
  const raw = String(process.env.APP_JWT_SECRET ?? '');
  if (!raw || raw.length < 32 || raw === LEGACY_DEFAULT_SECRET) return null;
  return new TextEncoder().encode(raw);
}

const COOKIE_NAME = 'emp_auth_session';

export async function createSessionToken(): Promise<string> {
  const key = secretKey();
  if (!key) throw new Error('APP_JWT_SECRET غير مضبوط على السيرفر — لا تُنشأ أي جلسة');
  return await new SignJWT({ role: 'admin' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(key);
}

export async function verifySessionToken(token: string): Promise<boolean> {
  const key = secretKey();
  if (!key) return false;
  try {
    await jwtVerify(token, key);
    return true;
  } catch {
    return false;
  }
}

export async function isAuthenticated(): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return false;
  return await verifySessionToken(token);
}

// Authenticated identity available from the session (the token currently
// carries only a role claim — there is no per-user identity in this app's
// login). Used to stamp reviewed actions with what the session proves,
// instead of trusting a typed name as authorization.
export async function getSessionRole(): Promise<string | null> {
  const key = secretKey();
  if (!key) return null;
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key);
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

/**
 * The admin password also lives only on the server. The old fallback was a
 * password written in this file, which is the same hole as a default signing key.
 */
export function validateLoginCredentials(user: string, pass: string): boolean {
  const expectedUser = String(process.env.APP_ADMIN_USER ?? '').trim();
  const expectedPass = String(process.env.APP_ADMIN_PASSWORD ?? '');
  if (!expectedUser || !expectedPass) return false;
  return user.trim() === expectedUser && pass === expectedPass;
}

export const AUTH_COOKIE_NAME = COOKIE_NAME;
