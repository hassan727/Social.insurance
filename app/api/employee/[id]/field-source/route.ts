import { NextRequest, NextResponse } from 'next/server';
import { getEffectiveFields } from '@/lib/effectiveFields';

/**
 * /api/employee/[id]/field-source
 *
 *   GET    the effective value of every field, with its source and whether it
 *          is a manual edit (the card's labels read this). `?scope_type=form
 *          &scope_id=...` reads the card as that form/account/document sees it,
 *          so an edit made on one form does not show on another.
 *   POST   { field, value, note?, scope_type?, scope_id?, reason? } — a manual
 *          edit of one field. It beats every later sheet value until it is
 *          cancelled (Hassan, 2026-12-15). A field with no master column is
 *          stored in the override layer only and overlaid here; an edit scoped
 *          to one form never writes the master.
 *   DELETE { field } — the one cancel action: drop the manual edit of that
 *          field in that scope and go back to the last imported value of the
 *          scoped source row.
 *
 * The national id does not come through here: it has its own guarded route
 * (/api/employee/[id]/national-id) with the seven controls.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const fields = await getEffectiveFields(id, {
      type: searchParams.get('scope_type'),
      id: searchParams.get('scope_id'),
    });
    return NextResponse.json({ success: true, fields });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const field = String(body?.field ?? '').trim();
    const value = String(body?.value ?? '').trim();
    if (!field) return NextResponse.json({ error: 'field_required' }, { status: 400 });
    if (!value) return NextResponse.json({ error: 'value_required' }, { status: 400 });

    // Loaded lazily so the module graph stays the same for readers of this route.
    const { setManualOverride } = await import('@/lib/effectiveFields');
    const res = await setManualOverride({
      employeeId: id,
      field,
      value,
      by: String(body?.confirmed_by || 'بطاقة الموظف'),
      note: body?.note ? String(body.note) : null,
      scopeType: body?.scope_type ? String(body.scope_type) : null,
      scopeId: body?.scope_id ? String(body.scope_id) : null,
      reason: body?.reason ? String(body.reason) : null,
    });
    if (!res.success) {
      return NextResponse.json({ error: res.error || 'override_failed', result: res }, { status: 400 });
    }
    const fields = await getEffectiveFields(id, {
      type: body?.scope_type ? String(body.scope_type) : null,
      id: body?.scope_id ? String(body.scope_id) : null,
    });
    return NextResponse.json({ success: true, result: res, fields });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const field = String(searchParams.get('field') ?? '').trim();
    if (!field) return NextResponse.json({ error: 'field_required' }, { status: 400 });

    const { cancelManualOverride } = await import('@/lib/effectiveFields');
    const res = await cancelManualOverride({
      employeeId: id,
      field,
      by: String(searchParams.get('confirmed_by') || 'بطاقة الموظف'),
      scopeType: searchParams.get('scope_type'),
      scopeId: searchParams.get('scope_id'),
    });
    if (!res.success) {
      return NextResponse.json({ error: res.error || 'cancel_failed', result: res }, { status: 400 });
    }
    const fields = await getEffectiveFields(id, {
      type: searchParams.get('scope_type'),
      id: searchParams.get('scope_id'),
    });
    return NextResponse.json({ success: true, result: res, fields });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
