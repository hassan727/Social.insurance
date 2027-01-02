import { NextRequest, NextResponse } from 'next/server';
import { isReadOnlyRebuildEnvironment } from '@/lib/rebuild/runtimePolicy';
import { resolveImportBatchIdentities } from '@/lib/rebuild/identityReviewService';

export const dynamic = 'force-dynamic';

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (isReadOnlyRebuildEnvironment()) {
    return NextResponse.json({ ok: false, error: 'مراجعة الهويات متوقفة في نسخة المعاينة.' }, { status: 403 });
  }

  try {
    const { id } = await context.params;
    const result = await resolveImportBatchIdentities(id);
    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    const messages: Record<string, string> = {
      IMPORT_BATCH_NOT_FOUND: 'دفعة الاستيراد غير موجودة.',
      IMPORT_BATCH_NOT_REVIEWABLE: 'حالة الدفعة لا تسمح بمراجعة الهوية.',
      IMPORT_BATCH_HAS_APPROVED_NEW_PEOPLE: 'تم اعتماد موظف جديد بالفعل؛ لا يمكن إعادة فحص هويات الدفعة حتى لا تضيع الموافقات الفردية.',
      IMPORT_BATCH_EMPTY: 'دفعة الاستيراد لا تحتوي على صفوف.',
      SOURCE_NOT_IMPORTABLE: 'المصدر غير مفعّل للمراجعة.',
    };
    if (messages[code]) {
      return NextResponse.json({ ok: false, error: messages[code] }, { status: 400 });
    }
    console.error('[rebuild.resolve-identities]', error);
    return NextResponse.json({ ok: false, error: 'تعذر فحص هوية صفوف الدفعة.' }, { status: 500 });
  }
}
