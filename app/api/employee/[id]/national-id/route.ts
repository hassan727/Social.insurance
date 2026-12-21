import { NextRequest, NextResponse } from 'next/server';
import { changeEmployeeNationalId, restoreEmployeeNationalId } from '@/lib/effectiveFields';
import { approveIdentityWrite } from '@/lib/identity/writeGate';

/**
 * /api/employee/[id]/national-id
 *
 * The national id is the person's identity, so it does not go through the
 * ordinary manual-edit route. The seven controls live in the database function
 * `change_employee_national_id` (20261215000013):
 *
 *   1. exactly 14 digits, as text (Arabic-Indic digits read as digits),
 *   2. the conflict is checked before anything is saved and the error names the
 *      employee who already holds the number,
 *   3. an explicit confirmation is required (`confirmed: true`),
 *   4. the old value, the new value, who and why are audited in
 *      employee_national_id_changes and employee_history,
 *   5. the response carries the link counts before and after, and how many
 *      source rows still point at the old number,
 *   6. the change can be rolled back by its change id,
 *   7. employees_master.id never changes — only the number.
 *
 * POST { new_national_id, reason, confirmed, confirmed_by }
 * PUT  { change_id, confirmed_by }   — rollback of that one change
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    // One gate for every write of an identity (lib/identity/writeGate.ts): the
    // number must be complete and hold together before the database function runs.
    const approved = approveIdentityWrite({
      route: 'app/api/employee/[id]/national-id',
      nationalId: String(body?.new_national_id ?? ''),
      requireNationalId: true,
    });
    if (!approved.ok) {
      return NextResponse.json({ success: false, error: approved.code, message: approved.reason }, { status: 400 });
    }
    const res = await changeEmployeeNationalId({
      employeeId: id,
      newNationalId: String(approved.nationalId),
      by: String(body?.confirmed_by || 'بطاقة الموظف'),
      reason: String(body?.reason ?? ''),
      confirmed: body?.confirmed === true,
    });
    if (!res.success) {
      return NextResponse.json({ ...res, success: false }, { status: 400 });
    }
    return NextResponse.json({ ...res, success: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await params;
    const body = await request.json().catch(() => ({}));
    const changeId = String(body?.change_id ?? '').trim();
    if (!changeId) return NextResponse.json({ success: false, error: 'change_id_required' }, { status: 400 });
    const res = await restoreEmployeeNationalId({
      changeId,
      by: String(body?.confirmed_by || 'بطاقة الموظف'),
    });
    if (!res.success) {
      return NextResponse.json({ ...res, success: false }, { status: 400 });
    }
    return NextResponse.json({ ...res, success: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
