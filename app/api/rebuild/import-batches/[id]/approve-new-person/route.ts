import { NextRequest, NextResponse } from 'next/server';
import { isReadOnlyRebuildEnvironment } from '@/lib/rebuild/runtimePolicy';
import { approveImportNewPerson } from '@/lib/rebuild/identityReviewService';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (isReadOnlyRebuildEnvironment()) {
    return NextResponse.json({ ok: false, error: 'اعتماد الموظف الجديد متوقف في نسخة المعاينة.' }, { status: 403 });
  }

  try {
    const { id } = await context.params;
    const body = await request.json() as { rowId?: unknown };
    if (typeof body?.rowId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.rowId)) {
      return NextResponse.json({ ok: false, error: 'معرّف صف الموظف غير صحيح.' }, { status: 400 });
    }
    const result = await approveImportNewPerson(id, body.rowId);
    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    const messages: Record<string, string> = {
      IMPORT_BATCH_NOT_FOUND: 'دفعة الاستيراد غير موجودة.',
      IMPORT_BATCH_NOT_REVIEWABLE: 'حالة الدفعة لا تسمح بالاعتماد.',
      IMPORT_ROW_NOT_FOUND: 'صف الموظف غير موجود في هذه الدفعة.',
      IMPORT_ROW_NOT_NEW_PERSON: 'هذا الصف ليس موظفًا جديدًا ينتظر الاعتماد.',
      IMPORT_ROW_NOT_AWAITING_APPROVAL: 'حالة الصف لا تسمح بالاعتماد الفردي.',
      IMPORT_ROW_NATIONAL_ID_INVALID: 'لا يمكن اعتماد موظف جديد دون رقم قومي صحيح من 14 رقمًا.',
      INVALID_APPROVAL_ACTOR: 'بيانات سجل الاعتماد غير صحيحة.',
      INVALID_IMPORT_APPROVAL_RPC_RESPONSE: 'تعذر تأكيد نتيجة الاعتماد الفردي.',
    };
    if (messages[code]) {
      return NextResponse.json({ ok: false, error: messages[code] }, { status: 400 });
    }
    console.error('[rebuild.approve-new-person]', error);
    return NextResponse.json({ ok: false, error: 'تعذر اعتماد الموظف الجديد.' }, { status: 500 });
  }
}
