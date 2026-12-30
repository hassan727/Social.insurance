import 'server-only';
import { supabaseService } from './supabaseServer';
import { fetchAllRows } from './pagedSelect';
import { computeActivity, loadActivityContextRecent, type Activity, type ActivityState } from './activityStatus';
import { isVisibleAccountId, visibleAccountOf } from './visibleAccounts';
import { resolveEmployeeListProfileFields } from './employeeProfileFields';

// One read of the employee table, kept in memory, so a list request costs no database round trips.
// The data only changes when an import runs, so a 15 minute cache is enough; the refresh button
// on the list passes refresh=1 to rebuild it immediately. Nothing is written anywhere.

export type EmpRow = {
  id: string;
  account_id: number | null;
  company_account: string | null;
  employee_code: string | null;
  national_id: string | null;
  employee_name: string | null;
  current_status: string | null;
  current_job_title: string | null;
  current_region: string | null;
  current_department: string | null;
  insurance_number: string | null;
  insurance_status: string | null;
  insurance_salary: number | null;
  insurance_job_title: string | null;
  insurance_start_date: string | null;
  hire_date: string | null;
  resignation_date: string | null;
  last_working_day: string | null;
  phone_number: string | null;
  data_completeness_score: number | null;
  has_duplicate_risk: boolean | null;
  last_updated_at: string | null;
};

export const COLS = `id, account_id, company_account, employee_code, national_id, employee_name,
  current_status, current_job_title, current_region, current_department,
  insurance_number, insurance_status, insurance_salary, insurance_job_title, insurance_start_date,
  hire_date, resignation_date, last_working_day,
  phone_number, data_completeness_score, has_duplicate_risk,
  last_updated_at`;

export type Snapshot = {
  rows: EmpRow[];
  activity: Map<string, Activity>;
  by_status: Record<string, number>;
  by_account: Record<string, number>;
  by_activity: Record<string, number>;
  loadedAt: number;
  loadMs: number;
};

const TTL_MS = Number(process.env.SNAPSHOT_TTL_MS ?? 15 * 60_000);

let snap: Snapshot | null = null;
let inflight: Promise<Snapshot> | null = null;

async function build(): Promise<Snapshot> {
  const t0 = Date.now();

  // The master list and activity context are independent reads.
  // employees_master remains the sole source of list membership.
  const [masterRows, actx] = await Promise.all([
    fetchAllRows<EmpRow>((from, to) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabaseService as any)
        .from('employees_master')
        .select(COLS)
        .order('id', { ascending: true })
        .range(from, to)
    ),

    // Only غاز مصر and مودرن جاز are shown, and the activity rule reads the last
    // two months of an account — so read those, not the whole table (2026-12-08).
    loadActivityContextRecent([1, 2]),
  ]);

  // Preserve the existing visibility rule exactly.
  // No employee is added or removed by profile resolution.
  const visible = masterRows.filter((r) =>
    isVisibleAccountId(r.account_id)
  );

  // The central profile resolver follows:
  // employees_master.national_id
  //   -> person_identifiers (current national_id)
  //   -> employee_accounts (account_id = 1)
  //   -> employee_account_profiles
  //
  // Resolve only account 1 because the central resolver explicitly targets it.
  // The resolver is read-only and does not modify employees_master.
  const accountOneRows = visible.filter(
    (r) => r.account_id === 1
  );

  const profileResolutions = await resolveEmployeeListProfileFields(
    accountOneRows.map((r) => ({
      id: r.id,
      account_id: r.account_id,
      national_id: r.national_id,
    }))
  );

  // Completeness invariant: every account-1 master row must have a decision.
  // Do not rely on Map.size: checking each ID also detects a missing row
  // if an unexpected duplicate key or mapping issue occurs.
  for (const row of accountOneRows) {
    if (!profileResolutions.has(row.id)) {
      throw new Error(
        `Employee list profile resolver produced no decision for master row ${row.id}`
      );
    }
  }

  // Enrich existing master rows only.
  // A non-matched result never removes an employee and never changes
  // the original master values.
  const enrichedRows: EmpRow[] = visible.map((r) => {
    if (r.account_id !== 1) {
      return r;
    }

    const resolution = profileResolutions.get(r.id);

    if (!resolution || resolution.status !== 'matched') {
      return r;
    }

    return {
      ...r,
      current_job_title:
        resolution.fields.current_job_title ?? r.current_job_title,
      current_region:
        resolution.fields.current_region ?? r.current_region,
      current_department:
        resolution.fields.current_department ?? r.current_department,
    };
  });

  const activity = new Map<string, Activity>();
  const by_status: Record<string, number> = {};

  const by_account: Record<string, number> = {};
  const by_activity: Record<string, number> = {};

  for (const r of enrichedRows) {
    const a = computeActivity(r, actx);

    activity.set(r.id, a);

    const st = r.current_status ?? 'غير محدد';
    by_status[st] = (by_status[st] ?? 0) + 1;

    // One chip per account: the five spellings in the master fold to EG and MG.
    const acc =
      visibleAccountOf(r.company_account) ??
      r.company_account ??
      'غير محدد';

    by_account[acc] = (by_account[acc] ?? 0) + 1;
    by_activity[a.state] = (by_activity[a.state] ?? 0) + 1;
  }

  return {
    rows: enrichedRows,
    activity,
    by_status,
    by_account,
    by_activity,
    loadedAt: Date.now(),
    loadMs: Date.now() - t0,
  };
}

/** The cached snapshot. Concurrent callers share one build; force=true rebuilds now. */
export async function getSnapshot(force = false): Promise<Snapshot> {
  if (!force && snap && Date.now() - snap.loadedAt < TTL_MS) {
    return snap;
  }

  if (!inflight) {
    inflight = build()
      .then((s) => {
        snap = s;
        return s;
      })
      .finally(() => {
        inflight = null;
      });
  }

  return inflight;
}

export type { Activity, ActivityState };
