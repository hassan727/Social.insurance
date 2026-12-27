import { NextResponse } from 'next/server';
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
    for (const [index, sheetName] of selectedSheets.entries()) {
      // The tab's own log row, exactly as the old path wrote it, so every existing
      // screen keeps reading the same record.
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
        })
        .select('*')
        .single();
      if (runError || !run) {
        return NextResponse.json({ error: `تعذر إنشاء مهمة الورقة: ${runError?.message || ''}` }, { status: 500 });
      }
      // The exact copy of this tab, as its own immutable version for this run.
      // The header row and the column count come from the file itself: a sheet we
      // cannot measure is refused rather than stored with an invented shape.
      const worksheet = read.workbook.Sheets[sheetName];
      const grid = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
        header: 1, raw: false, defval: '', blankrows: true,
      });
      const headerRow = findHeaderRowIndex(grid);
      const ncols = grid.reduce((max, row) => Math.max(max, row.length), 0);
      if (ncols === 0) {
        await supabaseService.from('import_jobs').update({ status: 'failed', error_message: `الورقة "${sheetName}" ليس فيها أعمدة` }).eq('id', job.id);
        return NextResponse.json({ error: `الورقة "${sheetName}" ليس فيها أعمدة` }, { status: 400 });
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
      const { error: tabError } = await exactDb
        .from('exact_sheets.src_tab')
        .insert({
          file_id: (fileRow as { id: number }).id,
          tab_name: sheetName,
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
  const jobId = new URL(request.url).searchParams.get('job_id');
  if (!jobId) return NextResponse.json({ error: 'job_id مطلوب' }, { status: 400 });
  const { data: job } = await supabaseService.from('import_jobs').select('*').eq('id', jobId).single();
  if (!job) return NextResponse.json({ error: 'العملية غير موجودة' }, { status: 404 });
  const { data: sheets } = await supabaseService
    .from('import_sheet_runs')
    .select('*')
    .eq('job_id', jobId)
    .order('sheet_index');
  return NextResponse.json({ job, sheets: sheets || [] });
}
