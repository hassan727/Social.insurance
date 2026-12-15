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
    const { source_type, period_year, period_month, account_id, company_account, confirm } = body as {
      account_id?: number | string;
      company_account?: string;
      confirm?: string;
      source_type: string;
      period_year: number;
      period_month: number;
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
    const { error: recordsDeleteError, count: deletedCount } = await supabaseService
      .from(targetTable as 'monthly_payroll_records')
      .delete({ count: 'exact' })
      .eq('period_year', period_year)
      .eq('period_month', period_month)
      .eq('account_id', accountId);

    if (recordsDeleteError) {
      throw new Error(
        `فشل حذف سجلات ${targetTable}: ${recordsDeleteError.message}`
      );
    }

    // 2. Delete import log entries for this sheet
    const { error: logDeleteError } = await supabaseService
      .from('import_logs')
      .delete()
      .eq('source_type', source_type)
      .eq('period_year', period_year)
      .eq('period_month', period_month)
      .eq('account_id', accountId);

    if (logDeleteError) {
      throw new Error(`فشل حذف سجلات سجل الاستيراد: ${logDeleteError.message}`);
    }

    const monthNames: Record<number, string> = {
      1: 'يناير', 2: 'فبراير', 3: 'مارس', 4: 'أبريل', 5: 'مايو', 6: 'يونيو',
      7: 'يوليو', 8: 'أغسطس', 9: 'سبتمبر', 10: 'أكتوبر', 11: 'نوفمبر', 12: 'ديسمبر',
    };
    const sheetLabel = source_type === 'monthly_payroll' ? 'مرتبات' : 'تأمينات';

    return NextResponse.json({
      success: true,
      deletedRecords: deletedCount ?? 0,
      message: `تم حذف ورقة ${sheetLabel} شهر ${monthNames[period_month] || period_month} ${period_year} بنجاح. (${deletedCount ?? 0} سجل محذوف)`,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء الحذف';
    console.error('DELETE /api/import/delete error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
