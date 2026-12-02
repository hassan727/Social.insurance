import { NextRequest, NextResponse } from 'next/server';
import { getExactReviewRows } from '@/lib/exactLookup';

// Read-only list of stored sheet rows that are not linked to a person (sheet, tab, row number, cells).
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const limit = Math.min(Number(sp.get('limit') || 200) || 200, 1000);
  const offset = Math.max(Number(sp.get('offset') || 0) || 0, 0);
  const { rows, error } = await getExactReviewRows({ reason: sp.get('reason'), tab: sp.get('tab'), limit, offset });
  if (error) return NextResponse.json({ success: false, error }, { status: 500 });
  return NextResponse.json({ success: true, count: rows.length, rows });
}
