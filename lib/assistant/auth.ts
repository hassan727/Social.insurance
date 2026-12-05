// The assistant gets its own door. The rest of the app stays open by the
// owner's choice, but this page answers questions about ten thousand
// employees in plain Arabic, so it is gated by ASSISTANT_PASSCODE.
//
// The check runs on the server in two places: the assistant layout (which
// covers the page) and the API route that actually reads data. The cookie is
// signed with the passcode itself, so it cannot be forged without knowing the
// passcode, and changing the passcode logs everyone out at once.

export const ASSISTANT_COOKIE = 'assistant_session';
export const ASSISTANT_COOKIE_MAX_AGE = 60 * 60 * 24 * 7; // 7 days

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function sign(passcode: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passcode),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)));
}

export function assistantPasscode(): string | undefined {
  const value = process.env.ASSISTANT_PASSCODE;
  return value && value.trim() !== '' ? value : undefined;
}

export async function createAssistantToken(passcode: string): Promise<string> {
  const expires = Math.floor(Date.now() / 1000) + ASSISTANT_COOKIE_MAX_AGE;
  return `${expires}.${await sign(passcode, String(expires))}`;
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function isValidAssistantToken(token: string | undefined): Promise<boolean> {
  const passcode = assistantPasscode();
  if (!passcode || !token) return false;

  const [expires, signature] = token.split('.');
  if (!expires || !signature) return false;

  const expiresAt = Number(expires);
  if (!Number.isFinite(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) return false;

  return constantTimeEqual(await sign(passcode, expires), signature);
}
