import { NextResponse } from 'next/server';
import {
  ASSISTANT_COOKIE,
  ASSISTANT_COOKIE_MAX_AGE,
  assistantPasscode,
  constantTimeEqual,
  createAssistantToken,
} from '@/lib/assistant/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Ten wrong tries per IP per five minutes. Small and in-memory on purpose: one
// user, one app, and a restart clearing it is harmless.
const attempts = new Map<string, number[]>();
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 5 * 60_000;

function tooManyAttempts(ip: string): boolean {
  const now = Date.now();
  const recent = (attempts.get(ip) ?? []).filter((time) => now - time < WINDOW_MS);
  recent.push(now);
  attempts.set(ip, recent);
  if (attempts.size > 500) attempts.clear();
  return recent.length > MAX_ATTEMPTS;
}

function backToForm(request: Request, code: string) {
  const url = new URL('/assistant/unlock', request.url);
  url.searchParams.set('e', code);
  return NextResponse.redirect(url, 303);
}

export async function POST(request: Request) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  if (tooManyAttempts(ip)) return backToForm(request, 'slow');

  const passcode = assistantPasscode();
  if (!passcode) return backToForm(request, 'config');

  const form = await request.formData().catch(() => null);
  const given = typeof form?.get('passcode') === 'string' ? String(form.get('passcode')) : '';
  if (!constantTimeEqual(given, passcode)) return backToForm(request, 'wrong');

  const response = NextResponse.redirect(new URL('/assistant', request.url), 303);
  response.cookies.set(ASSISTANT_COOKIE, await createAssistantToken(passcode), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: ASSISTANT_COOKIE_MAX_AGE,
  });
  return response;
}
