import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { invalidateForensicAuditCache } from '@/lib/officialPrintMatchingService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseService as any;

const FIELDS = ['current_job_title', 'insurance_job_title'] as const;
type Field = (typeof FIELDS)[number];

/**
 * Set one job title on the employee master from the conflict screen.
 *
 * The change is written to employees_master only: the app never writes to the
 * user's Google Sheets. The old value, the new value, the print title and the
 * date are kept in job_title_changes, so every edit made here can be read back.
 */
export async function POST(request: Request) {
  // A preview build shares the live database, so it may never write an employee
  // record. The middleware refuses every preview write as well; this check is
  // here so the endpoint itself stays safe if that list ever changes again.
  if (process.env.VERCEL_ENV === 'preview' || process.env.PREVIEW_READ_ONLY === '1') {
    return NextResponse.json(
      {
        success: false,
        error: 'نسخة التجربة للقراءة فقط. الرفع والتعديل والحذف ممنوع هنا.',
        code: 'PREVIEW_READ_ONLY',
      },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const employeeId = String(body?.employeeId || '').trim();
    const field = String(body?.field || '') as Field;
    const newValue = String(body?.newValue ?? '').trim();
    const printTitle = body?.printTitle ? String(body.printTitle) : null;

    if (!employeeId) {
      return NextResponse.json({ success: false, error: 'مفيش موظف محدد' }, { status: 400 });
    }
    if (!FIELDS.includes(field)) {
      return NextResponse.json({ success: false, error: 'الحقل غير معروف' }, { status: 400 });
    }

    const { data: current, error: readError } = await db
      .from('employees_master')
      .select('id, national_id, employee_name, current_job_title, insurance_job_title')
      .eq('id', employeeId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!current) {
      return NextResponse.json({ success: false, error: 'الموظف مش موجود في الماستر' }, { status: 404 });
    }

    const oldValue = (current as Record<string, string | null>)[field] ?? null;

    const { error: logError } = await db.from('job_title_changes').insert({
      employee_id: employeeId,
      national_id: (current as { national_id?: string | null }).national_id ?? null,
      field,
      old_value: oldValue,
      new_value: newValue || null,
      print_title: printTitle,
      source: 'conflict_screen',
    });
    if (logError) throw new Error(`تسجيل التعديل فشل: ${logError.message}`);

    const { data: updated, error: updateError } = await db
      .from('employees_master')
      .update({ [field]: newValue || null, last_updated_at: new Date().toISOString() })
      .eq('id', employeeId)
      .select('id, employee_name, current_job_title, insurance_job_title');
    if (updateError) throw new Error(`حفظ التعديل فشل: ${updateError.message}`);

    invalidateForensicAuditCache();

    return NextResponse.json({
      success: true,
      field,
      oldValue,
      newValue,
      employee: (updated ?? [])[0] ?? null,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'تعذر حفظ التعديل' },
      { status: 500 }
    );
  }
}

/** Every title change made from this screen, newest first. */
export async function GET(request: Request) {
  try {
    const employeeId = new URL(request.url).searchParams.get('employeeId');
    let query = db
      .from('job_title_changes')
      .select('id, employee_id, national_id, field, old_value, new_value, print_title, source, changed_at')
      .order('changed_at', { ascending: false })
      .limit(50);
    if (employeeId) query = query.eq('employee_id', employeeId);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return NextResponse.json({ success: true, changes: data ?? [] });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'تعذر قراءة سجل التعديلات' },
      { status: 500 }
    );
  }
}
