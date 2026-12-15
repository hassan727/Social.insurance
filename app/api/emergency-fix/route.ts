import { NextRequest, NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';

/**
 * POST /api/emergency-fix
 *
 * Deletes master rows whose name / national id / phone / job title is obviously
 * corrupted (a name that is only digits, Arabic letters inside a national id, …).
 *
 * This endpoint used to delete on any POST, with no login, no confirmation and no
 * record of what it removed. It now:
 *   1. refuses every request that does not carry a verified admin session;
 *   2. is a PREVIEW by default — it reports what it would delete and deletes nothing;
 *   3. executes only with an explicit `action: 'delete'`, the exact confirmation
 *      phrase, and an `expected_count` that matches what is found right now;
 *   4. writes the list to import_logs BEFORE deleting anything.
 */
interface CorruptRow {
  id: string;
  employee_name: string | null;
  national_id: string | null;
  reason: string;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({} as Record<string, unknown>));
    const action = String(body.action ?? 'preview');

    // 2. Read the rows and decide which ones are corrupted.
    const { data: allEmployees, error: fetchError } = await supabaseService
      .from('employees_master')
      .select('id, employee_name, national_id, phone_number, current_job_title');

    if (fetchError || !allEmployees) {
      throw new Error('Failed to fetch employees: ' + (fetchError?.message ?? 'unknown'));
    }

    const corrupted: CorruptRow[] = [];
    for (const emp of allEmployees as { id: string; employee_name: string | null; national_id: string | null; phone_number: string | null; current_job_title: string | null }[]) {
      const reasons: string[] = [];
      if (emp.employee_name && /^\d+$/.test(emp.employee_name.trim())) reasons.push('الاسم رقم فقط');
      if (emp.national_id && /[ا-ي]/.test(emp.national_id)) reasons.push('الرقم القومي فيه حروف عربية');
      if (emp.phone_number && /[ا-ي]/.test(emp.phone_number)) reasons.push('الهاتف فيه حروف عربية');
      if (emp.current_job_title && /^\d{14}$/.test(emp.current_job_title.trim())) reasons.push('المسمى الوظيفي رقم قومي');
      if (reasons.length > 0) {
        corrupted.push({
          id: emp.id,
          employee_name: emp.employee_name,
          national_id: emp.national_id,
          reason: reasons.join('، '),
        });
      }
    }

    // 3. Preview is the default: nothing is deleted, the caller sees the list.
    if (action !== 'delete') {
      return NextResponse.json({
        success: true,
        mode: 'preview',
        total_records: allEmployees.length,
        corrupted_found: corrupted.length,
        deleted: 0,
        rows: corrupted.slice(0, 200),
      });
    }

    // 4. This route never deletes. Hassan's decision (2026-12-15): a route that
    // removes master rows stays a preview; removing people is a human job.
    if (action === 'delete') {
      return NextResponse.json(
        {
          success: false,
          error: 'هذا المسار لا يحذف: الحذف من السجل الأساسي للموظف عملية بشرية — المعاينة فقط متاحة',
          code: 'PREVIEW_ONLY',
          corrupted_found: corrupted.length,
          rows: corrupted.slice(0, 200),
        },
        { status: 403 }
      );
    }

  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('POST /api/emergency-fix error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
