import { NextResponse } from 'next/server';

/** Mirrors exact_sheets.tab_key_for() in 20261228000005_tab_identity.sql. */
function tabKeyFor(tabName: string): string {
  const cleaned = tabName.replace(/[\u200e\u200f\u0640]/g, '');
  const collapsed = cleaned.replace(/\s+/g, ' ').trim();
  const canonical = collapsed === cleaned && cleaned === cleaned.toLowerCase();
  // Two namespaces: a canonical name can never share a key with a hashed one, and the
  // hash is the full SHA-256, not a prefix.
  if (canonical) return `n:${collapsed.toLowerCase()}`;
  return `h:${createHash('sha256').update(tabName, 'utf8').digest('hex')}`;
}
import { IMPORT_BATCH_ROWS } from '@/lib/importBatch';
import { createHash } from 'crypto';
import { supabaseService } from '@/lib/supabaseServer';
import { resolveAccountId } from '@/lib/accountResolver';
import { readUploadedFile } from '@/lib/uploadedFile';
import { readImportWorkbook } from '@/lib/workbookRead';
import { findHeaderRowIndex } from '@/lib/headerRow';
import * as XLSX from 'xlsx';

export const maxDuration = 300;

/**
 * Start a durable import job.
 *
 * One job per upload: it names the file, the account and the tabs, and creates one
 * import_sheet_runs row per tab with a cursor at row 0. The work itself happens in
 * short batch requests (/jobs/[id]/batch), so no single function has to own a whole
 * sheet — the Vercel 300s ceiling killed the old one-request-per-sheet path
 * (Bank ACC. stopped at 2,000 of 4,461 rows on 2026-12-27, with no error recorded).
 *
 * import_logs keeps its role: one row per tab, the same rows the existing screens
 * read. The job only adds the lifecycle state on top.
 */
export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const rawAccount = String(formData.get('company_account') || '').trim();
    const fileName = String(formData.get('file_name') || 'file.xlsx');
    if (!rawAccount) {
      return NextResponse.json({ error: 'يجب اختيار الحساب (الشركة) صراحةً قبل الاستيراد' }, { status: 400 });
    }
    const accountId = await resolveAccountId(rawAccount);
    if (accountId === null) {
      return NextResponse.json({ error: 'الحساب المحدد غير معروف — لا يوجد افتراض تلقائي' }, { status: 400 });
    }
    const { data: accountRow } = await supabaseService
      .from('company_accounts')
      .select('account_code, aliases')
      .eq('id', accountId)
      .single();
    const companyAccount =
      (accountRow?.aliases || []).find((a: string) => /^[A-Za-z]\.[A-Za-z]/.test(a.trim())) ||
      accountRow?.account_code ||
      rawAccount;

    const up = await readUploadedFile(formData);
    if ('error' in up) return NextResponse.json({ error: up.error }, { status: up.status });
    const read = readImportWorkbook(up.buffer);
    if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 });

    let selectedSheets: string[] = read.workbook.SheetNames;
    const rawSheets = String(formData.get('selected_sheets') || '').trim();
    if (rawSheets) {
      const parsed = JSON.parse(rawSheets) as string[];
      if (Array.isArray(parsed) && parsed.length > 0) selectedSheets = parsed;
    }
    for (const name of selectedSheets) {
      if (!read.workbook.Sheets[name]) {
        return NextResponse.json({ error: `الورقة "${name}" غير موجودة في الملف` }, { status: 400 });
      }
    }

    const storagePath = String(formData.get('storage_path') || '');
    if (!storagePath) {
      return NextResponse.json({ error: 'مسار الملف المرفوع مطلوب (ارفع الملف للمخزن أولاً)' }, { status: 400 });
    }

    let approvals: Record<string, number> = {};
    const rawApprovals = String(formData.get('account_overrides') || '').trim();
    if (rawApprovals) {
      const list = JSON.parse(rawApprovals) as { national_id: string; account_id: number }[];
      if (Array.isArray(list)) {
        for (const a of list) {
          if (/^\d{14}$/.test(String(a?.national_id)) && Number.isInteger(a?.account_id)) approvals[String(a.national_id)] = a.account_id;
        }
      }
    }

    const sha256 = createHash('sha256').update(up.buffer).digest('hex');
    const sourceType = String(formData.get('source_type') || '').trim() || null;
    const periodYear = Number(String(formData.get('period_year') || '')) || null;
    const periodMonth = Number(String(formData.get('period_month') || '')) || null;

    const { data: job, error: jobError } = await supabaseService
      .from('import_jobs')
      .insert({
        file_name: fileName,
        storage_path: storagePath,
        file_sha256: sha256,
        account_id: accountId,
        source_type: sourceType,
        period_year: periodYear,
        period_month: periodMonth,
        selected_sheets: selectedSheets,
        status: 'processing',
        total_sheets: selectedSheets.length,
        approvals,
        started_at: new Date().toISOString(),
      })
      .select('*')
      .single();
    if (jobError || !job) {
      return NextResponse.json({ error: `تعذر إنشاء عملية الاستيراد: ${jobError?.message || 'خطأ غير معروف'}` }, { status: 500 });
    }

    const sheetRuns: Record<string, unknown>[] = [];
  // The window size the screen must ask for; one number, read from the same constant
  // the batch route enforces.
    for (const [index, sheetName] of selectedSheets.entries()) {
      // The tab's own log row, exactly as the old path wrote it, so every existing
      // screen keeps reading the same record.
      // The exact copy of this tab, as its own immutable version for this run.
      // The header row and the column count come from the file itself: a sheet we
      // cannot measure is refused rather than stored with an invented shape.
      const worksheet = read.workbook.Sheets[sheetName];
      if (!worksheet) {
        return NextResponse.json({ error: `الورقة "${sheetName}" غير موجودة في الملف` }, { status: 400 });
      }
      const grid = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
        header: 1, raw: false, defval: '', blankrows: true,
      });
      const headerRow = findHeaderRowIndex(grid);
      const ncols = grid.reduce((max, row) => Math.max(max, row.length), 0);
      if (ncols === 0) {
        await supabaseService.from('import_jobs').update({ status: 'failed', error_message: `الورقة "${sheetName}" ليس فيها أعمدة` }).eq('id', job.id);
        return NextResponse.json({ error: `الورقة "${sheetName}" ليس فيها أعمدة` }, { status: 400 });
      }
      // Every row under the header is a data row the sheet run must account for. Without
      // this number the first batch looks like the whole sheet and the run is marked
      // completed at row 400 (2026-12-28 audit, item 1).
      const totalRows = Math.max(0, grid.length - headerRow - 1);

      const { data: log, error: logError } = await supabaseService
        .from('import_logs')
        .insert({
          source_type: sourceType ?? 'multi_sheet_import',
          file_name: fileName,
          account_id: accountId,
          sheet_name: sheetName,
          period_year: periodYear,
          period_month: periodMonth,
          status: 'pending',
          notes: `Multi-sheet import for ${companyAccount}: ${sheetName}`,
        })
        .select('id')
        .single();
      if (logError || !log) {
        await supabaseService.from('import_jobs').update({ status: 'failed', error_message: 'تعذر إنشاء سجل الاستيراد' }).eq('id', job.id);
        return NextResponse.json({ error: `تعذر إنشاء سجل الاستيراد: ${logError?.message || ''}` }, { status: 500 });
      }
      const { data: run, error: runError } = await supabaseService
        .from('import_sheet_runs')
        .insert({
          job_id: job.id,
          import_log_id: log.id,
          sheet_name: sheetName,
          sheet_index: index,
          status: 'pending',
          total_rows: totalRows,
        })
        .select('*')
        .single();
      if (runError || !run) {
        return NextResponse.json({ error: `تعذر إنشاء مهمة الورقة: ${runError?.message || ''}` }, { status: 500 });
      }
      const driveId = `app:${companyAccount}:${fileName}`;
      // exact_sheets is outside the generated types, so the two writes go through a
      // narrowed client instead of a regenerated schema file.
      const exactDb = supabaseService as unknown as {
        from: (table: string) => {
          upsert: (row: Record<string, unknown>, options: { onConflict: string }) => {
            select: (columns: string) => { single: () => PromiseLike<{ data: unknown; error: { message: string } | null }> };
          };
          insert: (row: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }>;
        };
      };
      const { data: fileRow, error: fileError } = await exactDb
        .from('exact_sheets.src_file')
        .upsert({ account_code: companyAccount, workbook_name: fileName, drive_file_id: driveId }, { onConflict: 'drive_file_id' })
        .select('id')
        .single();
      if (fileError || !fileRow) {
        return NextResponse.json({ error: `تعذر تسجيل نسخة الملف الحرفية: ${fileError?.message || ''}` }, { status: 500 });
      }
      // The tab's identity across snapshots: its own name, normalised. A name that is
      // already canonical keeps the bare key; anything else (case, spacing, bidi marks)
      // carries a short hash of the raw name, so two different names can never collide
      // and the key never depends on the order tabs were read in.
      const tabKey = tabKeyFor(sheetName);
      const { error: tabError } = await exactDb
        .from('exact_sheets.src_tab')
        .insert({
          file_id: (fileRow as { id: number }).id,
          tab_name: sheetName,
          source_tab_key: tabKey,
          header_row: headerRow + 1,
          group_row: null,
          ncols,
          sheet_run_id: (run as { id: string }).id,
        });
      if (tabError) {
        await supabaseService.from('import_jobs').update({ status: 'failed', error_message: `تعذر إنشاء نسخة الورقة الحرفية: ${tabError.message}` }).eq('id', job.id);
        return NextResponse.json({ error: `تعذر إنشاء نسخة الورقة الحرفية: ${tabError.message}` }, { status: 500 });
      }

      sheetRuns.push(run);
    }

    return NextResponse.json({
      job,
      company_account: companyAccount,
      batch_rows: IMPORT_BATCH_ROWS,
      sheets: sheetRuns.map((r) => ({
        id: (r as { id: string }).id,
        sheet_name: (r as { sheet_name: string }).sheet_name,
        sheet_index: (r as { sheet_index: number }).sheet_index,
        status: (r as { status: string }).status,
        next_row: (r as { next_row: number }).next_row,
        total_rows: (r as { total_rows: number }).total_rows,
      })),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ أثناء تجهيز الاستيراد';
    console.error('Import job error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** Read a job and its sheet runs, so a cut-off run can be resumed or inspected. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  // Unfinished work for one company: the screen offers to resume it instead of
  // starting a second run over the same rows (2026-12-28 audit, item 9).
  // The batch log is a record of what the database did, so the screen reads it back
  // instead of keeping it in memory (2026-12-28 review, objection 7).
  if (params.get('batches')) {
    const accountCode = params.get('company_account');
    const { data: accounts } = await supabaseService.from('company_accounts').select('id, account_code');
    const accountId = (accounts || []).find((a) => (a as { account_code?: string }).account_code === accountCode)?.id ?? null;
    let jobQuery = supabaseService
      .from('import_jobs')
      .select('id, file_name, status')
      .order('started_at', { ascending: false })
      .limit(1);
    if (accountId !== null) jobQuery = jobQuery.eq('account_id', accountId);
    const { data: jobs } = await jobQuery;
    const job = (jobs || [])[0] as { id: string; file_name: string; status: string } | undefined;
    if (!job) return NextResponse.json({ job: null, batches: [] });
    const { data: runs } = await supabaseService
      .from('import_sheet_runs')
      .select('id, sheet_name')
      .eq('job_id', job.id);
    const names = new Map((runs || []).map((r) => [(r as { id: string }).id, (r as { sheet_name: string }).sheet_name]));
    // import_batch_runs is not in the generated types yet, so the read goes through a
    // narrowed client, exactly like the exact_sheets writes above.
    const batchTable = supabaseService as unknown as {
      from: (table: string) => {
        select: (columns: string) => {
          in: (column: string, values: string[]) => {
            order: (column: string, options: { ascending: boolean }) => {
              limit: (count: number) => PromiseLike<{ data: Array<Record<string, unknown>> | null }>;
            };
          };
        };
      };
    };
    const { data: batches } = await batchTable
      .from('import_batch_runs')
      .select('batch_id, sheet_run_id, start_row, end_row, status, rows_inserted, rows_updated, rows_review, rows_unconfirmed')
      .in('sheet_run_id', Array.from(names.keys()))
      .order('start_row', { ascending: true })
      .limit(500);
    return NextResponse.json({
      job,
      batches: (batches || []).map((row) => {
        return {
          batch_id: row.batch_id,
          sheet: names.get(String(row.sheet_run_id)) ?? '',
          start: Number(row.start_row ?? 0),
          end: Number(row.end_row ?? 0),
          status: String(row.status ?? ''),
          inserted: Number(row.rows_inserted ?? 0),
          updated: Number(row.rows_updated ?? 0),
          review: Number(row.rows_review ?? 0),
          unconfirmed: Number(row.rows_unconfirmed ?? 0),
        };
      }),
    });
  }

  if (params.get('unfinished')) {
    const accountCode = params.get('company_account');
    const { data: accounts } = await supabaseService
      .from('company_accounts')
      .select('id, account_code');
    const accountId = (accounts || []).find((a) => (a as { account_code?: string }).account_code === accountCode)?.id ?? null;
    let jobQuery = supabaseService
      .from('import_jobs')
      .select('id, file_name, status, started_at, account_id')
      // a failed job is offered too: the retry route turns its failed sheets back into work
      .in('status', ['pending', 'processing', 'failed'])
      .order('started_at', { ascending: false })
      .limit(10);
    if (accountId !== null) jobQuery = jobQuery.eq('account_id', accountId);
    const { data: jobs } = await jobQuery;
    const out: Array<{ job_id: string; file_name: string; started_at: string | null; sheets: Array<Record<string, unknown>> }> = [];
    for (const job of jobs || []) {
      const { data: sheets } = await supabaseService
        .from('import_sheet_runs')
        .select('id, sheet_name, sheet_index, next_row, total_rows, status')
        .eq('job_id', (job as { id: string }).id)
        .in('status', ['pending', 'processing', 'ready', 'paused', 'failed'])
        .order('sheet_index');
      if (sheets && sheets.length > 0) {
        out.push({
          job_id: (job as { id: string }).id,
          file_name: (job as { file_name?: string }).file_name ?? '',
          started_at: (job as { started_at?: string | null }).started_at ?? null,
          sheets,
        });
      }
    }
    return NextResponse.json({ jobs: out });
  }
  const jobId = params.get('job_id');
  if (!jobId) return NextResponse.json({ error: 'job_id مطلوب' }, { status: 400 });
  const { data: job } = await supabaseService.from('import_jobs').select('*').eq('id', jobId).single();
  if (!job) return NextResponse.json({ error: 'العملية غير موجودة' }, { status: 404 });
  const { data: sheets } = await supabaseService
    .from('import_sheet_runs')
    .select('*')
    .eq('job_id', jobId)
    .order('sheet_index');
  return NextResponse.json({ job, sheets: sheets || [], batch_rows: IMPORT_BATCH_ROWS });
}
