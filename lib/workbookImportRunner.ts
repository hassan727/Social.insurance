import 'server-only';
import * as XLSX from 'xlsx';
import { importMultiSheetExcel, type ImportResult } from '@/lib/smartImportService';
import { supabaseService } from '@/lib/supabaseServer';
import { resolveAccountId } from '@/lib/accountResolver';
import { readUploadedFile } from '@/lib/uploadedFile';
import { validateOverrides } from '@/lib/smartImportAnalysis';
import { createDryRunClient, type WriteTally } from '@/lib/dryRunClient';

/**
 * ONE import path for every screen.
 *
 * Both /import and /smart-import hand their request to this function. It reads
 * the workbook, takes EVERY tab in it unless the caller names a subset, stores
 * each tab verbatim, and matches on the 14-digit national id — the same
 * behaviour, one implementation (owner decision, 2026-12-09).
 *
 * `dry_run` (or the legacy `preview`) runs the whole thing against the dry-run
 * client: it reads, classifies, matches and reports counts, and writes zero rows.
 */

export interface ImportRunOutcome {
  status: number;
  payload: Record<string, unknown>;
}

function tabReport(sheetName: string, result: ImportResult) {
  return {
    tab: sheetName,
    rows_read: result.total_rows,
    would_write: result.write_tally ?? null,
    conflicts_written: result.conflicts_written ?? 0,
    incoming_sample: result.incoming_sample ?? null,
    new_employees: result.new_employees,
    updated_employees: result.updated_employees,
    skipped_rows: result.skipped_rows,
    imported_rows: result.imported_rows ?? Math.max(0, result.total_rows - result.skipped_rows),
    partial: result.partial ?? false,
    blank_rows: result.blank_rows ?? 0,
    errors: result.errors,
    warnings: result.warnings ?? null,
    success: result.success,
  };
}

export type TabEvent = NonNullable<import('@/lib/smartImportService').ImportRunOptions['onTab']> extends (e: infer E) => void ? E : never;

export async function runWorkbookImport(formData: FormData, onTab?: (e: TabEvent) => void): Promise<ImportRunOutcome> {
  const hasFile = !!formData.get('file') || !!formData.get('storage_path');
  const fileName = String(formData.get('file_name') || (formData.get('file') as File | null)?.name || 'file.xlsx');
  const rawAccount = (formData.get('company_account') as string | null) || '';
  const selectedSheetsStr = formData.get('selected_sheets') as string | null;
  const dryRun = String(formData.get('dry_run') || '') === 'true' || String(formData.get('preview') || '') === 'true';

  if (!hasFile) return { status: 400, payload: { error: 'الملف مطلوب' } };

  // Explicit validated account context is mandatory — no default, no name-prefix guessing.
  if (!rawAccount.trim()) {
    return { status: 400, payload: { error: 'يجب اختيار الحساب (الشركة) صراحةً قبل الاستيراد — لا يوجد حساب افتراضي' } };
  }
  const accountId = await resolveAccountId(rawAccount);
  if (accountId === null) {
    return { status: 400, payload: { error: 'الحساب المحدد غير معروف. أضفه أولاً في الحسابات أو راجع الإدخال — لا يوجد افتراض تلقائي.' } };
  }
  const { data: accountRow } = await supabaseService
    .from('company_accounts')
    .select('account_code, aliases')
    .eq('id', accountId)
    .single();
  const companyAccount =
    (accountRow?.aliases || []).find((a: string) => /^[A-Za-z]\.[A-Za-z]/.test(a.trim())) ||
    accountRow?.account_code ||
    rawAccount.trim();

  const up = await readUploadedFile(formData);
  if ('error' in up) return { status: up.status, payload: { error: up.error } };

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(up.buffer, { type: 'buffer', cellDates: true, cellText: true, raw: false });
  } catch {
    return { status: 400, payload: { error: 'تعذر قراءة ملف Excel' } };
  }

  // Every tab in the file, unless the caller names a subset.
  let selectedSheets: string[] = workbook.SheetNames;
  if (selectedSheetsStr) {
    const parsed = JSON.parse(selectedSheetsStr) as string[];
    if (Array.isArray(parsed) && parsed.length > 0) selectedSheets = parsed;
  }
  if (selectedSheets.length === 0) return { status: 400, payload: { error: 'الملف لا يحتوي على أي صفحات عمل (Sheets)' } };
  for (const sheetName of selectedSheets) {
    if (!workbook.Sheets[sheetName]) {
      return { status: 400, payload: { error: `الورقة "${sheetName}" غير موجودة في الملف` } };
    }
  }

  let overrides: Map<string, number> | undefined;
  const rejectedApprovals: { national_id: string; reason: string }[] = [];
  const rawOverrides = formData.get('account_overrides');
  if (rawOverrides) {
    let wanted: { national_id: string; account_id: number; manual?: boolean }[] = [];
    try {
      wanted = JSON.parse(String(rawOverrides));
    } catch {
      return { status: 400, payload: { error: 'صيغة اعتماد الحسابات غير صحيحة' } };
    }
    if (Array.isArray(wanted) && wanted.length > 0) {
      const v = await validateOverrides(workbook, accountId, wanted.filter((w) => /^\d{14}$/.test(String(w?.national_id)) && Number.isInteger(w?.account_id)));
      overrides = v.ok;
      rejectedApprovals.push(...v.rejected);
    }
  }

  const tally: WriteTally = {};
  const db = dryRun ? createDryRunClient(tally) : undefined;
  const results = await importMultiSheetExcel(companyAccount, workbook, selectedSheets, fileName, accountId, overrides, { db, dryRun, tally, onTab });

  const summary = {
    total_sheets_imported: selectedSheets.length,
    total_rows_read: 0,
    total_new_employees: 0,
    total_updated_employees: 0,
    total_skipped_rows: 0,
    total_errors: 0,
    total_cross_account_conflicts: 0,
    total_conflicts_written: 0,
    sheets_success: 0,
    sheets_partial: 0,
    sheets_failed: 0,
  };
  for (const result of Object.values(results)) {
    summary.total_rows_read += result.total_rows;
    summary.total_new_employees += result.new_employees;
    summary.total_updated_employees += result.updated_employees;
    summary.total_skipped_rows += result.skipped_rows;
    summary.total_errors += result.errors.length;
    summary.total_cross_account_conflicts += result.cross_account_conflicts?.length ?? 0;
    summary.total_conflicts_written += result.conflicts_written ?? 0;
    if (!result.success) summary.sheets_failed++;
    else if (result.partial) summary.sheets_partial++;
    else summary.sheets_success++;
  }

  const message = dryRun
    ? `تجربة بدون كتابة: ${summary.total_sheets_imported} ورقة، ${summary.total_rows_read} صف مقروء، ${summary.total_new_employees} موظف جديد و${summary.total_updated_employees} تحديث كانوا هيتكتبوا`
    : summary.sheets_failed === 0
      ? `تم استيراد ${summary.total_sheets_imported} ورقة بنجاح: ${summary.total_new_employees} موظف جديد، ${summary.total_updated_employees} موظف محدث${summary.sheets_partial > 0 ? ` — ${summary.sheets_partial} ورقة فيها صفوف متخطاة محفوظة في قائمة المراجعة` : ''}`
      : `تم استيراد ${summary.sheets_success + summary.sheets_partial} ورقة، ${summary.sheets_failed} ورقة لم تستورد صفوفها — راجع تفاصيل كل ورقة`;

  return {
    status: 200,
    payload: {
      success: summary.sheets_failed === 0,
      dry_run: dryRun,
      message,
      summary,
      // Per-tab report: what each tab read and what it wrote (or would write).
      tabs: selectedSheets.map((name) => tabReport(name, results[name])),
      // Whole-file write tally, by table — the proof of what a dry run touched.
      write_tally: dryRun ? tally : undefined,
      approvals_applied: overrides?.size ?? 0,
      approvals_rejected: rejectedApprovals,
      detailed_results: results,
      // The fields /import has always displayed.
      totalRowsRead: summary.total_rows_read,
      rowsAccepted: summary.total_new_employees + summary.total_updated_employees,
      rowsRejected: summary.total_skipped_rows,
      rejectedReasons: Object.values(results).flatMap((r) => r.errors).slice(0, 50),
      counts: {
        rowsRead: summary.total_rows_read,
        newEmployees: summary.total_new_employees,
        updatedEmployees: summary.total_updated_employees,
        skippedRows: summary.total_skipped_rows,
        conflicts: summary.total_conflicts_written,
        wouldWrite: tally,
      },
    },
  };
}
