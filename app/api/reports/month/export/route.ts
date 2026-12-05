import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { loadMonthlyStatement } from '@/lib/reports/monthlyStatement';
import { buildStatementWorkbook, statementFileName } from '@/lib/reports/exportStatement';

/**
 * GET /api/reports/month/export?account=<id>&year=<yyyy>&month=<1-12>
 *
 * The same month the screen shows, as an Excel file. The account is required.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const account = searchParams.get('account');
    const year = searchParams.get('year') ? Number(searchParams.get('year')) : null;
    const month = searchParams.get('month') ? Number(searchParams.get('month')) : null;

    const result = await loadMonthlyStatement({ accountId: account, year, month });

    const { data: accountRow } = await supabaseService
      .from('company_accounts')
      .select('account_code, account_name')
      .eq('id', result.accountId)
      .single();
    const label = accountRow?.account_code || `#${result.accountId}`;

    const buffer = buildStatementWorkbook({
      accountLabel: label,
      period: result.period,
      rules: result.rules,
      rows: result.rows,
      summary: result.summary,
    });

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(statementFileName(label, result.period))}"`,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'خطأ غير معروف';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
