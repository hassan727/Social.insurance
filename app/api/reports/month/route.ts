import { NextResponse } from 'next/server';
import { loadMonthlyStatement } from '@/lib/reports/monthlyStatement';

/**
 * GET /api/reports/month?account=<id>&year=<yyyy>&month=<1-12>
 *
 * One month, one account, built from the database. The account is required: a
 * request without it is refused rather than answered from every company at once.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const accountId = searchParams.get('account');
    const year = searchParams.get('year') ? Number(searchParams.get('year')) : null;
    const month = searchParams.get('month') ? Number(searchParams.get('month')) : null;
    const result = await loadMonthlyStatement({ accountId, year, month });
    return NextResponse.json(result);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'خطأ غير معروف';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
