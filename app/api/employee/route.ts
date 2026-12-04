import { NextRequest, NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { computeActivity, loadActivityContext } from '@/lib/activityStatus';
import { fetchAllRows } from '@/lib/pagedSelect';

/**
 * GET /api/employee
 * Returns paginated list of employees from employees_master.
 *
 * Query params:
 *   - q             → search by name, code, or national_id
 *   - account       → filter by company_account (E.G | m.g | ALL)
 *   - status        → filter by current_status
 *   - department    → filter by current_department
 *   - region        → filter by current_region
 *   - has_insurance → 'yes' | 'no'  (filter by insurance_number presence)
 *   - activity      → active | not_active | resigned | no_data (computed, read-only)
 *   - completeness  → 'low' | 'medium' | 'high'
 *   - limit         → default 50
 *   - offset        → default 0
 *   - sort_by       → field name (default: employee_code)
 *   - sort_order    → asc | desc
 */
const COLS = `id, company_account, employee_code, national_id, employee_name,
         current_status, current_job_title, current_region, current_department,
         insurance_number, insurance_status, insurance_salary, insurance_job_title, insurance_start_date,
         hire_date, resignation_date, last_working_day,
         phone_number, data_completeness_score, has_duplicate_risk,
         last_updated_at`;

// Full-table counts (the old version read only the first 1000 rows, so the chips were wrong).
// Cached 60s together with the activity context. Read-only.
type Agg = { by_status: Record<string, number>; by_account: Record<string, number>; by_activity: Record<string, number>; at: number };
let aggCache: Agg | null = null;
async function loadAggregates(actx: Awaited<ReturnType<typeof loadActivityContext>>): Promise<Agg> {
  if (aggCache && Date.now() - aggCache.at < 60_000) return aggCache;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb: any = supabaseService;
  const rows = await fetchAllRows<{ company_account: string | null; current_status: string | null; employee_code: string | null; national_id: string | null; employee_name: string | null }>(
    (from, to) => sb.from('employees_master').select('company_account, current_status, employee_code, national_id, employee_name').order('id', { ascending: true }).range(from, to)
  );
  const by_status: Record<string, number> = {}, by_account: Record<string, number> = {}, by_activity: Record<string, number> = {};
  for (const r of rows) {
    const st = r.current_status ?? 'غير محدد'; by_status[st] = (by_status[st] ?? 0) + 1;
    const a = r.company_account ?? 'غير محدد'; by_account[a] = (by_account[a] ?? 0) + 1;
    const k = computeActivity(r, actx).state; by_activity[k] = (by_activity[k] ?? 0) + 1;
  }
  aggCache = { by_status, by_account, by_activity, at: Date.now() };
  return aggCache;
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
    const sortOrder = searchParams.get('sort_order') === 'desc' ? false : true;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const build = (): any => {
      let query = supabaseService.from('employees_master').select(COLS, { count: 'exact' });
      if (q) query = query.or(`employee_name.ilike.%${q}%,employee_code.ilike.%${q}%,national_id.ilike.%${q}%`);
      if (account && account !== 'ALL') query = query.eq('company_account', account);
      if (status) query = query.eq('current_status', status);
      if (department) query = query.ilike('current_department', `%${department}%`);
      if (region) query = query.ilike('current_region', `%${region}%`);
      if (hasInsurance === 'yes') query = query.not('insurance_number', 'is', null).neq('insurance_number', '');
      else if (hasInsurance === 'no') query = query.is('insurance_number', null);
      if (completeness === 'low') query = query.lt('data_completeness_score', 40);
      else if (completeness === 'medium') query = query.gte('data_completeness_score', 40).lt('data_completeness_score', 75);
      else if (completeness === 'high') query = query.gte('data_completeness_score', 75);
      // id is the tie-breaker: without it equal codes can repeat or vanish between pages.
      return query.order(sortBy, { ascending: sortOrder }).order('id', { ascending: true });
    };

    let rows: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    let total = 0;
    let actx: Awaited<ReturnType<typeof loadActivityContext>> | null = null;
    try { actx = await loadActivityContext(); } catch (e) { console.error('activity compute failed:', e); }

    if (activityFilter && actx) {
      // Filter on the computed state: read every row that matches the other filters, then keep and page.
      const all = await fetchAllRows<any>((from, to) => build().range(from, to)); // eslint-disable-line @typescript-eslint/no-explicit-any
      const kept = all.filter((e) => computeActivity(e, actx!).state === activityFilter);
      total = kept.length;
      rows = kept.slice(offset, offset + limit);
    } else {
      const { data, count, error } = await build().range(offset, offset + limit - 1);
      if (error) throw new Error(error.message);
      rows = data ?? [];
      total = count ?? 0;
    }

    let aggregates: { by_status: Record<string, number>; by_account: Record<string, number>; by_activity?: Record<string, number> } = { by_status: {}, by_account: {} };
    if (actx) {
      try {
        const a = await loadAggregates(actx);
        aggregates = { by_status: a.by_status, by_account: a.by_account, by_activity: a.by_activity };
      } catch (e) { console.error('aggregates failed:', e); }
    }

    if (actx) rows = rows.map((e) => ({ ...e, activity: computeActivity(e, actx!) }));

    return NextResponse.json({ employees: rows, total, limit, offset, aggregates });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('GET /api/employee error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
