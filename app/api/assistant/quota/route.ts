import { NextResponse } from 'next/server';
import { getAssistantQuota } from '@/lib/assistant/quota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Read-only. Returns only the three counters, never anything about the key.
export async function GET(request: Request) {
  const fresh = new URL(request.url).searchParams.get('fresh') === '1';
  const quota = await getAssistantQuota(fresh);
  return NextResponse.json(quota ? { ok: true, ...quota } : { ok: false });
}
