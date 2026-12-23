import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { accountIdOfText } from '@/lib/accountIdResolver';

/**
 * DELETE /api/import/delete
 * Body: { source_type: 'monthly_payroll' | 'monthly_insurance', period_year: number, period_month: number }
 *
 * Deletes all records and import log entries for the specified sheet type and month.
 * This is a hard delete with no recovery — the user must confirm before calling.
 */
export async function DELETE(request: Request) {
  try {
    // This wipes a whole month of payroll or insurance: only inside one named
    // account (the same period exists in both companies) and only with an explicit
    // confirmation, so it can never run as a bare request.
    const body = await request.json();
    const { source_type, period_year, period_month, account_id, company_account, confirm, logs_only, keep_latest } = body as {
      account_id?: number | string;
      company_account?: string;
      confirm?: string;
      source_type: string;
      period_year: number;
      period_month: number;
      /** clean only the import-log rows (the month's data stays as it is) */
      logs_only?: boolean;
      /** keep the newest log row — the one the stored rows came from — and drop the older ones */
      keep_latest?: boolean;
    };

    if (!source_type || !period_year || !period_month) {
      return NextResponse.json(
        { error: 'يجب تحديد نوع الورقة (source_type) والسنة (period_year) والشهر (period_month)' },
        { status: 400 }
      );
    }

    // The screen sends the account it has selected («E.G» / «m.g»); a numeric id is
    // accepted too. Either way it has to name exactly one company.
    const accountId = Number.isInteger(Number(account_id)) && Number(account_id) > 0
      ? Number(account_id)
      : await accountIdOfText(company_account);
    if (accountId === null || accountId <= 0) {
      return NextResponse.json(
        { error: 'لازم تحدد الـ Account: نفس الشهر موجود في الشركتين، والحذف من غير حساب بيمسح الاتنين' },
        { status: 400 }
      );
    }

    if (confirm !== 'DELETE-MONTH') {
      return NextResponse.json(
        { error: 'تأكيد الحذف مطلوب: أرسل confirm=DELETE-MONTH مع الشهر والحساب', code: 'CONFIRM_REQUIRED' },
        { status: 400 }
      );
    }

    if (source_type !== 'monthly_payroll' && source_type !== 'monthly_insurance') {
      return NextResponse.json(
        { error: 'نوع الورقة غير مدعوم للحذف. يُسمح فقط بـ monthly_payroll أو monthly_insurance' },
        { status: 400 }
      );
    }

    const targetTable =
      source_type === 'monthly_payroll' ? 'monthly_payroll_records' : 'monthly_insurance_records';

    // 1. Delete all records from the data table
    // Deleted in small batches by id (2026-12-23): one delete over thousands of rows
    // hits the statement timeout, and the month then fails with its rows already gone.
    // Ids first, short deletes after: every step stays well inside the timeout.
    const BATCH = 400;
    const deleteByIds = async (table: 'monthly_payroll_records' | 'monthly_insurance_records' | 'import_logs', ids: string[]) => {
      for (let i = 0; i < ids.length; i += BATCH) {
        const chunk = ids.slice(i, i + BATCH);
        const { error } = await supabaseService.from(table).delete().in('id', chunk);
        if (error) throw new Error(`فشل حذف ${table}: ${error.message}`);
      }
    };

    let deletedCount = 0;
    if (!logs_only) {
      for (let round = 0; round < 200; round++) {
        const { data: ids, error: idError } = await supabaseService
          .from(targetTable as 'monthly_payroll_records')
          .select('id')
          .eq('period_year', period_year)
          .eq('period_month', period_month)
          .eq('account_id', accountId)
          .limit(BATCH * 4);
        if (idError) throw new Error(`فشل قراءة سجلات ${targetTable}: ${idError.message}`);
        const list = (ids ?? []).map((r) => String((r as { id: string }).id));
        if (list.length === 0) break;
        await deleteByIds(targetTable as 'monthly_payroll_records', list);
        deletedCount += list.length;
        // The database answers at most 1,000 rows per read whatever the limit asks
        // for, so a short page is NOT the end of the month: only an empty page is
        // (2026-12-23 — a short page used to leave 4,780 rows behind).
      }
    }

    // 2. Delete import log entries for this sheet. Same batching, and the newest row
    // can be kept: it is the one the stored month came from.
    const { data: logRows, error: logReadError } = await supabaseService
      .from('import_logs')
      .select('id, created_at')
      .eq('source_type', source_type)
      .eq('period_year', period_year)
      .eq('period_month', period_month)
      .eq('account_id', accountId)
      .order('created_at', { ascending: false });
    if (logReadError) throw new Error(`فشل قراءة سجل الاستيراد: ${logReadError.message}`);
    const logIds = (logRows ?? []).map((r) => String((r as { id: string }).id));
    const logsToDelete = keep_latest ? logIds.slice(1) : logIds;
    // The month's rows are already gone at this point. A log row that cannot be
    // deleted (its delete times out on this database, 2026-12-23) must not turn a
    // finished deletion into a failure: it is reported, with its ids, and the
    // caller sees exactly what is left.
    let logCleanupFailed = false;
    let logCleanupError: string | null = null;
    try {
      await deleteByIds('import_logs', logsToDelete);
    } catch (err: unknown) {
      logCleanupFailed = true;
      logCleanupError = err instanceof Error ? err.message : String(err);
    }
    const deletedLogs = logCleanupFailed ? 0 : logsToDelete.length;

    const monthNames: Record<number, string> = {
      1: 'يناير', 2: 'فبراير', 3: 'مارس', 4: 'أبريل', 5: 'مايو', 6: 'يونيو',
      7: 'يوليو', 8: 'أغسطس', 9: 'سبتمبر', 10: 'أكتوبر', 11: 'نوفمبر', 12: 'ديسمبر',
    };
    const sheetLabel = source_type === 'monthly_payroll' ? 'مرتبات' : 'تأمينات';

    return NextResponse.json({
      success: true,
      deletedRecords: deletedCount,
      deletedLogs,
      keptLatestLog: keep_latest === true,
      logCleanupFailed,
      logCleanupError,
      logRowsLeft: logCleanupFailed ? logsToDelete : [],
      message: logs_only
        ? `تم تنظيف سجل الاستيراد لشهر ${monthNames[period_month] || period_month} ${period_year}: ${deletedLogs} سطر محذوف${keep_latest ? ' مع الإبقاء على الأحدث' : ''}`
        : `تم حذف ورقة ${sheetLabel} شهر ${monthNames[period_month] || period_month} ${period_year} بنجاح. (${deletedCount} سجل محذوف)`,
      warning: logCleanupFailed
        ? `الصفوف اتحذفت، لكن سطور سجل الاستيراد (${logsToDelete.length}) ما اتحذفتش: ${logCleanupError}`
        : undefined,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء الحذف';
    console.error('DELETE /api/import/delete error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
