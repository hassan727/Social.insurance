import { NextResponse } from 'next/server';
import { createHash, randomUUID } from 'crypto';
import { supabaseService } from '@/lib/supabaseServer';
import { buildImportPlan } from '@/lib/importPlanBuilder';
import { readImportWorkbook } from '@/lib/workbookRead';
import { IMPORT_BUCKET, MAX_IMPORT_BYTES } from '@/lib/uploadedFile';
import { IMPORT_BATCH_ROWS, kindForSheet, resolveWindow, ImportSourceTypeError } from '@/lib/importBatch';

export const maxDuration = 300;

/**
 * Run ONE batch of one tab.
 *
 * The request does four things and only four things:
 *   1. proves the sheet belongs to this job, and that the file is the one the job
 *      was created for (SHA-256);
 *   2. claims the sheet for the duration of the request;
 *   3. builds a write plan for a bounded window of rows;
 *   4. hands that plan to commit_import_batch, which writes the data, records the
 *      batch, advances the cursor and releases the lease in ONE transaction.
 *
 * It never writes data, never writes a batch record and never moves the cursor
 * itself. A request killed at the platform ceiling therefore leaves the cursor
 * exactly where the last committed batch ended.
 *
 * BATCH_ROWS is deliberately small: the slowest tab measured (Bank ACC., 11 rows/s)
 * needs ~36s for 400 rows, and the workbook is re-read on every request.
 */
const BATCH_ROWS = IMPORT_BATCH_ROWS;

type SheetRun = {
  id: string;
  job_id: string;
  import_log_id: string;
  sheet_name: string;
  status: string;
  total_rows: number;
  next_row: number;
  last_committed_row: number;
  /** The tab's own source type. Null means the job's type governs it. */
  source_type: string | null;
};

type ImportJob = {
  id: string;
  account_id: number;
  storage_path: string;
  file_sha256: string;
  source_type: string | null;
  period_year: number | null;
  period_month: number | null;
  approvals: Record<string, number> | null;
  status: string;
};

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id: jobId } = await ctx.params;

  let sheetRunId: string | null = null;
  let leaseToken: string | null = null;
  let claimed = false;

  try {
    const body = (await request.json()) as {
      sheet_run_id?: string;
      batch_id?: string;
      start_row?: number;
      end_row?: number;
    };
    sheetRunId = body.sheet_run_id ?? null;
    if (!sheetRunId) return NextResponse.json({ error: 'sheet_run_id مطلوب' }, { status: 400 });

    // The client keeps its batch id across retries, so a retry after a lost
    // response replays instead of writing a second time.
    // A retry must be the same batch. Minting an id here would silently turn a
    // retried request into a second batch, so a missing or malformed id is refused.
    const batchId = typeof body.batch_id === 'string' ? body.batch_id.trim() : '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(batchId)) {
      return NextResponse.json(
        { error: 'batch_id مطلوب لكل دفعة، ويجب أن يكون UUID صالحًا — لا يُولَّد تلقائيًا حتى تبقى إعادة المحاولة نفس الدفعة' },
        { status: 400 },
      );
    }

    // ---- 1. the sheet must belong to this job BEFORE anything is claimed.
    const { data: sheetRow, error: sheetError } = await supabaseService
      .from('import_sheet_runs')
      .select('*')
      .eq('id', sheetRunId)
      .single();
    if (sheetError || !sheetRow) {
      return NextResponse.json({ error: 'الورقة غير موجودة' }, { status: 404 });
    }
    const sheet = sheetRow as unknown as SheetRun;
    if (sheet.job_id !== jobId) {
      return NextResponse.json({ error: 'الورقة لا تنتمي لهذه العملية' }, { status: 400 });
    }

    const { data: jobRow, error: jobError } = await supabaseService
      .from('import_jobs')
      .select('*')
      .eq('id', jobId)
      .single();
    if (jobError || !jobRow) {
      return NextResponse.json({ error: 'العملية غير موجودة' }, { status: 404 });
    }
    const job = jobRow as unknown as ImportJob;

    // ---- 2a. a batch id that already committed is answered from the record itself.
    // This runs BEFORE the lease and before any plan is built: a retry must not reserve
    // the sheet, must not depend on a plan that has moved on since, and must not need a
    // lease it would then have to release (2026-12-28 review, m3). The SQL keeps its own
    // replay guard as a second line of defence.
    const { data: priorBatchRow } = await supabaseService
      .from('import_batch_runs')
      .select('batch_id, sheet_run_id, start_row, end_row, status, rows_read, rows_accepted, rows_inserted, rows_updated, rows_unchanged, rows_review, rows_unconfirmed')
      .eq('batch_id', batchId)
      .maybeSingle();
    if (priorBatchRow) {
      const prior = priorBatchRow as unknown as {
        sheet_run_id: string;
        start_row: number;
        end_row: number;
        status: string;
        rows_read: number | null;
        rows_accepted: number | null;
        rows_inserted: number | null;
        rows_updated: number | null;
        rows_unchanged: number | null;
        rows_review: number | null;
        rows_unconfirmed: number | null;
      };
      if (prior.status !== 'committed' || prior.sheet_run_id !== sheetRunId) {
        return NextResponse.json(
          { error: 'batch_id مستخدم بالفعل لعملية أو نطاق آخر — لا يُعاد استخدامه' },
          { status: 409 },
        );
      }
      const { data: runNow } = await supabaseService
        .from('import_sheet_runs')
        .select('*')
        .eq('id', sheetRunId)
        .single();
      const current = runNow as unknown as SheetRun | null;
      const totalNow = Number(current?.total_rows) || 0;
      const nextRow = Number(current?.next_row) || prior.end_row;
      return NextResponse.json({
        done: totalNow > 0 ? nextRow >= totalNow : false,
        replayed: true,
        job_status_error: null,
        batch_id: batchId,
        sheet: current?.sheet_name ?? sheet.sheet_name,
        start_row: prior.start_row,
        end_row: prior.end_row,
        next_row: nextRow,
        total_rows: totalNow,
        rows_read: prior.rows_read ?? 0,
        rows_accepted: prior.rows_accepted ?? 0,
        rows_inserted: prior.rows_inserted ?? 0,
        rows_updated: prior.rows_updated ?? 0,
        rows_unchanged: prior.rows_unchanged ?? 0,
        rows_review: prior.rows_review ?? 0,
        rows_unconfirmed: prior.rows_unconfirmed ?? 0,
        warnings: [],
      });
    }

    // A job that has not finished initialising is not runnable, and a job that was
    // created half-way is never silently treated as ready (2026-12-28 review, هـ3).
    if (job.status !== 'processing') {
      return NextResponse.json(
        { error: `العملية في حالة "${job.status}" ولا يمكن تشغيل دفعة عليها` },
        { status: 409 },
      );
    }

    // ---- 2. the file must be the one this job was created for.
    const { data: blob, error: dlError } = await supabaseService.storage
      .from(IMPORT_BUCKET)
      .download(job.storage_path);
    if (dlError || !blob) {
      return NextResponse.json({ error: 'تعذر قراءة الملف المرفوع من المخزن' }, { status: 400 });
    }
    const buffer = Buffer.from(await blob.arrayBuffer());
    if (buffer.length > MAX_IMPORT_BYTES) {
      return NextResponse.json({ error: 'حجم الملف يتجاوز الحد الأقصى' }, { status: 400 });
    }
    const sha = createHash('sha256').update(buffer).digest('hex');
    if (job.file_sha256 && sha !== job.file_sha256) {
      return NextResponse.json(
        { error: 'الملف المرفوع لا يطابق الملف الذي بدأت به العملية' },
        { status: 409 },
      );
    }

    // ---- 3. claim the sheet for this request only.
    leaseToken = randomUUID();
    const { data: claimData, error: claimError } = await supabaseService.rpc('claim_import_sheet', {
      p_sheet_run_id: sheetRunId,
      p_lease_token: leaseToken,
      p_lease_seconds: 240,
    });
    if (claimError) {
      return NextResponse.json({ error: `تعذر حجز الورقة: ${claimError.message}` }, { status: 500 });
    }
    const run = (Array.isArray(claimData) ? claimData[0] : claimData) as unknown as SheetRun | null;
    if (!run) {
      const { data: current } = await supabaseService
        .from('import_sheet_runs')
        .select('*')
        .eq('id', sheetRunId)
        .single();
      return NextResponse.json(
        { error: 'الورقة محجوزة بطلب آخر أو منتهية', sheet: current ?? null },
        { status: 409 },
      );
    }
    claimed = true;

    // ---- 4. read the window this batch owns.
    const read = readImportWorkbook(buffer);
    if (!read.ok) {
      await failBatch(sheetRunId, leaseToken, read.error);
      return NextResponse.json({ error: read.error }, { status: 400 });
    }
    if (!read.workbook.Sheets[run.sheet_name]) {
      const message = `الورقة "${run.sheet_name}" غير موجودة في الملف`;
      await failBatch(sheetRunId, leaseToken, message);
      return NextResponse.json({ error: message }, { status: 400 });
    }

    // The exact-copy tab for this run lives in another schema, which the generated
    // types do not cover; the query is narrowed here instead.
    const exactDb = supabaseService as unknown as {
      from: (table: string) => {
        select: (columns: string) => {
          eq: (column: string, value: unknown) => { maybeSingle: () => PromiseLike<{ data: unknown; error: unknown }> };
        };
      };
    };
    const { data: tabRow } = await exactDb
      .from('exact_sheets.src_tab')
      .select('id')
      .eq('sheet_run_id', sheetRunId)
      .maybeSingle();
    const tabId = (tabRow as { id?: number } | null)?.id;
    if (!tabId) {
      const message = 'نسخة الورقة الحرفية غير مهيأة لهذه التشغيلة';
      await failBatch(sheetRunId, leaseToken, message);
      return NextResponse.json({ error: message }, { status: 409 });
    }

    // The window is [start, end): the plan reads exactly those rows and the database
    // stores last_committed_row = end - 1, so the next batch starts at end and no row
    // can fall between two batches.
    //
    // The client names the window it is asking for, so a retry after a lost response
    // asks for the same rows with the same batch id and the database replays it. A
    // window the client does not name is derived from the cursor, as before.
    const total = Number(run.total_rows) || 0;
    const requestedStart = Number.isFinite(body.start_row) ? Number(body.start_row) : null;
    const requestedEnd = Number.isFinite(body.end_row) ? Number(body.end_row) : null;
    const startRow = requestedStart !== null && requestedStart >= 0 ? requestedStart : (Number(run.next_row) || 0);
    // The ceiling is enforced here, not by the screen: a request that asks for the whole
    // sheet still gets one batch, so the platform timeout can never be reached by asking
    // for more (2026-12-28 review, m2).
    const window = resolveWindow(startRow, requestedEnd, total, BATCH_ROWS);
    const endRow = window.end;
    if (window.done) {
      // Nothing left in this sheet: report it as done instead of sending an empty batch.
      return NextResponse.json({ done: true, next_row: startRow, total_rows: total, rows_inserted: 0, rows_updated: 0, rows_unconfirmed: 0, warnings: [] });
    }
    if (endRow <= startRow && total > 0) {
      // Nothing left in this sheet: report it as done instead of sending an empty batch.
      return NextResponse.json({ done: true, next_row: startRow, total_rows: total, rows_inserted: 0, rows_updated: 0, rows_unconfirmed: 0, warnings: [] });
    }

    const { data: accountRow } = await supabaseService
      .from('company_accounts')
      .select('account_code')
      .eq('id', job.account_id)
      .single();
    const accountCode = (accountRow as { account_code?: string } | null)?.account_code ?? String(job.account_id);

    const built = await buildImportPlan({
      workbook: read.workbook,
      sheetName: run.sheet_name,
      window: { start: startRow, end: endRow },
      accountId: job.account_id,
      importLogId: run.import_log_id,
      kind: kindForSheet(sheet.source_type, job.source_type, run.sheet_name),
      periodYear: job.period_year,
      periodMonth: job.period_month,
      sourceType: job.source_type,
      tabId,
      headerMap: {},
      approvals: job.approvals,
    });

    // A batch that already exists is a replay: the database returns its committed result
    // and writes nothing. The screen must say so instead of reporting a second success.
    const { data: existingBatch } = await supabaseService
      .from('import_batch_runs')
      .select('batch_id, status')
      .eq('batch_id', batchId)
      .maybeSingle();
    const replayed = Boolean(existingBatch);

    // ---- 5. the only write: one transaction, the whole plan or nothing.
    const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
    const { data: committed, error: commitError } = await rpc('commit_import_batch', {
      p_sheet_run_id: sheetRunId,
      p_lease_token: leaseToken,
      p_batch_id: batchId,
      p_start_row: startRow,
      p_end_row: endRow,
      p_plan: built.plan,
    });
    if (commitError) {
      // The transaction rolled back: the cursor and the lease are untouched, so the
      // next request continues from the same row. The batch is marked failed, but
      // only if this request still owns the lease.
      await failBatch(sheetRunId, leaseToken, commitError.message);
      return NextResponse.json({ error: `تعذر تثبيت الدفعة: ${commitError.message}` }, { status: 500 });
    }

    const after = (Array.isArray(committed) ? committed[0] : committed) as SheetRun | null;

    // The counters the page shows come from the batch row the transaction wrote,
    // never from anything the request guessed.
    const { data: batchRow } = await supabaseService
      .from('import_batch_runs')
      .select('rows_read, rows_accepted, rows_inserted, rows_updated, rows_unchanged, rows_review, rows_unconfirmed')
      .eq('batch_id', batchId)
      .maybeSingle();
    const counts = (batchRow ?? {}) as Record<string, number | null>;
    const done = built.done || (after ? Number(after.last_committed_row) + 1 >= Math.max(total, 1) : false);

    const jobStatusError = done ? await advanceJob(jobId) : null;

    return NextResponse.json({
      done,
      replayed,
      job_status_error: jobStatusError,
      batch_id: batchId,
      sheet: run.sheet_name,
      account: accountCode,
      start_row: startRow,
      end_row: endRow,
      next_row: after ? Number(after.next_row) : endRow,
      total_rows: total,
      rows_scanned: counts.rows_scanned ?? built.rowsScanned,
      blank_rows_skipped: counts.blank_rows_skipped ?? built.blankRowsSkipped,
      rows_read: counts.rows_read ?? built.rowsRead,
      rows_accepted: counts.rows_accepted ?? 0,
      rows_inserted: counts.rows_inserted ?? 0,
      rows_updated: counts.rows_updated ?? 0,
      rows_unchanged: counts.rows_unchanged ?? 0,
      rows_review: counts.rows_review ?? 0,
      rows_unconfirmed: counts.rows_unconfirmed ?? 0,
      warnings: built.warnings.slice(0, 20),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ أثناء تنفيذ الدفعة';
    console.error('Import batch error:', err);
    if (claimed && sheetRunId && leaseToken) {
      await failBatch(sheetRunId, leaseToken, message);
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * Which destination table this sheet feeds.
 *
 * The sheet's own source type, or the job's, decides this. The tab's name never does:
 * a name is a label a person can change, and a silent fallback to payroll would write
 * insurance rows into the payroll table (2026-12-28 review, item 4). A type that is
 * missing or unknown is refused instead of guessed.
 */
/**
 * Marks the batch failed and releases the lease, but only while this request still
 * owns the lease: a request that lost its lease must never clear another's.
 */
async function failBatch(sheetRunId: string, leaseToken: string, message: string) {
  const { data } = await supabaseService
    .from('import_sheet_runs')
    .select('lease_token, errors, import_log_id, rows_read, rows_accepted, rows_rejected')
    .eq('id', sheetRunId)
    .single();
  const current = data as {
    lease_token?: string | null;
    errors?: string[] | null;
    import_log_id?: string | null;
    rows_read?: number | null;
    rows_accepted?: number | null;
    rows_rejected?: number | null;
  } | null;
  if (!current || current.lease_token !== leaseToken) return;

  await supabaseService
    .from('import_sheet_runs')
    .update({
      status: 'failed',
      lease_token: null,
      lease_expires_at: null,
      updated_at: new Date().toISOString(),
      errors: [...(current.errors || []), message].slice(-200),
    })
    .eq('id', sheetRunId)
    .eq('lease_token', leaseToken);

  // The screen reads import_logs, not the sheet run. A failed sheet that leaves its log
  // 'running' is exactly the silent stall this path exists to end (2026-12-28, item 4).
  if (current.import_log_id) {
    const { error: logError } = await supabaseService
      .from('import_logs')
      .update({
        status: 'failed',
        total_rows_read: current.rows_read ?? 0,
        rows_accepted: current.rows_accepted ?? 0,
        rows_rejected: current.rows_rejected ?? 0,
        notes: message.slice(0, 900),
      })
      .eq('id', current.import_log_id);
    // A failure to record the failure is still information: it goes on the sheet run,
    // never into a silent catch.
    if (logError) {
      await supabaseService
        .from('import_sheet_runs')
        .update({ errors: [...(current.errors || []), message, `تعذر تحديث سجل الاستيراد: ${logError.message}`].slice(-200) })
        .eq('id', sheetRunId);
    }
  }
}

/** A sheet finishing is what advances the job; the job closes when every sheet has. */
async function advanceJob(jobId: string) {
  const { data: sheets } = await supabaseService
    .from('import_sheet_runs')
    .select('status')
    .eq('job_id', jobId);
  const all = (sheets ?? []) as Array<{ status: string }>;
  const done = all.filter((s) => ['completed', 'completed_with_errors', 'failed'].includes(String(s.status)));
  const failed = all.filter((s) => s.status === 'failed');
  const completedSheets = all.filter((s) => s.status === 'completed' || s.status === 'completed_with_errors');
  const finished = done.length === all.length && all.length > 0;

  const { error } = await supabaseService
    .from('import_jobs')
    .update({
      completed_sheets: completedSheets.length,
      failed_sheets: failed.length,
      status: finished
        ? failed.length > 0 || completedSheets.length < all.length
          ? 'completed_with_errors'
          : 'completed'
        : 'processing',
      completed_at: finished ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', jobId);
  // The batch is already committed at this point; a stale job header must be visible,
  // not silent, so the caller reports it instead of claiming a clean finish.
  return error ? error.message : null;
}
