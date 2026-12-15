import { supabaseService } from '@/lib/supabaseServer';
import { runOfficialPrintForensicAudit } from '@/lib/officialPrintMatchingService';
import type {
  ForensicAuditSummary,
  MatchedForensicRecord,
  PrintSource,
} from '@/lib/officialPrintMatchingService';

/**
 * A saved audit run: the numbers and the rows of one audit, computed once and
 * stored, so a card click is a read instead of a re-run of the whole audit and
 * every card, list and count comes from the same run.
 *
 * A preview build shares the live database, so it never writes a run: it
 * computes in memory and filters there, exactly as the screen did before runs
 * existed. Production stores one run per import (or print change, or title
 * edit) and then reads it until a source moves again.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseService as any;

export const AUDIT_RUNS_READ_ONLY =
  process.env.VERCEL_ENV === 'preview' || process.env.PREVIEW_READ_ONLY === '1';

export type AuditFilter =
  | 'all'
  | 'matched'
  | 'uninsured'
  | 'supplied_s1'
  | 'new_hires'
  | 'job_conflicts'
  | 'missing_payroll'
  | 'discrepancy';

export const AUDIT_FILTERS: AuditFilter[] = [
  'all', 'matched', 'uninsured', 'supplied_s1', 'new_hires', 'job_conflicts', 'missing_payroll', 'discrepancy',
];

const PAGE_SIZE = 250; // the list on screen never needs more rows than this
const KEEP_RUNS = 3; // a run is ~10k rows; three is enough history to compare

/**
 * The test that increments each card's number, in one place. The count and the
 * list both come from this, so a card can never open a different set of rows
 * than the number it shows. Never match on words inside the status text:
 * «مخالفة تأمينية مؤكدة (… س1)» contains "س1", and that pulled uninsured rows
 * into the س1 list.
 */
export const FILTER_TESTS: Record<Exclude<AuditFilter, 'all'>, (r: MatchedForensicRecord) => boolean> = {
  matched: (r) => r.finalForensicStatus === 'مطابق ومعتمد',
  uninsured: (r) =>
    r.finalForensicStatus === 'مخالفة تأمينية مؤكدة (غير مؤمن عليه ولم يُرصد له توريد س١)',
  supplied_s1: (r) =>
    r.finalForensicStatus === 'تم توريد س١ بوارد التأمين وجارٍ الاعتماد' ||
    r.finalForensicStatus === 'تم توريد س١ بعد تاريخ بيان التأمينات الاجتماعية',
  new_hires: (r) => r.finalForensicStatus === 'تعيين جديد بعد تاريخ بيان التأمينات الاجتماعية',
  job_conflicts: (r) => r.jobConflictStatus === 'تعارض مسميات',
  missing_payroll: (r) => r.foundInPrint && !r.foundInPayroll,
  discrepancy: (r) =>
    r.insNumberMatch === 'اختلاف أرقام تأمينية' ||
    r.nameMatchConfidence === 'تعارض أسماء يحتاج تدقيق',
};

export function isAuditFilter(value: string | null | undefined): value is AuditFilter {
  return !!value && (AUDIT_FILTERS as string[]).includes(value);
}

export function filterRecords(records: MatchedForensicRecord[], filter: AuditFilter): MatchedForensicRecord[] {
  if (filter === 'all') return records;
  const test = FILTER_TESTS[filter];
  return test ? records.filter(test) : records;
}

export interface AuditRunInfo {
  id: string;
  trigger: string;
  finishedAt: string | null;
  durationMs: number | null;
  /** A source changed after this run was computed, so the next view re-runs it. */
  stale: boolean;
}

export interface AuditRunData {
  summary: ForensicAuditSummary;
  inputCounts: Record<string, number>;
  printSource: PrintSource;
  recordsCount: number;
  filteredCount: number;
  sampleRecords: MatchedForensicRecord[];
  run: AuditRunInfo | null;
}

interface AuditRunRow {
  id: string;
  status: string;
  trigger: string;
  account: string;
  created_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  records_count: number | null;
  summary: ForensicAuditSummary | null;
  input_counts: {
    counts?: Record<string, number>;
    printSource?: PrintSource;
    filterIds?: Record<string, number[]>;
  } | null;
}

async function latestRun(account: string): Promise<AuditRunRow | null> {
  const { data, error } = await db
    .from('audit_runs')
    .select('id, status, trigger, account, created_at, finished_at, duration_ms, records_count, summary, input_counts')
    .eq('account', account)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  return (data?.[0] as AuditRunRow) ?? null;
}

/** Has anything the audit reads changed since this run was computed? */
async function sourcesChangedSince(runCreatedAt: string): Promise<boolean> {
  const newer = async (table: string, column: string): Promise<boolean> => {
    const { data, error } = await db
      .from(table)
      .select(column)
      .order(column, { ascending: false })
      .limit(1);
    if (error) return false; // a missing table must not block the screen
    const latest = (data?.[0] as Record<string, string> | undefined)?.[column];
    return !!latest && new Date(latest).getTime() > new Date(runCreatedAt).getTime();
  };
  const [imported, printChanged, titleEdited] = await Promise.all([
    newer('import_logs', 'created_at'),
    newer('official_prints', 'created_at'),
    newer('job_title_changes', 'changed_at'),
  ]);
  return imported || printChanged || titleEdited;
}

interface ComputedAudit {
  summary: ForensicAuditSummary;
  records: MatchedForensicRecord[];
  inputCounts: Record<string, number>;
  printSource: PrintSource;
}

/**
 * Write the computed audit once: the run row, its rows, and the membership of
 * every card. Returns null when the run could not be stored, in which case the
 * caller answers from memory rather than failing the screen.
 */
async function saveRun(
  account: string,
  trigger: string,
  computed: ComputedAudit,
  startedAt: Date
): Promise<{ runId: string } | null> {
  const { data: created, error: createError } = await db
    .from('audit_runs')
    .insert({
      status: 'running',
      trigger,
      account,
      source_label: 'وارد التأمين',
      print_reference_date: computed.summary.printReferenceDate || null,
      started_at: startedAt.toISOString(),
    })
    .select('id')
    .single();
  if (createError || !created) return null;
  const runId = String(created.id);

  const dropRun = async () => {
    await db.from('audit_runs').delete().eq('id', runId);
    return null;
  };

  const rows = computed.records.map((r) => ({
    run_id: runId,
    national_id: r.nationalId || null,
    employee_code: r.employeeCode || null,
    employee_name: r.employeeName || null,
    company_account: r.companyAccount || null,
    final_status: r.finalForensicStatus || null,
    action_required: r.actionRequired || null,
    job_conflict_status: r.jobConflictStatus || null,
    insurance_job_title: r.insuranceJobTitle || null,
    actual_job_title: r.actualJobTitle || null,
    name_confidence: r.nameMatchConfidence || null,
    row: r,
  }));

  const CHUNK = 400;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { error } = await db.from('audit_run_records').insert(rows.slice(i, i + CHUNK));
    if (error) return await dropRun();
  }

  // The ids in the order the audit produced the rows: the run keeps the audit's
  // own order, and each card keeps its members by id.
  const ids: number[] = [];
  for (let from = 0; ; from += 1000) {
    const { data: page, error } = await db
      .from('audit_run_records')
      .select('id')
      .eq('run_id', runId)
      .order('id', { ascending: true })
      .range(from, from + 999);
    if (error) return await dropRun();
    const chunk = (page ?? []) as { id: number }[];
    ids.push(...chunk.map((c) => c.id));
    if (chunk.length < 1000) break;
  }
  if (ids.length !== computed.records.length) return await dropRun();

  const filterIds: Record<string, number[]> = {};
  for (const key of AUDIT_FILTERS) {
    if (key === 'all') continue;
    const test = FILTER_TESTS[key];
    const members: number[] = [];
    for (let i = 0; i < computed.records.length; i += 1) {
      if (test(computed.records[i])) members.push(ids[i]);
    }
    filterIds[key] = members;
  }

  const finishedAt = new Date();
  const { error: doneError } = await db
    .from('audit_runs')
    .update({
      status: 'done',
      summary: computed.summary,
      input_counts: { counts: computed.inputCounts, printSource: computed.printSource, filterIds },
      records_count: computed.records.length,
      finished_at: finishedAt.toISOString(),
      duration_ms: finishedAt.getTime() - startedAt.getTime(),
    })
    .eq('id', runId);
  if (doneError) return await dropRun();

  // Keep the newest runs only: each one is a full copy of the audit's rows.
  const { data: older } = await db
    .from('audit_runs')
    .select('id')
    .eq('account', account)
    .eq('status', 'done')
    .order('created_at', { ascending: false })
    .limit(50);
  const stale = ((older ?? []) as { id: string }[]).slice(KEEP_RUNS).map((r) => r.id);
  if (stale.length) await db.from('audit_runs').delete().in('id', stale);

  return { runId };
}

/** One page of a stored run, plus the exact size of the list it came from. */
async function readRun(
  run: AuditRunRow,
  filter: AuditFilter
): Promise<Omit<AuditRunData, 'run'> | null> {
  const counts = run.input_counts?.counts;
  const printSource = run.input_counts?.printSource ?? null;
  const filterIds = run.input_counts?.filterIds;
  if (!run.summary || !counts || !filterIds) return null; // a run written before this shape

  const recordsCount = run.records_count ?? 0;
  let query = db.from('audit_run_records').select('row').eq('run_id', run.id);
  let filteredCount = recordsCount;
  if (filter !== 'all') {
    const ids = filterIds[filter] ?? [];
    filteredCount = ids.length;
    if (!ids.length) {
      return { summary: run.summary, inputCounts: counts, printSource, recordsCount, filteredCount: 0, sampleRecords: [] };
    }
    query = query.in('id', ids.slice(0, PAGE_SIZE));
  } else {
    query = query.limit(PAGE_SIZE);
  }
  const { data, error } = await query.order('id', { ascending: true });
  if (error) throw new Error(error.message);
  const sampleRecords = ((data ?? []) as { row: MatchedForensicRecord }[]).map((r) => r.row);
  return {
    summary: run.summary,
    inputCounts: counts,
    printSource,
    recordsCount,
    filteredCount,
    sampleRecords,
  };
}

function runInfo(run: AuditRunRow, stale: boolean): AuditRunInfo {
  return {
    id: run.id,
    trigger: run.trigger,
    finishedAt: run.finished_at,
    durationMs: run.duration_ms,
    stale,
  };
}

/**
 * The audit as the screen needs it: the summary, the count of the chosen list
 * and the first page of its rows — all from one saved run when there is a fresh
 * one, otherwise from one compute that is then saved.
 */
export async function getAuditRunData(
  account: 'E.G' | 'm.g' | 'ALL',
  filter: AuditFilter,
  forceRefresh = false
): Promise<AuditRunData> {
  const startedAt = new Date();
  const accountKey = account === 'ALL' ? 'ALL' : account;

  const existing = await latestRun(accountKey).catch(() => null);
  if (existing && existing.status === 'done' && !forceRefresh) {
    const stale = await sourcesChangedSince(existing.created_at);
    if (!stale) {
      const read = await readRun(existing, filter).catch(() => null);
      if (read) return { ...read, run: runInfo(existing, false) };
    }
  }

  const computed = await runOfficialPrintForensicAudit(account, true);
  const filtered = filterRecords(computed.records, filter);
  const fromMemory: AuditRunData = {
    summary: computed.summary,
    inputCounts: computed.inputCounts,
    printSource: computed.printSource,
    recordsCount: computed.records.length,
    filteredCount: filtered.length,
    sampleRecords: filtered.slice(0, PAGE_SIZE),
    run: null,
  };

  // A preview never writes; it answers from memory, as it always did.
  if (AUDIT_RUNS_READ_ONLY) return fromMemory;

  const saved = await saveRun(accountKey, forceRefresh ? 'manual' : 'stale', computed, startedAt)
    .catch(() => null);
  if (!saved) return fromMemory;

  // Answer from the stored run, so the first view after a compute and every
  // click after it read the same rows.
  const stored = await latestRun(accountKey).catch(() => null);
  if (stored) {
    const read = await readRun(stored, filter).catch(() => null);
    if (read) return { ...read, run: runInfo(stored, false) };
  }
  return fromMemory;
}
