import { NextRequest, NextResponse } from 'next/server';
import { isReadOnlyRebuildEnvironment } from '@/lib/rebuild/runtimePolicy';
import { commitImportBatch } from '@/lib/rebuild/identityReviewService';

export const dynamic = 'force-dynamic';

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (isReadOnlyRebuildEnvironment()) {
    return NextResponse.json({ ok: false, error: 'اعتماد الدفعات متوقف في نسخة المعاينة.' }, { status: 403 });
  }

  try {
    const { id } = await context.params;
    const result = await commitImportBatch(id);
    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    const messages: Record<string, string> = {
      IMPORT_BATCH_NOT_FOUND: 'دفعة الاستيراد غير موجودة.',
      IMPORT_BATCH_NOT_REVIEWABLE: 'حالة الدفعة لا تسمح بالاعتماد أو تم اعتمادها مسبقًا.',
      SOURCE_NOT_SUPPORTED_FOR_EMPLOYEE_COMMIT: 'هذا المصدر غير مخصص لاعتماد بيانات الموظفين في هذه المرحلة.',
      IMPORT_ACCOUNT_NOT_FOUND: 'حساب الشركة المحدد غير موجود أو غير نشط.',
    };
    if (messages[code]) {
      return NextResponse.json({ ok: false, error: messages[code] }, { status: 400 });
    }
    console.error('[rebuild.commit-import-batch]', error);
    return NextResponse.json({ ok: false, error: 'تعذر اعتماد الدفعة وحفظها؛ لم يتم اعتماد أي جزء منها.' }, { status: 500 });
  }
}
