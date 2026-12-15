import { NextRequest, NextResponse } from 'next/server';
import { visibleAccountOf } from '@/lib/visibleAccounts';
import { buildResolvedState, loadJobTitleFor, loadSocialS1For, type WaradRow } from '@/lib/employeeReconciliation';
import { getOfficialPrintDate } from '@/lib/officialPrintRecord';
import { supabaseService } from '@/lib/supabaseServer';
import { getSnapshot, type EmpRow } from '@/lib/employeeSnapshot';
import { loadPhonesForNids } from '@/lib/employeeContacts';

/**
 * GET /api/employee
 * Paginated list of employees from employees_master.
 *
 * The whole table is read once into memory (see lib/employeeSnapshot) and every filter,
 * sort and page is answered from it, so a list request costs no database round trips.
 * refresh=1 rebuilds the cache now.
 *
 * Query params:
 *   - q             → search by name, code, or national_id
 *   - account       → filter by company_account (E.G | m.g | ALL)
 *   - status        → filter by current_status (stored value)
 *   - activity      → active | not_active | resigned | no_data (computed, read-only)
 *   - department    → filter by current_department
 *   - region        → filter by current_region
 *   - has_insurance → 'yes' | 'no'  (filter by insurance_number presence)
 *   - completeness  → 'low' | 'medium' | 'high'
 *   - limit         → default 50
 *   - offset        → default 0
 *   - sort_by       → field name (default: employee_code)
 *   - sort_order    → asc | desc
 *   - refresh       → 1 to rebuild the cached snapshot now
 */
const has = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== '';
const norm = (v: unknown) => String(v ?? '').toLowerCase();

async function loadWaradRowsFor(nids: string[]): Promise<Map<string, WaradRow[]>> {
  const out = new Map<string, WaradRow[]>();
  if (!nids.length) return out;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = supabaseService;
    const { data, error } = await sb
      .from('incoming_insurance_records')
      .select('national_id, form_type, insurance_status, record_date, subscription_start_date, subscription_end_date, crm_number')
      .in('national_id', nids.slice(0, 300))
      .limit(2000);
    if (error || !data) return out;
    for (const r of data as Array<WaradRow & { national_id: string }>) {
      const list = out.get(r.national_id) || [];
      list.push(r);
      out.set(r.national_id, list);
    }
  } catch {
    return out;
  }
  return out;
}

async function loadSupplyDatesFor(nids: string[]): Promise<Map<string, { supplyDate: string | null; date: string | null }>> {
  const out = new Map<string, { supplyDate: string | null; date: string | null }>();
  if (!nids.length) return out;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = supabaseService;
    const { data, error } = await sb
      .from('resignation_records')
      .select('national_id, supply_date, resignation_date')
      .in('national_id', nids.slice(0, 300))
      .limit(2000);
    if (error || !data) return out;
    for (const r of data as Array<{ national_id: string | null; supply_date: string | null; resignation_date: string | null }>) {
      if (r.national_id) out.set(r.national_id, { supplyDate: r.supply_date ?? null, date: r.resignation_date ?? null });
    }
  } catch {
    return out;
  }
  return out;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const q = searchParams.get('q')?.trim() ?? '';
    const account = searchParams.get('account') ?? 'ALL';
    const status = searchParams.get('status') ?? '';
    const activityFilter = searchParams.get('activity') ?? '';
    const department = searchParams.get('department') ?? '';
    const region = searchParams.get('region') ?? '';
    const hasInsurance = searchParams.get('has_insurance') ?? '';
    const completeness = searchParams.get('completeness') ?? '';
    const limit = Math.min(parseInt(searchParams.get('limit') ?? '50', 10), 500);
    const offset = parseInt(searchParams.get('offset') ?? '0', 10);
    const sortBy = searchParams.get('sort_by') ?? 'employee_code';
    const sortOrder = searchParams.get('sort_order') === 'desc' ? -1 : 1;
    const refresh = searchParams.get('refresh') === '1';

    const snap = await getSnapshot(refresh);
    const ql = q.toLowerCase();
    // A phone is searched by the number itself, in either shape (Hassan, 2026-12-16):
    // the sheet's 10 digits, the shown 01… form, or +20 / 0020. Only a query that is
    // long enough to be a phone takes part, so a short code never matches a number.
    const phoneKey = (v: unknown): string => {
      let d = String(v ?? '').replace(/\D/g, '');
      if (d.startsWith('0020')) d = d.slice(4);
      else if (d.startsWith('20') && d.length === 12) d = d.slice(2);
      if (d.startsWith('0')) d = d.slice(1);
      return d;
    };
    const qDigits = q.replace(/\D/g, '');
    const qPhoneKey = qDigits.length >= 8 ? phoneKey(qDigits) : '';

    let rows = snap.rows.filter((e) => {
      if (ql && !(norm(e.employee_name).includes(ql) || norm(e.employee_code).includes(ql) || norm(e.national_id).includes(ql)
        || (qPhoneKey && phoneKey((e as { phone_number?: string | null }).phone_number) === qPhoneKey))) return false;
      if (account && account !== 'ALL' && visibleAccountOf(e.company_account) !== visibleAccountOf(account)) return false;
      if (status) {
        const computedStates = ['active', 'not_active', 'resigned', 'no_data'];
        if (computedStates.includes(status)) {
          if (snap.activity.get(e.id)?.state !== status) return false;
        } else if (e.current_status !== status) return false;
      }
      if (activityFilter && snap.activity.get(e.id)?.state !== activityFilter) return false;
      if (department && !norm(e.current_department).includes(norm(department))) return false;
      if (region && !norm(e.current_region).includes(norm(region))) return false;
      if (hasInsurance === 'yes' && !has(e.insurance_number)) return false;
      if (hasInsurance === 'no' && has(e.insurance_number)) return false;
      const score = e.data_completeness_score;
      if (completeness === 'low' && !(score !== null && score < 40)) return false;
      if (completeness === 'medium' && !(score !== null && score >= 40 && score < 75)) return false;
      if (completeness === 'high' && !(score !== null && score >= 75)) return false;
      return true;
    });

    // Sort, with id as the tie-breaker so equal values never repeat or vanish between pages.
    const key = (sortBy in (snap.rows[0] ?? {})) ? sortBy : 'employee_code';
    rows = rows.slice().sort((a, b) => {
      const x = (a as unknown as Record<string, unknown>)[key];
      const y = (b as unknown as Record<string, unknown>)[key];
      let c = 0;
      if (x === null || x === undefined) c = y === null || y === undefined ? 0 : -1;
      else if (y === null || y === undefined) c = 1;
      else if (typeof x === 'number' && typeof y === 'number') c = x - y;
      else c = String(x).localeCompare(String(y), 'ar');
      if (c === 0) c = a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      return c * sortOrder;
    });

    const pageRows = rows.slice(offset, offset + limit);
    // One decision function for the whole page: the same rules the employee file uses.
    const nids = pageRows.map((e) => e.national_id).filter((n): n is string => !!n);
    const warad = await loadWaradRowsFor(nids);
    const socialS1 = await loadSocialS1For(nids);
    const jobTitles = await loadJobTitleFor(nids);
    const resignations = await loadSupplyDatesFor(nids);
    const phonesByNid = await loadPhonesForNids(nids);
    const printDate = await getOfficialPrintDate();
    const page = pageRows.map((e) => {
      const resolved = buildResolvedState(
        {
          national_id: e.national_id,
          s1SocialDate: e.national_id ? socialS1.get(e.national_id) ?? null : null,
          jobTitleSheet: e.national_id ? jobTitles.get(e.national_id) ?? null : null,
          jobTitleMaster: e.current_job_title ?? null,
          resignation: {
            found: !!e.resignation_date || (!!e.national_id && resignations.has(e.national_id)),
            date: e.resignation_date ?? (e.national_id ? (resignations.get(e.national_id)?.date ?? null) : null),
            supplyDate: e.national_id ? (resignations.get(e.national_id)?.supplyDate ?? null) : null,
          },
          activity: {
            state: ((): 'active' | 'not_active' | 'unknown' => {
              const st = snap.activity.get(e.id)?.state;
              return st === 'active' ? 'active' : st === 'not_active' ? 'not_active' : 'unknown';
            })(),
            months: [],
          },
        },
        e.national_id ? (warad.get(e.national_id) || []) : [],
        printDate
      );
      return {
        ...e,
        activity: snap.activity.get(e.id),
        status_line: resolved.statusLine,
        gap_line: resolved.gapLine,
        s6_date: resolved.s6.date,
        s1_date: resolved.s1.date,
        job_title_resolved: resolved.jobTitle,
        insurance_state: resolved.insurance.state,
        // Every number he has, comma separated, for the list (Hassan, 2026-12-16).
        phones: phonesByNid.get(e.national_id ?? '') ?? [],
      };
    });

    // The insurance counter needs a number the axes can stand behind: how many people
    // the official sources say are insured, computed here from the same resolution the
    // list shows (Hassan, 2026-12-15).
    const by_insurance: Record<string, number> = {};
    for (const e of page) {
      const st = (e as { insurance_state?: string | null }).insurance_state ?? 'unknown';
      by_insurance[st] = (by_insurance[st] ?? 0) + 1;
    }

    return NextResponse.json({
      employees: page,
      total: rows.length,
      limit,
      offset,
      aggregates: {
        by_status: snap.by_status,
        by_account: snap.by_account,
        by_activity: snap.by_activity,
        by_insurance,
      },
      snapshot: { age_ms: Date.now() - snap.loadedAt, load_ms: snap.loadMs, rows: snap.rows.length },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('GET /api/employee error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export type { EmpRow };
