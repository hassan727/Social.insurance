// Dynamic activity status. Fixed rules, no AI, nothing is written to the database.
//
// Rules (Hassan, 2026-12-04, refined 2026-12-07):
//  1. Resignation wins: national ID found in resignation_records => "resigned".
//  2. Not active when he is absent from the last two payroll months that really
//     exist for his own account AND is not registered in شيت الرزاين.
//  3. Otherwise active. A gap in the middle does NOT matter (Hassan, 2026-12-07):
//     only the last two available months of his own account decide.
//  5. Everything is read from the months that really exist in the payroll table
//     for that account. No hard-coded months: a new month is picked up by itself.
//  6. Match by national ID. If that fails, match by employee code inside the same
//     account AND the same four-part name. Both must match. Nothing else.
//  7. Accounts with no payroll data are not judged ("no_data").
import { supabaseService } from '@/lib/supabaseServer';
import { fetchAllRows } from '@/lib/pagedSelect';

export type ActivityState = 'active' | 'not_active' | 'resigned' | 'no_data';
export type Activity = {
  state: ActivityState;
  reason: string;
  matched_by?: 'national_id' | 'code+name';
  months: string[]; // the months he is actually in, out of the account's last two, e.g. "9/2026"
  sources: string[]; // e.g. "مرتبات"
};

const PAYROLL_LABEL = 'شيت المرتبات';
const REZAIN_LABEL = 'شيت الرزاين';
const RESIGNATION_LABEL = 'شيت الاستقالات (RES)';
const ACCOUNT_IDS = [1, 2, 3, 4, 5, 6, 7];

type AccountCtx = {
  months: string[]; // every payroll month that exists for the account, ascending
  latest: string;
  byNid: Map<string, Set<string>>; // national id -> the months he appears in
  byCode: Map<string, Set<string>>; // code -> months
  codeNames: Map<string, Set<string>>; // code -> normalized names seen on those rows
};
export type ActivityContext = {
  accounts: Map<number, AccountCtx>;
  resignedNids: Set<string>;
  rezainNids: Set<string>;
  rezainNames: Set<string>;
  rezainLoaded: boolean;
  loadedAt: number;
};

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

function monthSort(a: string, b: string) {
  const [am, ay] = a.split('/').map(Number);
  const [bm, by] = b.split('/').map(Number);
  return ay * 12 + am - (by * 12 + bm);
}

let cache: ActivityContext | null = null;

export async function loadActivityContext(): Promise<ActivityContext> {
  if (cache && Date.now() - cache.loadedAt < Number(process.env.ACTIVITY_TTL_MS ?? 15 * 60_000)) return cache;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb: any = supabaseService;
  const accounts = new Map<number, AccountCtx>();
  const jobs: Promise<void>[] = [];
  for (const accountId of ACCOUNT_IDS) {
    jobs.push((async () => {
      const rows = await fetchAllRows<{
        national_id: string | null;
        employee_code: string | null;
        employee_name: string | null;
        period_year: number;
        period_month: number;
      }>((from, to) => sb.from('monthly_payroll_records')
        .select('national_id, employee_code, employee_name, period_year, period_month')
        .eq('account_id', accountId)
        .order('id', { ascending: true })
        .range(from, to));
      if (!rows.length) return;
      const monthSet = new Set<string>();
      const ctx: AccountCtx = { months: [], latest: '', byNid: new Map(), byCode: new Map(), codeNames: new Map() };
      for (const r of rows) {
        if (!r.period_year || !r.period_month) continue;
        const key = ym(r.period_year, r.period_month);
        monthSet.add(key);
        const nid = String(r.national_id ?? '').trim();
        if (nid) {
          const set = ctx.byNid.get(nid) ?? new Set<string>();
          set.add(key);
          ctx.byNid.set(nid, set);
        }
        const code = normCode(r.employee_code);
        if (code) {
          const set = ctx.byCode.get(code) ?? new Set<string>();
          set.add(key);
          ctx.byCode.set(code, set);
          const names = ctx.codeNames.get(code) ?? new Set<string>();
          names.add(normName(r.employee_name));
          ctx.codeNames.set(code, names);
        }
      }
      ctx.months = [...monthSet].sort(monthSort);
      ctx.latest = ctx.months[ctx.months.length - 1] || '';
      accounts.set(accountId, ctx);
    })());
  }
  await Promise.all(jobs);

  const res = await fetchAllRows<{ national_id: string | null }>(
    (from, to) => sb.from('resignation_records').select('national_id').not('national_id', 'is', null).order('id', { ascending: true }).range(from, to)
  );
  const resignedNids = new Set(res.map((r) => String(r.national_id ?? '').trim()).filter(Boolean));

  // شيت الرزاين: the tracker of insurance forms in hand / in progress. A person
  // registered there is not treated as a leaver by the payroll test alone.
  let rezainNids = new Set<string>();
  let rezainNames = new Set<string>();
  let rezainLoaded = false;
  try {
    const rez = await fetchAllRows<{ national_id: string | null; person_name: string | null }>(
      (from, to) => sb.from('rezain_records').select('national_id, person_name').order('id', { ascending: true }).range(from, to)
    );
    rezainLoaded = true;
    rezainNids = new Set(rez.map((r) => String(r.national_id ?? '').trim()).filter(Boolean));
    rezainNames = new Set(rez.map((r) => normName(r.person_name)).filter(Boolean));
  } catch {
    // The source does not exist yet: the rule then says only what it could check.
    rezainLoaded = false;
  }

  cache = { accounts, resignedNids, rezainNids, rezainNames, rezainLoaded, loadedAt: Date.now() };
  return cache;
}

export type ActivityInput = { company_account: string | null; employee_code: string | null; national_id: string | null; employee_name: string | null };

export function computeActivity(p: ActivityInput, ctx: ActivityContext): Activity {
  const nid = String(p.national_id ?? '').trim();
  if (nid && ctx.resignedNids.has(nid)) {
    return { state: 'resigned', reason: `مسجل باستقالة في ${RESIGNATION_LABEL}`, months: [], sources: [] };
  }
  const accountId = accountIdOf(p.company_account);
  const a = accountId ? ctx.accounts.get(accountId) : undefined;
  if (!a) {
    return { state: 'no_data', reason: 'مفيش بيانات مرتبات للحساب ده في البرنامج', months: [], sources: [] };
  }
  const lastTwo = a.months.slice(-2);
  const sources = ['مرتبات'];
  if (ctx.rezainLoaded) sources.push(REZAIN_LABEL);

  // Which months does this person actually appear in?
  let mine: Set<string> | undefined;
  let matchedBy: 'national_id' | 'code+name' = 'national_id';
  if (nid) mine = a.byNid.get(nid);
  if (!mine) {
    const code = normCode(p.employee_code);
    const name = normName(p.employee_name);
    if (code && name && (a.codeNames.get(code) ?? new Set()).has(name)) {
      mine = a.byCode.get(code);
      matchedBy = 'code+name';
    }
  }
  const present = mine ? [...mine].sort(monthSort) : [];
  const inLastTwo = lastTwo.filter((m) => mine?.has(m));

  const inRezain = (nid && ctx.rezainNids.has(nid)) || ctx.rezainNames.has(normName(p.employee_name));

  // Test 1: absent from the last two months of his account (and not in الرزاين).
  if (!inLastTwo.length) {
    if (inRezain) {
      return {
        state: 'active',
        reason: `مفيش مرتب في ${lastTwo.map((m) => `شهر ${m}`).join(' ولا ')} بس مسجل في ${REZAIN_LABEL} — راجعنا ${PAYROLL_LABEL} و${REZAIN_LABEL}`,
        matched_by: matchedBy,
        months: lastTwo,
        sources,
      };
    }
    return {
      state: 'not_active',
      reason: `مفيش مرتب في ${lastTwo.map((m) => `شهر ${m}`).join(' ولا ')}، ومش مسجل في ${REZAIN_LABEL} — راجعنا ${PAYROLL_LABEL} و${REZAIN_LABEL}`,
      matched_by: matchedBy,
      months: lastTwo,
      sources,
    };
  }

  // Name only the months he is actually in. The window is the last two months,
  // but a person can appear in one of them, and this sentence used to claim both.
  return {
    state: 'active',
    reason: `ظاهر في ${PAYROLL_LABEL} في ${inLastTwo.map((m) => `شهر ${m}`).join(' و ')} — راجعنا ${PAYROLL_LABEL}`,
    matched_by: matchedBy,
    months: inLastTwo,
    sources,
  };
}
