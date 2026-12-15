import { NextRequest, NextResponse } from 'next/server';
import {
  getEffectiveFields,
  setManualOverride,
  cancelManualOverride,
} from '@/lib/effectiveFields';

/**
 * /api/employee/[id]/field-source
 *
 *   GET    the effective value of every field, with its source and whether it
 *          is a manual edit (the card's labels read this).
 *   POST   { field, value, note? } — a manual edit of one field. It beats every
 *          later sheet value until it is cancelled (Hassan, 2026-12-15).
 *   DELETE { field } — the one cancel action: drop the manual edit of that
 *          field and go back to the last imported value.
 *
 * Both writes go through the database functions, which also write the change
 * to employee_history, so nothing here is a second source of truth.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const fields = await getEffectiveFields(id);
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

    const res = await setManualOverride({
      employeeId: id,
      field,
      value,
      by: String(body?.confirmed_by || 'بطاقة الموظف'),
      note: body?.note ? String(body.note) : null,
    });
    if (!res.success) {
      return NextResponse.json({ error: res.error || 'override_failed' }, { status: 400 });
    }
    const fields = await getEffectiveFields(id);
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

    const res = await cancelManualOverride({
      employeeId: id,
      field,
      by: String(searchParams.get('confirmed_by') || 'بطاقة الموظف'),
    });
    if (!res.success) {
      return NextResponse.json({ error: res.error || 'cancel_failed' }, { status: 400 });
    }
    const fields = await getEffectiveFields(id);
    return NextResponse.json({ success: true, result: res, fields });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
