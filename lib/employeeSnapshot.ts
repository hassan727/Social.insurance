import 'server-only';
import { supabaseService } from './supabaseServer';
import { fetchAllRows } from './pagedSelect';
import { computeActivity, loadActivityContext, type Activity, type ActivityState } from './activityStatus';

// One read of the employee table, kept in memory, so a list request costs no database round trips.
// The data only changes when an import runs, so a 15 minute cache is enough; the refresh button
// on the list passes refresh=1 to rebuild it immediately. Nothing is written anywhere.

export type EmpRow = {
  id: string;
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

export const COLS = `id, company_account, employee_code, national_id, employee_name,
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
  // The table read and the activity context are independent reads: start them together.
  const [rows, actx] = await Promise.all([
    fetchAllRows<EmpRow>((from, to) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabaseService as any).from('employees_master').select(COLS).order('id', { ascending: true }).range(from, to)
    ),
    loadActivityContext(),
  ]);
  const activity = new Map<string, Activity>();
  const by_status: Record<string, number> = {};
  const by_account: Record<string, number> = {};
  const by_activity: Record<string, number> = {};
  for (const r of rows) {
    const a = computeActivity(r, actx);
    activity.set(r.id, a);
    const st = r.current_status ?? 'غير محدد';
    by_status[st] = (by_status[st] ?? 0) + 1;
    const acc = r.company_account ?? 'غير محدد';
    by_account[acc] = (by_account[acc] ?? 0) + 1;
    by_activity[a.state] = (by_activity[a.state] ?? 0) + 1;
  }
  return { rows, activity, by_status, by_account, by_activity, loadedAt: Date.now(), loadMs: Date.now() - t0 };
}

/** The cached snapshot. Concurrent callers share one build; force=true rebuilds now. */
export async function getSnapshot(force = false): Promise<Snapshot> {
  if (!force && snap && Date.now() - snap.loadedAt < TTL_MS) return snap;
  if (!inflight) {
    inflight = build()
      .then((s) => { snap = s; return s; })
      .finally(() => { inflight = null; });
  }
  return inflight;
}

export type { Activity, ActivityState };
