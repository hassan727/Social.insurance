import { NextRequest, NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { findInsuranceNumberConflicts, invalidateInsuranceNumberConflicts } from '@/lib/insuranceNumberConflicts';

/**
 * GET /api/conflicts/insurance-numbers
 * The people whose sources disagree about the insurance number, each value with
 * the places it came from and the value that repeats most.
 *
 * POST /api/conflicts/insurance-numbers
 * Saves the chosen value into the master row of that national id.
 */

const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');

// The first read after a deploy walks every invoice month and every tab: give it
// room instead of being cut off mid-scan.
export const maxDuration = 60;

export async function GET() {
  try {
    const { conflicts, scanned, at } = await findInsuranceNumberConflicts();
    return NextResponse.json({
      success: true,
      generatedAt: new Date(at).toISOString(),
      scanned,
      counts: {
        total: conflicts.length,
        withWinner: conflicts.filter((c) => c.winner).length,
        withoutWinner: conflicts.filter((c) => !c.winner).length,
      },
      conflicts,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'تعذر فحص أرقام التأمين';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const nid = digits(body.nationalId);
    const value = digits(body.value).replace(/^0+/, '');

    if (nid.length !== 14) return NextResponse.json({ success: false, error: 'الرقم القومي لازم يكون 14 رقم' }, { status: 400 });
    if (value.length < 5 || value.length > 12) {
      return NextResponse.json({ success: false, error: 'رقم التأمين لازم يكون أرقامًا فقط' }, { status: 400 });
    }

    const { data: rows, error } = await supabaseService
      .from('employees_master')
      .select('id, employee_name, insurance_number, account_id')
      .eq('national_id', nid)
      .in('account_id', [1, 2])
      .limit(1);
    if (error) throw new Error(error.message);
    const emp = rows && rows[0] ? rows[0] : null;
    if (!emp) return NextResponse.json({ success: false, error: 'لا يوجد السجل الأساسي للموظف بهذا الرقم القومي' }, { status: 404 });

    const { data: other } = await supabaseService
      .from('employees_master')
      .select('id, employee_name')
      .eq('insurance_number', value)
      .neq('id', emp.id)
      .in('account_id', [1, 2])
      .limit(1);
    if (other && other.length > 0 && body.confirm !== true) {
      return NextResponse.json(
        { success: false, error: `الرقم ${value} مسجل بالفعل للموظف ${String((other[0] as { employee_name?: string }).employee_name ?? '')}` },
        { status: 409 }
      );
    }

    const before = String(emp.insurance_number ?? '');
    const { error: updateError } = await supabaseService
      .from('employees_master')
      .update({ insurance_number: value })
      .eq('id', emp.id);
    if (updateError) throw new Error(updateError.message);

    invalidateInsuranceNumberConflicts();

    return NextResponse.json({
      success: true,
      saved: { nationalId: nid, employeeId: emp.id, employeeName: emp.employee_name, before, after: value },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'تعذر حفظ رقم التأمين';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
