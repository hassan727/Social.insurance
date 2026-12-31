import { NextRequest, NextResponse } from 'next/server';
import { isReadOnlyRebuildEnvironment } from '@/lib/rebuild/runtimePolicy';
import { listCrmWorkflows, publishCrmWorkflow } from '@/lib/rebuild/crmWorkService';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (isReadOnlyRebuildEnvironment()) {
    return NextResponse.json({ ok: false, error: 'إدارة مسارات العمل متوقفة في نسخة المعاينة.' }, { status: 403 });
  }
  try {
    const data = await listCrmWorkflows();
    return NextResponse.json({ ok: true, data });
  } catch (error) {
    console.error('[rebuild.crm-workflows-list]', error);
    return NextResponse.json({ ok: false, error: 'تعذر تحميل مسارات العمل.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (isReadOnlyRebuildEnvironment()) {
    return NextResponse.json({ ok: false, error: 'نشر مسارات العمل متوقف في نسخة المعاينة.' }, { status: 403 });
  }
  try {
    const body = await request.json() as Record<string, unknown>;
    const definition = body.definition as Record<string, unknown> | null;
    if (typeof body.workflowId !== 'string' || !body.workflowId.trim() ||
        typeof body.title !== 'string' || !body.title.trim() ||
        typeof body.actorLabel !== 'string' || !body.actorLabel.trim() ||
        (body.kind !== 'case' && body.kind !== 'task') ||
        !definition || typeof definition !== 'object' ||
        typeof definition.initialStatus !== 'string' ||
        !Array.isArray(definition.statuses) ||
        !Array.isArray(definition.terminalStatuses) ||
        !Array.isArray(definition.reasonRequiredFor) ||
        !definition.transitions || typeof definition.transitions !== 'object' || Array.isArray(definition.transitions)) {
      return NextResponse.json({ ok: false, error: 'تعريف مسار العمل غير مكتمل أو غير صحيح.' }, { status: 400 });
    }
    const data = await publishCrmWorkflow({
      workflowId: body.workflowId,
      kind: body.kind,
      title: body.title,
      actorLabel: body.actorLabel,
      definition: {
        initialStatus: definition.initialStatus,
        statuses: definition.statuses as Array<{ key: string; label: string; terminal?: boolean }>,
        terminalStatuses: definition.terminalStatuses as string[],
        reasonRequiredFor: definition.reasonRequiredFor as string[],
        transitions: definition.transitions as Record<string, string[]>,
      },
    });
    return NextResponse.json({ ok: true, data }, { status: 201 });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'CRM_PREVIEW_READ_ONLY') {
      return NextResponse.json({ ok: false, error: 'نشر مسارات العمل متوقف في نسخة المعاينة.' }, { status: 403 });
    }
    if (code.startsWith('WORKFLOW_DEFINITION_INVALID')) {
      return NextResponse.json({ ok: false, error: 'تعريف المسار يحتوي على حالات أو انتقالات غير صحيحة.', details: code }, { status: 400 });
    }
    console.error('[rebuild.crm-workflow-publish]', error);
    return NextResponse.json({ ok: false, error: 'تعذر نشر إصدار مسار العمل.' }, { status: 500 });
  }
}
