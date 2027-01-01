import { jwtVerify } from 'jose';

/**
 * Verifies the same signed, HTTP-only admin session issued by /api/auth/login.
 * This helper is edge-compatible so middleware can fail closed before any
 * rebuild route reaches its server-only Supabase client.
 */
export async function isAdminSessionTokenValid(
  token: string | undefined,
  secret: string | undefined,
): Promise<boolean> {
  if (!token || !secret || secret.length < 32) return false;

  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret));
    return payload.role === 'admin';
  } catch {
    return false;
  }
}
