/**
 * Verify the app's HS256 admin session without importing a Node-only API.
 * This function runs in Next.js Proxy/Edge middleware, so it deliberately uses
 * only Web Crypto and Web Platform primitives.
 */
function decodeBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const binary = atob(padded);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

function decodeJsonSegment(value: string): Record<string, unknown> | null {
  const bytes = decodeBase64Url(value);
  if (!bytes) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export async function isAdminSessionTokenValid(
  token: string | undefined,
  secret: string | undefined,
): Promise<boolean> {
  if (!token || !secret || secret.length < 32) return false;

  const parts = token.split('.');
  if (parts.length !== 3) return false;

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodeJsonSegment(encodedHeader);
  const payload = decodeJsonSegment(encodedPayload);
  const signature = decodeBase64Url(encodedSignature);
  if (!header || !payload || !signature) return false;
  if (header.alg !== 'HS256' || payload.role !== 'admin') return false;

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= now) return false;
  if (typeof payload.nbf === 'number' && payload.nbf > now) return false;

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    // Web Crypto's TypeScript declarations require an ArrayBuffer-backed
    // BufferSource; the decoded signature is a fresh, standalone byte array.
    const signatureBuffer = signature.buffer as ArrayBuffer;
    const signingInput = new TextEncoder().encode(encodedHeader + '.' + encodedPayload);
    const signingInputBuffer = signingInput.buffer as ArrayBuffer;
    return await crypto.subtle.verify(
      'HMAC',
      key,
      signatureBuffer,
      signingInputBuffer,
    );
  } catch {
    return false;
  }
}
