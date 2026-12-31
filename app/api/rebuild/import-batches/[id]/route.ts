import { NextRequest, NextResponse } from 'next/server';
import { getImportBatchDetails } from '@/lib/rebuild/importBatchQuery';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const page = Math.max(1, Number(request.nextUrl.searchParams.get('page') ?? 1) || 1);
    const pageSize = 100;
    const data = await getImportBatchDetails(id, page, pageSize);
    if (!data) return NextResponse.json({ ok: false, error: 'دفعة الاستيراد غير موجودة.' }, { status: 404 });
    return NextResponse.json({ ok: true, data });
  } catch (error) {
    console.error('[rebuild.import-batch-detail]', error);
    return NextResponse.json({ ok: false, error: 'تعذر تحميل تفاصيل الدفعة.' }, { status: 500 });
  }
}
