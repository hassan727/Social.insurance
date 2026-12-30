
import { NextRequest, NextResponse } from 'next/server';
import { resolveEmployeeState } from '@/lib/employeeReconciliation';
import { resolveEmployeeProfileFields } from '@/lib/employeeProfileFields';
import { supabaseService } from '@/lib/supabaseServer';
import { computeActivity, loadActivityContext, loadActivityContextForPerson } from '@/lib/activityStatus';
import { getDiscrepancies } from '@/lib/dataQualityEngine';
import { loadPhonesForPerson } from '@/lib/employeeContacts';

/**
 * GET /api/employee/[id]
 * Returns the complete unified profile for a single employee from employees_master.
 * Merges data from employees_master, sheet_data, employee_history, data_discrepancies.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    if (!id) {
      return NextResponse.json({ error: 'Employee ID is required' }, { status: 400 });
    }

    // Note: reads never write here. The current-company snapshot moves only
    // through POST /api/employee/[id]/transfer (explicit reviewed action);
    // future-dated confirmations are rejected, so nothing needs to "mature"
    // on read. apply_due_company_transfers remains an ops-only SQL helper.

    // Fetch in parallel for speed
    const [masterResult, historyResult, sheetDataResult, discrepanciesResult] = await Promise.all([
      // 1. Core employee record
      supabaseService
        .from('employees_master')
        .select('*')
        .eq('id', id)
        .maybeSingle(),

      // 2. Change history
      supabaseService
        .from('employee_history')
        .select('*')
        .eq('employee_id', id)
        .order('created_at', { ascending: false })
        .limit(50),

      // 3. Sheet data — all latest rows for this employee
      supabaseService
        .from('sheet_data')
        .select(`
          id, row_data, row_code, row_national_id, row_name,
          sheet_id, row_number, created_at, updated_at,
          dynamic_sheets ( sheet_name, display_name, description )
        `)
        .eq('employee_id', id)
        .eq('is_latest', true)
        .order('created_at', { ascending: false }),

      // 4. Open discrepancies for this employee
      getDiscrepancies({ status: 'open' })
        .then((all) => all.filter((d: any) => d.employee_id === id))
        .catch((err) => {
          console.warn('Failed to fetch discrepancies:', err);
          return [];
        }),
    ]);

    if (!masterResult.data) {
      return NextResponse.json({ error: 'Employee not found' }, { status: 404 });
    }

    const employee = masterResult.data;

    // المنطقة: الماستر الأول، وبعده آخر «موقع العمل» في المرتبات — نفس قاعدة البروفايل،
    // وبلا تخمين من كود ولا اسم (Hassan, 2026-12-08).
    if (employee && !String((employee as { current_region?: string | null }).current_region ?? '').trim()) {
      const { data: payRows } = await supabaseService
        .from('monthly_payroll_records')
        .select('raw_data, period_year, period_month')
        .eq('national_id', String((employee as { national_id?: string | null }).national_id ?? ''))
        .order('period_year', { ascending: false })
        .order('period_month', { ascending: false })
        .limit(5);
      const site = ((payRows || []) as Array<{ raw_data?: Record<string, unknown> }>)
        .map((r) => String(r.raw_data?.['موقع العمل'] ?? '').trim())
        .find((v) => v && !['0', '—', '-'].includes(v));
      if (site) (employee as { current_region?: string | null }).current_region = site;
    }

    // Resolve the central employee profile using the exact employees_master identity.
    // The resolver is read-only and returns results keyed by employees_master.id.
    //
    // IMPORTANT:
    // status === 'matched' does NOT guarantee that any field is populated.
    // Each field must independently fall back to the existing in-memory master value.
    //
    // A non-matched result does not remove the employee or interrupt the response.
    // No writes are performed against employees_master.
    const profileResolutions = await resolveEmployeeProfileFields([
      {
        id: employee.id,
        account_id: employee.account_id,
        national_id: employee.national_id,
      },
    ]);

    const profileResolution = profileResolutions.get(employee.id);

    if (profileResolution?.status === 'matched') {
      const profileFields = profileResolution.fields;

      employee.current_job_title =
        profileFields.current_job_title ?? employee.current_job_title;

      employee.current_region =
        profileFields.current_region ?? employee.current_region;

      employee.current_department =
        profileFields.current_department ?? employee.current_department;
    }

    // Build per-sheet data map: sheet_name → row_data
    type LinkMethod = 'nid_exact' | 'code_and_name' | 'name_only' | 'unknown';
    const sheetDataMap: Record<string, {
      display_name: string;
      description: string | null;
      row_data: Record<string, unknown>;
      last_updated: string;
      link_method: LinkMethod;
      link_note: string | null;
    }> = {};

    const masterNid = String(employee.national_id ?? '').replace(/\D/g, '');

    /**
     * How was this sheet row tied to the employee record?
     * Recorded basis wins; otherwise a matching 14-digit NID means the exact NID.
     */
    const classifyLink = (row: {
      row_national_id: string | null;
      row_data: Record<string, unknown> | null;
    }): { method: LinkMethod; note: string | null } => {
      const rd = (row.row_data ?? {}) as Record<string, unknown>;
      const basis = String(rd.nid_match_basis ?? '').trim().toLowerCase();
      const written = String(rd.nid_as_written ?? '').trim();
      const note = written && written !== '0' ? `الرقم القومي كما هو مكتوب في الورقة: ${written}` : null;
      if (basis === 'code_and_name') return { method: 'code_and_name', note };
      if (basis === 'unique_name' || basis === 'name') return { method: 'name_only', note };
      if (basis === 'nid' || basis === 'national_id') return { method: 'nid_exact', note };
      const rowNid = String(row.row_national_id ?? '').replace(/\D/g, '');
      if (masterNid.length === 14 && rowNid === masterNid) return { method: 'nid_exact', note };
      return { method: 'unknown', note };
    };

    for (const row of sheetDataResult.data || []) {
      const sheetName = (row.dynamic_sheets as { sheet_name: string; display_name: string; description: string | null } | null)?.sheet_name;
      if (!sheetName) continue;
      if (!sheetDataMap[sheetName]) {
        const link = classifyLink({
          row_national_id: (row as { row_national_id: string | null }).row_national_id,
          row_data: row.row_data as Record<string, unknown>,
        });
        sheetDataMap[sheetName] = {
          display_name: (row.dynamic_sheets as { display_name: string })?.display_name ?? sheetName,
          description: (row.dynamic_sheets as { description: string | null })?.description ?? null,
          row_data: row.row_data as Record<string, unknown>,
          last_updated: row.updated_at,
          link_method: link.method,
          link_note: link.note,
        };
      }
    }

    // Compute data completeness score.
    // A field counts when the master record has it OR when a linked sheet row
    // actually carries it — an empty master column no longer drags the score down
    // while the value sits in the employee's sheets.
    const sheetRows = (sheetDataResult.data || []).map(
      (r) => (r.row_data ?? {}) as Record<string, unknown>
    );
    const usable = (v: unknown): string | null => {
      if (v === null || v === undefined) return null;
      const s = String(v).trim();
      if (!s || s === '0' || s === '-' || s === '—' || s === 'null') return null;
      return s;
    };
    const fromSheets = (keys: string[]): string | null => {
      for (const row of sheetRows) {
        for (const k of keys) {
          const v = usable(row[k]);
          if (v) return v;
        }
      }
      return null;
    };

    const completenessFields: { label: string; master: unknown; sheet: string | null }[] = [
      { label: 'الرقم القومي', master: employee.national_id, sheet: fromSheets(['الرقم القومى', 'الرقم القومي']) },
      { label: 'كود الموظف', master: employee.employee_code, sheet: fromSheets(['الكود']) },
      { label: 'الوظيفة', master: employee.current_job_title, sheet: fromSheets(['الوظيفه', 'الوظيفة', 'الوظيفه في التامينات', 'الوظيفة في التأمينات']) },
      { label: 'المنطقة', master: employee.current_region, sheet: fromSheets(['الموقع', 'الموقع الفعلى', 'المنطقه', 'المنطقة']) },
      { label: 'تاريخ التعيين', master: employee.hire_date, sheet: fromSheets(['تاريخ استلام العمل', 'تاريخ بدايه الاشتراك', 'تاريخ بداية الاشتراك']) },
      { label: 'الرقم التأميني', master: employee.insurance_number, sheet: fromSheets(['الرقم التامينى', 'الرقم التاميني', 'الرقم التأميني']) },
      { label: 'الإدارة', master: employee.current_department, sheet: null },
      { label: 'رقم الهاتف', master: employee.phone_number, sheet: null },
    ];
    const filledFields = completenessFields.filter((f) => !!usable(f.master) || !!f.sheet).length;
    const completenessScore = Math.round((filledFields / completenessFields.length) * 100);
    const completenessFromSheets = completenessFields
      .filter((f) => !usable(f.master) && !!f.sheet)
      .map((f) => f.label);

    // Compute sources found
    // الأجر التأميني والوظيفة في التأمينات: الماستر الأول، وبعده خلية صف Social.insurance
    // نفسها — الكارت ما يوريش «—» وخلية الشيت فيها قيمة (Hassan, 2026-12-08).
    {
      const socialRow = (sheetDataMap['Social.insurance']?.row_data ?? {}) as Record<string, unknown>;
      const salaryText = String(socialRow['الاجر التامينى'] ?? '').trim();
      const insJob = String(socialRow['الوظيفه في التامينات'] ?? '').trim();
      const salaryNum = (() => {
        const cleaned = salaryText.replace(/[^\d.]/g, '');
        return cleaned ? Number(cleaned) : null;
      })();
      const emp = employee as { insurance_salary?: number | null; insurance_job_title?: string | null };
      if ((emp.insurance_salary === null || emp.insurance_salary === undefined) && salaryNum) emp.insurance_salary = salaryNum;
      if (!String(emp.insurance_job_title ?? '').trim() && insJob) emp.insurance_job_title = insJob;
    }

    const sourcesFound = Object.keys(sheetDataMap);

    let activity = null;
    try {
      // One person's file needs one person's months, not every account's payroll
      // table. The table-wide read cost 46.7 s on a cold instance (measured
      // 2026-12-08); the same rules over a per-person read answer in about a second.
      const actx = await loadActivityContextForPerson({
        national_id: (employee as { national_id?: string | null }).national_id ?? null,
        employee_code: (employee as { employee_code?: string | null }).employee_code ?? null,
        employee_name: (employee as { employee_name?: string | null }).employee_name ?? null,
        company_account: (employee as { company_account?: string | null }).company_account ?? null,
      });
      activity = computeActivity(employee as any, actx);
    } catch (e) {
      console.error('activity compute failed:', e);
    }

    // One decision function: the same rules the employee file uses.
    const resRows = await supabaseService
      .from('resignation_records')
      .select('id, resignation_date, supply_date')
      .eq('national_id', (employee as { national_id?: string | null }).national_id ?? '')
      .limit(1);
    const resRow = resRows?.data?.[0] as { resignation_date?: string | null; supply_date?: string | null } | undefined;
    const supplyDate = resRow?.supply_date ?? null;
    const masterResignation = (employee as { resignation_date?: string | null }).resignation_date ?? null;
    const resignationDate = masterResignation ?? resRow?.resignation_date ?? null;
    const resolved = await resolveEmployeeState({
      national_id: (employee as { national_id?: string | null }).national_id ?? null,
      jobTitleMaster: (employee as { current_job_title?: string | null }).current_job_title ?? null,
      resignation: {
        // A resignation row is the fact; its date may be missing on the sheet.
        // Reading "found" off the date made a resigned man show as غير محدد.
        found: (resRows?.data?.length ?? 0) > 0,
        date: resignationDate,
        supplyDate,
      },
      activity: {
        state: activity?.state === 'active' ? 'active' : activity?.state === 'not_active' ? 'not_active' : 'unknown',
        months: [],
      },
    });

    // Compile response
    // Every number he has, from every sheet that carries one (Hassan, 2026-12-16).
    const phones = await loadPhonesForPerson(
      (employee as { national_id?: string | null }).national_id ?? null,
      (employee as { phone_number?: string | null }).phone_number ?? null
    );

    const response = {
      employee: {
        ...employee,
        activity,
        resolved,
        phones,
        completeness_score: completenessScore,
      },
      sheet_data: sheetDataMap,
      sources_found: sourcesFound,
      history: historyResult.data || [],
      open_discrepancies: discrepanciesResult,
      meta: {
        total_sheets_with_data: sourcesFound.length,
        total_history_entries: (historyResult.data || []).length,
        total_open_discrepancies: discrepanciesResult.length,
        completeness_fields_total: completenessFields.length,
        completeness_fields_filled: filledFields,
        completeness_from_sheets: completenessFromSheets,
        link_methods: Object.fromEntries(
          Object.entries(sheetDataMap).map(([name, v]) => [name, v.link_method])
        ),
      },
    };

    return NextResponse.json(response);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('GET /api/employee/[id] error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * PATCH /api/employee/[id]
 * Update specific fields of an employee_master record.
 * Only updates provided fields — never overwrites with null unless explicit.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json();

    // Allowed fields for manual update
    const allowedFields = [
      'current_status', 'current_job_title', 'current_region', 'current_department',
      'insurance_number', 'insurance_status', 'insurance_salary', 'insurance_job_title',
      'insurance_start_date', 'hire_date', 'resignation_date', 'last_working_day',
      'phone_number', 'address',
    ];

    const updates: Record<string, unknown> = {};
    for (const field of allowedFields) {
      if (field in body && body[field] !== undefined) {
        updates[field] = body[field];
      }
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: res, error } = await (supabaseService as any).rpc('edit_employee_profile', {
      p_employee_id: id,
      p_fields: updates,
      p_by: String(body?.confirmed_by || 'بطاقة الموظف'),
      p_reason: body?.reason || null,
    });
    if (error) throw new Error(error.message);
    if (!res || res.success !== true) {
      return NextResponse.json({ error: res?.error || 'update_failed', detail: res?.detail ?? null }, { status: 400 });
    }

    return NextResponse.json({ success: true, updated_fields: Object.keys(updates) });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('PATCH /api/employee/[id] error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
