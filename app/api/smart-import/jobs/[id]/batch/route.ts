import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { supabaseService } from '@/lib/supabaseServer';
import { importSheet } from '@/lib/smartImportService';
import { readImportWorkbook } from '@/lib/workbookRead';
import { IMPORT_BUCKET, MAX_IMPORT_BYTES } from '@/lib/uploadedFile';

export const maxDuration = 300;

/**
 * Run ONE batch of one tab.
 *
 * The request claims the sheet, processes a bounded window of rows, records the
 * batch and advances the sheet's committed cursor. Everything a request needs to
 * finish lives in Postgres, so a request that dies at the platform ceiling leaves
 * the cursor where the last committed batch ended and the next request continues
 * from there — the failure the old path could not survive (2026-12-27).
 *
 * BATCH_ROWS is deliberately small: the slowest tab measured (Bank ACC., 11 rows/s)
 * needs ~36s for 400 rows, and the workbook is re-read on every request.
 */
const BATCH_ROWS = Number(process.env.IMPORT_BATCH_ROWS ?? 400);

type SheetRun = {
  id: string;
  job_id: string;
  import_log_id: string;
  sheet_name: string;
  status: string;
  total_rows: number;
  next_row: number;
  last_committed_row: number;
  rows_read: number;
  rows_accepted: number;
  rows_rejected: number;
  rows_unconfirmed: number;
  new_employees: number;
  updated_employees: number;
  conflicts_written: number;
  errors: string[] | null;
  warnings: string[] | null;
};

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id: jobId } = await ctx.params;
  try {
    const body = (await request.json()) as { sheet_run_id?: string };
    const sheetRunId = body.sheet_run_id;
    if (!sheetRunId) return NextResponse.json({ error: 'sheet_run_id مطلوب' }, { status: 400 });

    const leaseToken = randomUUID();
    const { data: claimed, error: claimError } = await supabaseService.rpc('claim_import_sheet', {
      p_sheet_run_id: sheetRunId,
      p_lease_token: leaseToken,
      p_lease_seconds: 240,
    });
    if (claimError) {
      return NextResponse.json({ error: `تعذر حجز الورقة: ${claimError.message}` }, { status: 500 });
    }
    const run = (Array.isArray(claimed) ? claimed[0] : claimed) as SheetRun | null;
    if (!run) {
      const { data: current } = await supabaseService.from('import_sheet_runs').select('*').eq('id', sheetRunId).single();
      return NextResponse.json(
        { error: 'الورقة محجوزة بطلب آخر أو منتهية', sheet: current ?? null },
        { status: 409 },
      );
    }
    if (run.job_id !== jobId) {
      return NextResponse.json({ error: 'الورقة لا تنتمي لهذه العملية' }, { status: 400 });
    }

    const { data: job } = await supabaseService.from('import_jobs').select('*').eq('id', jobId).single();
    if (!job) return NextResponse.json({ error: 'العملية غير موجودة' }, { status: 404 });

    // The file lives in the private bucket; each request re-reads the rows it owns.
    const { data: blob, error: dlError } = await supabaseService.storage.from(IMPORT_BUCKET).download(job.storage_path as string);
    if (dlError || !blob) {
      await failBatch(sheetRunId, run, `تعذر قراءة الملف المرفوع: ${dlError?.message || ''}`);
      return NextResponse.json({ error: 'تعذر قراءة الملف المرفوع من المخزن' }, { status: 400 });
    }
    const buffer = Buffer.from(await blob.arrayBuffer());
    if (buffer.length > MAX_IMPORT_BYTES) {
      await failBatch(sheetRunId, run, 'حجم الملف يتجاوز الحد الأقصى');
      return NextResponse.json({ error: 'حجم الملف يتجاوز الحد الأقصى' }, { status: 400 });
    }
    const read = readImportWorkbook(buffer);
    if (!read.ok) {
      await failBatch(sheetRunId, run, read.error);
      return NextResponse.json({ error: read.error }, { status: 400 });
    }
    if (!read.workbook.Sheets[run.sheet_name]) {
      await failBatch(sheetRunId, run, `الورقة "${run.sheet_name}" غير موجودة في الملف`);
      return NextResponse.json({ error: `الورقة "${run.sheet_name}" غير موجودة في الملف` }, { status: 400 });
    }

    const startRow = Number(run.next_row) || 0;
    const endRow = startRow + Math.max(1, BATCH_ROWS);
    const approvals = (job.approvals || {}) as Record<string, number>;
    const overrides = new Map<string, number>(Object.entries(approvals).map(([nid, acc]) => [nid, Number(acc)]));

    const { data: accountRow } = await supabaseService
      .from('company_accounts')
      .select('account_code, aliases')
      .eq('id', job.account_id as number)
      .single();
    const companyAccount =
      (accountRow?.aliases || []).find((a: string) => /^[A-Za-z]\.[A-Za-z]/.test(a.trim())) ||
      accountRow?.account_code ||
      String(job.account_id);

    const result = await importSheet(
      companyAccount,
      run.sheet_name,
      read.workbook,
      run.import_log_id,
      job.account_id as number,
      overrides.size > 0 ? overrides : undefined,
      {
        rowWindow: { start: startRow, end: endRow },
        sourceType: (job.source_type as never) ?? null,
        periodYear: (job.period_year as number | null) ?? null,
        periodMonth: (job.period_month as number | null) ?? null,
      },
    );

    const window = result.window ?? { start: startRow, end: startRow, done: true };
    const done = window.done === true;
    const batchNumber = await nextBatchNumber(sheetRunId);

    await supabaseService.from('import_batch_runs').insert({
      sheet_run_id: sheetRunId,
      batch_number: batchNumber,
      start_row: window.start,
      end_row: window.end,
      status: 'committed',
      rows_read: result.total_rows === 0 ? 0 : window.end - window.start,
      rows_accepted: result.new_employees + result.updated_employees,
      rows_rejected: result.skipped_rows,
      write_summary: {
        new_employees: result.new_employees,
        updated_employees: result.updated_employees,
        monthly_rows_written: result.monthly_rows_written ?? 0,
      },
      started_at: new Date().toISOString(),
      committed_at: new Date().toISOString(),
    });

    const mergedErrors = [...(run.errors || []), ...result.errors].slice(-200);
    const mergedWarnings = [...(run.warnings || []), ...(result.warnings || [])].slice(-200);
    const accepted = Number(run.rows_accepted) + result.new_employees + result.updated_employees;
    const rejected = Number(run.rows_rejected) + result.skipped_rows;
    const status = done
      ? result.success
        ? result.partial || result.skipped_rows > 0
          ? 'completed_with_errors'
          : 'completed'
        : 'failed'
      : 'processing';

    await supabaseService
      .from('import_sheet_runs')
      .update({
        status,
        total_rows: result.total_rows,
        next_row: done ? window.end : window.end,
        last_committed_row: Math.max(Number(run.last_committed_row), window.end - 1),
        rows_read: Number(run.rows_read) + (window.end - window.start),
        rows_accepted: accepted,
        rows_rejected: rejected,
        rows_unconfirmed: Number(run.rows_unconfirmed) + (result.monthly_rows_unconfirmed ?? 0),
        new_employees: Number(run.new_employees) + result.new_employees,
        updated_employees: Number(run.updated_employees) + result.updated_employees,
        conflicts_written: Number(run.conflicts_written) + (result.conflicts_written ?? 0),
        errors: mergedErrors,
        warnings: mergedWarnings,
        lease_token: null,
        lease_expires_at: null,
        completed_at: done ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sheetRunId);

    if (done) await advanceJob(jobId);

    return NextResponse.json({
      done,
      sheet: run.sheet_name,
      start_row: window.start,
      end_row: window.end,
      total_rows: result.total_rows,
      next_row: window.end,
      new_employees: result.new_employees,
      updated_employees: result.updated_employees,
      skipped_rows: result.skipped_rows,
      errors: result.errors.slice(0, 20),
      warnings: (result.warnings || []).slice(0, 20),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ أثناء تنفيذ الدفعة';
    console.error('Import batch error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

async function failBatch(sheetRunId: string, run: SheetRun, message: string) {
  await supabaseService
    .from('import_sheet_runs')
    .update({
      status: 'failed',
      error_message: message,
      lease_token: null,
      lease_expires_at: null,
      updated_at: new Date().toISOString(),
      errors: [...(run.errors || []), message].slice(-200),
    })
    .eq('id', sheetRunId);
}

async function nextBatchNumber(sheetRunId: string): Promise<number> {
  const { count } = await supabaseService
    .from('import_batch_runs')
    .select('id', { count: 'exact', head: true })
    .eq('sheet_run_id', sheetRunId);
  return Number(count ?? 0) + 1;
}

/** A sheet finishing is what advances the job; the job closes when every sheet has. */
async function advanceJob(jobId: string) {
  const { data: sheets } = await supabaseService.from('import_sheet_runs').select('status').eq('job_id', jobId);
  const all = sheets || [];
  const done = all.filter((s) => ['completed', 'completed_with_errors', 'failed'].includes(String(s.status)));
  const failed = all.filter((s) => s.status === 'failed');
  const completedSheets = all.filter((s) => s.status === 'completed' || s.status === 'completed_with_errors');
  const finished = done.length === all.length && all.length > 0;
  await supabaseService
    .from('import_jobs')
    .update({
      completed_sheets: completedSheets.length,
      failed_sheets: failed.length,
      status: finished ? (failed.length > 0 || completedSheets.length < all.length ? 'completed_with_errors' : 'completed') : 'processing',
      completed_at: finished ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', jobId);
}
