import { NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { importMultiSheetExcel } from '@/lib/smartImportService';
import { supabaseService } from '@/lib/supabaseServer';
import { resolveAccountId } from '@/lib/accountResolver';
import { readUploadedFile } from '@/lib/uploadedFile';
import { validateOverrides } from '@/lib/smartImportAnalysis';

export const maxDuration = 300; // 5 minutes for large imports

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const hasFile = !!formData.get('file') || !!formData.get('storage_path');
    const fileName = String(formData.get('file_name') || (formData.get('file') as File | null)?.name || 'file.xlsx');
    const rawAccount = (formData.get('company_account') as string | null) || '';
    const selectedSheetsStr = formData.get('selected_sheets') as string | null;

    if (!hasFile) {
      return NextResponse.json({ error: 'الملف مطلوب' }, { status: 400 });
    }

    // Explicit validated account context is mandatory — no Egypt Gas default,
    // no name-prefix guessing. The resolved id is threaded through the import
    // so every monthly bridge row is stamped with it.
    if (!rawAccount.trim()) {
      return NextResponse.json({ error: 'يجب اختيار Account صراحةً قبل الاستيراد — لا يوجد Account افتراضي' }, { status: 400 });
    }
    const accountId = await resolveAccountId(rawAccount);
    if (accountId === null) {
      return NextResponse.json({ error: 'Account المحدد غير معروف. أضفه أولًا في الـ Accounts أو راجع الإدخال — لا يوجد افتراض تلقائي.' }, { status: 400 });
    }
    const { data: accountRow } = await supabaseService
      .from('company_accounts')
      .select('account_code, aliases')
      .eq('id', accountId)
      .single();
    // Canonical stored form for company_account text: the dotted alias used
    // across existing rows (e.g. E.G / M.G), falling back to the code.
    const companyAccount =
      (accountRow?.aliases || []).find((a: string) => /^[A-Za-z]\.[A-Za-z]/.test(a.trim())) ||
      accountRow?.account_code ||
      rawAccount.trim();

    if (!selectedSheetsStr) {
      return NextResponse.json({ error: 'يجب اختيار ورقة واحدة على الأقل' }, { status: 400 });
    }

    const selectedSheets = JSON.parse(selectedSheetsStr) as string[];
    if (!Array.isArray(selectedSheets) || selectedSheets.length === 0) {
      return NextResponse.json({ error: 'يجب اختيار ورقة واحدة على الأقل' }, { status: 400 });
    }

    // Read Excel file
    const up = await readUploadedFile(formData);
    if ('error' in up) return NextResponse.json({ error: up.error }, { status: up.status });
    const buffer = up.buffer;

    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, cellText: true, raw: false });
    } catch {
      return NextResponse.json({ error: 'تعذر قراءة ملف Excel' }, { status: 400 });
    }

    // Verify all selected sheets exist
    for (const sheetName of selectedSheets) {
      if (!workbook.Sheets[sheetName]) {
        return NextResponse.json(
          { error: `الورقة "${sheetName}" غير موجودة في الملف` },
          { status: 400 }
        );
      }
    }

    // User-approved accounts for blank/unknown company cells. Re-verified here with the same fixed rule.
    let overrides: Map<string, number> | undefined;
    const rejectedApprovals: { national_id: string; reason: string }[] = [];
    const rawOverrides = formData.get('account_overrides');
    if (rawOverrides) {
      let wanted: { national_id: string; account_id: number; manual?: boolean }[] = [];
      try { wanted = JSON.parse(String(rawOverrides)); } catch { return NextResponse.json({ error: 'صيغة اعتماد الـ Accounts غير صحيحة' }, { status: 400 }); }
      if (Array.isArray(wanted) && wanted.length > 0) {
        const v = await validateOverrides(workbook, accountId, wanted.filter((w) => /^\d{14}$/.test(String(w?.national_id)) && Number.isInteger(w?.account_id)));
        overrides = v.ok;
        rejectedApprovals.push(...v.rejected);
      }
    }

    // Execute import
    const results = await importMultiSheetExcel(
      companyAccount,
      workbook,
      selectedSheets,
      fileName,
      accountId,
      overrides
    );

    // Calculate summary
    const summary = {
      total_sheets_imported: selectedSheets.length,
      total_new_employees: 0,
      total_updated_employees: 0,
      total_skipped_rows: 0,
      total_errors: 0,
      total_cross_account_conflicts: 0,
      sheets_success: 0,
      sheets_failed: 0,
    };

    for (const result of Object.values(results)) {
      summary.total_new_employees += result.new_employees;
      summary.total_updated_employees += result.updated_employees;
      summary.total_skipped_rows += result.skipped_rows;
      summary.total_errors += result.errors.length;
      summary.total_cross_account_conflicts += result.cross_account_conflicts?.length ?? 0;
      if (result.success) {
        summary.sheets_success++;
      } else {
        summary.sheets_failed++;
      }
    }

    return NextResponse.json({
      success: summary.sheets_failed === 0,
      message:
        summary.sheets_failed === 0
          ? `تم استيراد ${summary.total_sheets_imported} ورقة بنجاح: ${summary.total_new_employees} موظف جديد، ${summary.total_updated_employees} موظف محدث`
          : `تم استيراد ${summary.sheets_success} ورقة بنجاح، ${summary.sheets_failed} ورقة فشلت`,
      summary,
      approvals_applied: overrides?.size ?? 0,
      approvals_rejected: rejectedApprovals,
      detailed_results: results,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ أثناء الاستيراد';
    console.error('Smart import error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
