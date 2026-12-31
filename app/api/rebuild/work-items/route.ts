import { NextRequest, NextResponse } from 'next/server';
import { createCrmWorkItem, listCrmWorkQueue } from '@/lib/rebuild/crmWorkService';
import { isReadOnlyRebuildEnvironment } from '@/lib/rebuild/runtimePolicy';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (isReadOnlyRebuildEnvironment()) {
    return NextResponse.json({ ok: false, error: 'قائمة العمل متوقفة في نسخة المعاينة.' }, { status: 403 });
  }
  try {
    const limit = Number(request.nextUrl.searchParams.get('limit') ?? 200);
    const data = await listCrmWorkQueue({ limit });
    return NextResponse.json({ ok: true, data });
  } catch (error) {
    console.error('[rebuild.crm-work-queue]', error);
    return NextResponse.json({ ok: false, error: 'تعذر تحميل قائمة العمل.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as Record<string, unknown>;
    const requiredStrings = ['kind', 'workflowId', 'title', 'priority', 'actorLabel'];
    if (requiredStrings.some((key) => typeof body[key] !== 'string' || !(body[key] as string).trim())) {
      return NextResponse.json({ ok: false, error: 'بيانات إنشاء المهمة غير مكتملة.' }, { status: 400 });
    }
    if (body.kind !== 'case' && body.kind !== 'task') {
      return NextResponse.json({ ok: false, error: 'نوع عنصر العمل غير صحيح.' }, { status: 400 });
    }
    if (!['low', 'normal', 'high', 'urgent'].includes(body.priority as string)) {
      return NextResponse.json({ ok: false, error: 'الأولوية غير صحيحة.' }, { status: 400 });
    }
    const workflowVersion = Number(body.workflowVersion);
    if (!Number.isInteger(workflowVersion) || workflowVersion < 1) {
      return NextResponse.json({ ok: false, error: 'إصدار مسار العمل غير صحيح.' }, { status: 400 });
    }
    const data = await createCrmWorkItem({
      kind: body.kind,
      workflowId: body.workflowId as string,
      workflowVersion,
      title: body.title as string,
      priority: body.priority as 'low' | 'normal' | 'high' | 'urgent',
      actorLabel: body.actorLabel as string,
      description: typeof body.description === 'string' ? body.description : null,
      employeeId: typeof body.employeeId === 'string' ? body.employeeId : null,
      employeeAccountId: typeof body.employeeAccountId === 'string' ? body.employeeAccountId : null,
      assignedToLabel: typeof body.assignedToLabel === 'string' ? body.assignedToLabel : null,
      dueAt: typeof body.dueAt === 'string' ? body.dueAt : null,
    });
    return NextResponse.json({ ok: true, data }, { status: 201 });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'CRM_PREVIEW_READ_ONLY') {
      return NextResponse.json({ ok: false, error: 'إنشاء عناصر العمل متوقف في نسخة المعاينة.' }, { status: 403 });
    }
    if (['WORKFLOW_NOT_ACTIVE', 'WORKFLOW_INITIAL_STATUS_REQUIRED'].includes(code)) {
      return NextResponse.json({ ok: false, error: 'مسار العمل غير متاح أو غير مكتمل.' }, { status: 409 });
    }
    console.error('[rebuild.crm-work-item-create]', error);
    return NextResponse.json({ ok: false, error: 'تعذر إنشاء عنصر العمل.' }, { status: 500 });
  }
}
