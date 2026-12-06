import { supabaseService } from '@/lib/supabaseServer';
import {
  runOfficialPrintForensicAudit,
  type ForensicAuditSummary,
  type MatchedForensicRecord,
} from '@/lib/officialPrintMatchingService';

// A stored run is history. It is never recalculated after the fact: a new run
// replaces it on the screen, and the old one stays with its own inputs and its
// own source label.
// The generated Supabase types do not know the two audit tables yet; the rest
// of the codebase reaches its newer tables the same way.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseService as any;

const KEEP_RUNS = 10;
const RECORD_BATCH = 500;

// What a run is measured against. Until a run is made from the real برنت
// التأمينات file, every run says so, and the panel repeats it on screen.
export const AUDIT_SOURCE_LABEL = 'وارد التأمين';

export type AuditRunRow = {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  trigger: string;
  account: string;
  source_label: string;
  print_reference_date: string | null;
  input_counts: Record<string, number> | null;
  summary: ForensicAuditSummary | null;
  records_count: number | null;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  error: string | null;
  created_at: string;
};

export async function latestAuditRun(): Promise<AuditRunRow | null> {
  const { data, error } = await db
    .from('audit_runs')
    .select('*')
    .eq('status', 'done')
    .order('finished_at', { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  return ((data ?? [])[0] as AuditRunRow | undefined) ?? null;
}

export async function latestAuditRunStatus(): Promise<{ open: AuditRunRow | null; last: AuditRunRow | null }> {
  const [openRes, lastRes] = await Promise.all([
    db.from('audit_runs').select('*').in('status', ['queued', 'running']).limit(1),
    db
      .from('audit_runs')
      .select('*')
      .in('status', ['done', 'failed'])
      .order('created_at', { ascending: false })
      .limit(1),
  ]);
  return {
    open: ((openRes.data ?? [])[0] as AuditRunRow | undefined) ?? null,
    last: ((lastRes.data ?? [])[0] as AuditRunRow | undefined) ?? null,
  };
}

// An import does not wait for the audit: it only marks that a run is needed.
// One open run at a time, so ten imports in a row still produce one audit.
export async function markAuditRunNeeded(trigger: string): Promise<void> {
  const { data: open } = await db
    .from('audit_runs')
    .select('id')
    .in('status', ['queued', 'running'])
    .limit(1);
  if (open && open.length > 0) return;
  const { error } = await db
    .from('audit_runs')
    .insert({ status: 'queued', trigger, account: 'ALL', source_label: AUDIT_SOURCE_LABEL });
  if (error) {
    // A duplicate is the unique index doing its job: another run is already open.
    if (!/duplicate key|unique/i.test(error.message)) {
      console.error('markAuditRunNeeded failed:', error.message);
    }
  }
}

async function pruneOldRuns(): Promise<void> {
  const { data } = await db
    .from('audit_runs')
    .select('id')
    .order('created_at', { ascending: false })
    .range(KEEP_RUNS, KEEP_RUNS + 50);
  const stale = ((data ?? []) as { id: string }[]).map((r) => r.id);
  if (stale.length === 0) return;
  const { error } = await db.from('audit_runs').delete().in('id', stale);
  if (error) console.error('pruneOldRuns failed:', error.message);
}

/**
 * Compute the audit once and store it.
 * - Takes the queued run if there is one, otherwise opens a new one.
 * - A second caller while a run is open is refused, not queued twice.
 * - A run that fails is marked failed with its error; it never half-lands as
 *   a done run, because the stored row count is checked before the run is
 *   marked done.
 */
export async function runStoredAudit(trigger = 'manual'): Promise<
  { ok: true; runId: string; records: number; summary: ForensicAuditSummary; skipped?: false } | { ok: false; reason: string; skipped?: boolean }
> {
  const startedAt = new Date();

  // Claim the queued run, or open one.
  const { data: queued } = await db
    .from('audit_runs')
    .select('id')
    .eq('status', 'queued')
    .order('created_at', { ascending: true })
    .limit(1);

  let runId: string | null = null;
  const queuedId = ((queued ?? [])[0] as { id: string } | undefined)?.id;
  if (queuedId) {
    const { data, error } = await db
      .from('audit_runs')
      .update({ status: 'running', started_at: startedAt.toISOString(), trigger })
      .eq('id', queuedId)
      .eq('status', 'queued')
      .select('id');
    if (!error && data && data.length > 0) runId = (data[0] as { id: string }).id;
  }
  if (!runId) {
    const { data, error } = await db
      .from('audit_runs')
      .insert({
        status: 'running',
        trigger,
        account: 'ALL',
        source_label: AUDIT_SOURCE_LABEL,
        started_at: startedAt.toISOString(),
      })
      .select('id');
    if (error) return { ok: false, reason: `another run is open (${error.message})`, skipped: true };
    runId = (data?.[0] as { id: string } | undefined)?.id ?? null;
  }
  if (!runId) return { ok: false, reason: 'could not open a run' };

  try {
    const { summary, records, inputCounts } = await runOfficialPrintForensicAudit('ALL', true);

    for (let i = 0; i < records.length; i += RECORD_BATCH) {
      const batch = records.slice(i, i + RECORD_BATCH).map((r: MatchedForensicRecord) => ({
        run_id: runId,
        national_id: r.nationalId ?? null,
        employee_code: r.employeeCode ?? null,
        employee_name: r.employeeName ?? null,
        company_account: r.companyAccount ?? null,
        final_status: r.finalForensicStatus ?? null,
        action_required: r.actionRequired ?? null,
        job_conflict_status: r.jobConflictStatus ?? null,
        insurance_job_title: r.insuranceJobTitle ?? null,
        actual_job_title: r.actualJobTitle ?? null,
        name_confidence: r.nameMatchConfidence ?? null,
        row: r as unknown as Record<string, unknown>,
      }));
      const { error } = await db.from('audit_run_records').insert(batch);
      if (error) throw new Error(`storing records ${i}-${i + batch.length} failed: ${error.message}`);
    }

    // The stored rows must be the rows the summary was computed from.
    const { count } = await db
      .from('audit_run_records')
      .select('id', { count: 'exact', head: true })
      .eq('run_id', runId);
    if (typeof count !== 'number' || count !== records.length) {
      throw new Error(`stored ${count ?? 0} rows, the audit produced ${records.length}`);
    }

    const finishedAt = new Date();
    const { error: doneError } = await db
      .from('audit_runs')
      .update({
        status: 'done',
        summary,
        records_count: records.length,
        input_counts: inputCounts,
        print_reference_date: summary.printReferenceDate || null,
        finished_at: finishedAt.toISOString(),
        duration_ms: finishedAt.getTime() - startedAt.getTime(),
        error: null,
      })
      .eq('id', runId);
    if (doneError) throw new Error(`marking the run done failed: ${doneError.message}`);

    await pruneOldRuns();
    return { ok: true, runId, records: records.length, summary };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'unknown';
    const finishedAt = new Date();
    await db
      .from('audit_runs')
      .update({
        status: 'failed',
        error: message,
        finished_at: finishedAt.toISOString(),
        duration_ms: finishedAt.getTime() - startedAt.getTime(),
      })
      .eq('id', runId);
    // A failed run leaves no partial rows behind.
    await db.from('audit_run_records').delete().eq('run_id', runId);
    return { ok: false, reason: message };
  }
}
