import { NextResponse } from 'next/server';
import { getSnapshot } from '@/lib/employeeSnapshot';
export const maxDuration = 60;

/**
 * GET /api/warm
 * Builds (or reuses) the in-memory employee snapshot so the next list request is instant.
 * Read-only: it only reads the database. Called by the app on load and once after each deploy.
 */
export async function GET() {
  try {
    const t0 = Date.now();
    const snap = await getSnapshot();
    return NextResponse.json({ ok: true, rows: snap.rows.length, load_ms: snap.loadMs, waited_ms: Date.now() - t0, age_ms: Date.now() - snap.loadedAt });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
