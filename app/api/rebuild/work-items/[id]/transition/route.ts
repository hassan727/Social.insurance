import { NextRequest, NextResponse } from 'next/server';
import { transitionCrmWorkItem } from '@/lib/rebuild/crmWorkService';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const body = await request.json() as Record<string, unknown>;
    if (typeof body.nextStatus !== 'string' || !body.nextStatus.trim() ||
        typeof body.actorLabel !== 'string' || !body.actorLabel.trim()) {
      return NextResponse.json({ ok: false, error: 'الحالة الجديدة واسم المشغل مطلوبان.' }, { status: 400 });
    }
    const data = await transitionCrmWorkItem({
      workItemId: id,
      nextStatus: body.nextStatus,
      actorLabel: body.actorLabel,
      reason: typeof body.reason === 'string' ? body.reason : null,
    });
    return NextResponse.json({ ok: true, data });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'CRM_PREVIEW_READ_ONLY') {
      return NextResponse.json({ ok: false, error: 'تغيير الحالات متوقف في نسخة المعاينة.' }, { status: 403 });
    }
    if (['WORK_ITEM_NOT_FOUND', 'WORKFLOW_VERSION_NOT_FOUND'].includes(code)) {
      return NextResponse.json({ ok: false, error: 'عنصر العمل أو إصدار مساره غير موجود.' }, { status: 404 });
    }
    if (['TRANSITION_NOT_ALLOWED', 'TRANSITION_REASON_REQUIRED', 'WORKFLOW_ALREADY_TERMINAL', 'STATUS_UNCHANGED'].includes(code)) {
      return NextResponse.json({ ok: false, error: 'الانتقال المطلوب غير مسموح وفق مسار العمل.' }, { status: 409 });
    }
    console.error('[rebuild.crm-work-item-transition]', error);
    return NextResponse.json({ ok: false, error: 'تعذر تحديث عنصر العمل.' }, { status: 500 });
  }
}
