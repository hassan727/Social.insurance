// Dynamic activity status. Fixed rules, no AI, nothing is written to the database.
//
// Rules (Hassan, 2026-12-04):
//  1. Resignation wins: national ID found in resignation_records => "resigned".
//  2. For each account, the last two months are read from the months that really
//     exist in that account's payroll table (no fixed numbers).
//  3. Active = the person appears in the payroll of either of those two months.
//     Not active = absent from both.
//     Hassan, 2026-12-06: the current status is built from the last two payroll
//     months. «Salary 8» and «Salary 9» are an old comparison marker, never a
//     status, so they are never read as one.
//  4. Match by national ID. If that fails, match by employee code inside the same
//     account AND the same four-part name. Both must match. Nothing else.
//  5. Accounts with no payroll or insurance data are not judged ("no_data").
//  6. The latest month is used as it is, even if incomplete.
import { supabaseService } from '@/lib/supabaseServer';
import { fetchAllRows } from '@/lib/pagedSelect';

export type ActivityState = 'active' | 'not_active' | 'resigned' | 'no_data';
export type Activity = {
  state: ActivityState;
  reason: string;
  matched_by?: 'national_id' | 'code+name';
  months: string[]; // e.g. "9/2026"
  sources: string[]; // e.g. "مرتبات"
};

type Src = 'payroll' | 'insurance';
const SRC_LABEL: Record<Src, string> = { payroll: 'مرتبات', insurance: 'تأمينات' };
const TABLE: Record<Src, string> = { payroll: 'monthly_payroll_records', insurance: 'monthly_insurance_records' };
const ACCOUNT_IDS = [1, 2, 3, 4, 5, 6, 7];

type AccountCtx = {
  months: Set<string>;
  sources: Set<Src>;
  byNid: Set<string>;
  byCode: Map<string, string[]>; // code -> normalized names
};
export type ActivityContext = { accounts: Map<number, AccountCtx>; resignedNids: Set<string>; loadedAt: number };

export function accountIdOf(companyAccount: string | null | undefined): number | null {
  const k = String(companyAccount ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (k === 'EG' || k === 'EGYPTGAS') return 1;
  if (k === 'MG') return 2;
  if (k === 'GASCO') return 3;
  if (k === 'DMC') return 4;
  if (k === 'UNK') return 5;
  if (k === 'INT') return 6;
  if (k === 'D05') return 7;
  return null;
}

export function normName(n: string | null | undefined): string {
  return String(n ?? '')
    .replace(/[\u064B-\u065F\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .join(' ');
}
const normCode = (c: unknown) => String(c ?? '').trim().replace(/^0+(?=\d)/, '');
const ym = (y: number, m: number) => `${m}/${y}`;

type MonthRow = { period_year: number; period_month: number };

async function lastTwoMonths(src: Src, accountId: number): Promise<MonthRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb: any = supabaseService;
  const first = await sb.from(TABLE[src]).select('period_year, period_month').eq('account_id', accountId)
    .order('period_year', { ascending: false }).order('period_month', { ascending: false }).limit(1);
  if (first.error) throw new Error(first.error.message);
  const a: MonthRow | undefined = first.data?.[0];
  if (!a) return [];
  const second = await sb.from(TABLE[src]).select('period_year, period_month').eq('account_id', accountId)
    .or(`period_year.lt.${a.period_year},and(period_year.eq.${a.period_year},period_month.lt.${a.period_month})`)
    .order('period_year', { ascending: false }).order('period_month', { ascending: false }).limit(1);
  if (second.error) throw new Error(second.error.message);
  const b: MonthRow | undefined = second.data?.[0];
  return b ? [a, b] : [a];
}

let cache: ActivityContext | null = null;
export async function loadActivityContext(): Promise<ActivityContext> {
  if (cache && Date.now() - cache.loadedAt < Number(process.env.ACTIVITY_TTL_MS ?? 15 * 60_000)) return cache;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb: any = supabaseService;
  const accounts = new Map<number, AccountCtx>();
  const jobs: Promise<void>[] = [];
  for (const accountId of ACCOUNT_IDS) {
    for (const src of ['payroll'] as Src[]) {
      jobs.push((async () => {
        const months = await lastTwoMonths(src, accountId);
        if (!months.length) return;
        let ctx = accounts.get(accountId);
        if (!ctx) {
          ctx = { months: new Set(), sources: new Set(), byNid: new Set(), byCode: new Map() };
          accounts.set(accountId, ctx);
        }
        ctx.sources.add(src);
        for (const m of months) ctx.months.add(ym(m.period_year, m.period_month));
        const filter = months.map((m) => `and(period_year.eq.${m.period_year},period_month.eq.${m.period_month})`).join(',');
        const rows = await fetchAllRows<{ national_id: string | null; employee_code: string | null; employee_name: string | null }>(
          (from, to) => sb.from(TABLE[src]).select('national_id, employee_code, employee_name')
            .eq('account_id', accountId).or(filter).order('id', { ascending: true }).range(from, to)
        );
        for (const r of rows) {
          const nid = String(r.national_id ?? '').trim();
          if (nid) ctx.byNid.add(nid);
          const code = normCode(r.employee_code);
          if (code) {
            const list = ctx.byCode.get(code) ?? [];
            list.push(normName(r.employee_name));
            ctx.byCode.set(code, list);
          }
        }
      })());
    }
  }
  await Promise.all(jobs);
  const res = await fetchAllRows<{ national_id: string | null }>(
    (from, to) => sb.from('resignation_records').select('national_id').not('national_id', 'is', null).order('id', { ascending: true }).range(from, to)
  );
  const resignedNids = new Set(res.map((r) => String(r.national_id ?? '').trim()).filter(Boolean));
  cache = { accounts, resignedNids, loadedAt: Date.now() };
  return cache;
}

export type ActivityInput = { company_account: string | null; employee_code: string | null; national_id: string | null; employee_name: string | null };

function monthSort(a: string, b: string) {
  const [am, ay] = a.split('/').map(Number);
  const [bm, by] = b.split('/').map(Number);
  return ay * 12 + am - (by * 12 + bm);
}

export function computeActivity(p: ActivityInput, ctx: ActivityContext): Activity {
  const nid = String(p.national_id ?? '').trim();
  if (nid && ctx.resignedNids.has(nid)) {
    return { state: 'resigned', reason: 'مسجل في سجل الاستقالات', months: [], sources: [] };
  }
  const accountId = accountIdOf(p.company_account);
  const a = accountId ? ctx.accounts.get(accountId) : undefined;
  if (!a) return { state: 'no_data', reason: 'لا توجد بيانات مرتبات للحساب', months: [], sources: [] };
  const months = [...a.months].sort(monthSort);
  const sources = [...a.sources].map((s) => SRC_LABEL[s]);
  if (nid && a.byNid.has(nid)) {
    return { state: 'active', reason: `ظاهر في مرتبات آخر شهرين (${months.join(' و ')})`, matched_by: 'national_id', months, sources };
  }
  const code = normCode(p.employee_code);
  const name = normName(p.employee_name);
  if (code && name && (a.byCode.get(code) ?? []).includes(name)) {
    return { state: 'active', reason: `ظاهر بكود الأداء والاسم في مرتبات (${months.join(' و ')})`, matched_by: 'code+name', months, sources };
  }
  return {
    state: 'not_active',
    reason: `غير موجود في مرتبات ${months.map((m) => `شهر ${m}`).join(' و ')}`,
    months, sources,
  };
}
