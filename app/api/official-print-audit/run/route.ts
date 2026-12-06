import { NextResponse } from 'next/server';
import { runStoredAudit, latestAuditRunStatus } from '@/lib/auditRun';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The audit reads every row of five tables before it can store a run.
export const maxDuration = 300;

/**
 * GET is what the scheduled call uses: it picks up a run that an import marked
 * as needed and computes it. It never computes for a page read, so opening the
 * panel stays a read of the stored run.
 */
export async function GET() {
  const { open, last } = await latestAuditRunStatus();
  if (!open || open.status !== 'queued') {
    return NextResponse.json({ success: true, ran: false, open, last });
  }
  const result = await runStoredAudit('scheduled');
  const after = await latestAuditRunStatus();
  return NextResponse.json({ success: result.ok, ran: true, result, open: after.open, last: after.last });
}

/** The button: compute a run now. */
export async function POST(request: Request) {
  let trigger = 'manual';
  try {
    const body = await request.json();
    if (typeof body?.trigger === 'string' && body.trigger) trigger = body.trigger.slice(0, 40);
  } catch {
    // A call with no body is a manual run.
  }
  const result = await runStoredAudit(trigger);
  return NextResponse.json({ success: result.ok, result }, { status: result.ok ? 200 : 409 });
}
