// Dynamic activity status. Fixed rules, no AI, nothing is written to the database.
//
// Rules (Hassan, 2026-12-04, refined 2026-12-07):
//  1. Resignation wins, inside the account that records it: a row in
//     resignation_records that carries a date, a last working day or a type, read
//     from the account it was uploaded into => "resigned" (Hassan, 2026-12-16).
//     An empty row is not a resignation, and another account's row is not his.
//  2. Not active when he is absent from the last two payroll months that really
//     exist for his own account AND is not registered in شيت الرزاين.
//  3. Otherwise active. A gap in the middle does NOT matter (Hassan, 2026-12-07):
//     only the last two available months of his own account decide.
//  5. Everything is read from the months that really exist in the payroll table
//     for that account. No hard-coded months: a new month is picked up by itself.
//  6. Match by national ID. If that fails, match by employee code inside the same
//     account AND the same four-part name. Both must match. Nothing else.
//  7. Accounts with no payroll data are not judged ("no_data").
//  8. Resignation and شيت الرزاين are matched by national ID only (Hassan,
//     2026-12-09): no name match, no four-part-name fallback. A name that
//     happens to look alike is not an identity.
//  9. The resignation date shown on a card is the one the resignation sheet
//     records for him, and only when its rows agree on a single date.
import { supabaseService } from '@/lib/supabaseServer';
import { resignationDateByNid } from '@/lib/sheetDates';
import { resignationsFromLatestImport, resignationIsRecorded, type SourceRowLike } from '@/lib/profileScope';
import { fetchAllRows, fetchAllRowsParallel } from '@/lib/pagedSelect';

export type ActivityState = 'active' | 'not_active' | 'resigned' | 'no_data';
export type Activity = {
  state: ActivityState;
  reason: string;
  matched_by?: 'national_id' | 'code+name';
  months: string[]; // the months he is actually in, out of the account's last two, e.g. "9/2026"
  sources: string[]; // e.g. "مرتبات"
  /** the resignation date the resignation sheet records for him, when its rows agree on one */
  resignation_date?: string | null;
};

const PAYROLL_LABEL = 'ورقة المرتبات';
const REZAIN_LABEL = 'ورقة الرزاين';
const RESIGNATION_LABEL = 'ورقة الاستقالات (RES)';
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
  /**
   * national id -> the accounts whose resignation sheet records a resignation for
   * him. A resignation row belongs to the account it was uploaded into, so a Modern
   * row never marks a Gas employee (Hassan, 2026-12-16).
   */
  resignedAccounts: Map<string, Set<number>>;
  /** national id -> the single resignation date the sheet records, null when none or two */
  resignedDates: Map<string, string | null>;
  rezainNids: Set<string>;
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

type ResignationFactRow = SourceRowLike & {
  national_id?: string | null;
  resignation_date?: string | null;
  last_working_day?: string | null;
  resignation_type?: string | null;
  import_id?: string | null;
};

const RESIGNATION_COLS = 'national_id, resignation_date, last_working_day, resignation_type, import_id';

/**
 * Every resignation the sheets really record, with the account each row was
 * uploaded into.
 *
 * Two filters, both from Hassan's rule of 2026-12-16:
 *   1. a row counts only when it records a resignation (a date, a last working
 *      day or a type). An empty row in RES. is a name the sheet lists, not a
 *      resignation, and it used to print «استقالة» on the card;
 *   2. a row belongs to the account it was uploaded into (import_logs.account_id),
 *      so a Modern row never marks a Gas employee who shares his national id.
 * A row whose account nothing proves is kept out of every account and counted.
 */
async function loadResignationFacts(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  nid?: string
): Promise<{ nids: Set<string>; dates: Map<string, string | null>; accounts: Map<string, Set<number>> }> {
  let rows: ResignationFactRow[] = [];
  try {
    if (nid) {
      const { data } = await sb.from('resignation_records').select(RESIGNATION_COLS).eq('national_id', nid).limit(50);
      rows = (data || []) as ResignationFactRow[];
    } else {
      rows = await fetchAllRows<ResignationFactRow>((from, to) =>
        sb.from('resignation_records').select(RESIGNATION_COLS).not('national_id', 'is', null).order('id', { ascending: true }).range(from, to)
      );
    }
  } catch {
    return { nids: new Set<string>(), dates: new Map<string, string | null>(), accounts: new Map<string, Set<number>>() };
  }

  const recorded = rows.filter((r) => resignationIsRecorded(r) && String(r.national_id ?? '').trim());

  // The account each row came from: the import it was read by, nothing else.
  const importIds = [...new Set(recorded.map((r) => String(r.import_id ?? '')).filter(Boolean))];
  const accountByImport = new Map<string, number>();
  for (let i = 0; i < importIds.length; i += 200) {
    try {
      const { data } = await sb.from('import_logs').select('id, account_id').in('id', importIds.slice(i, i + 200));
      for (const log of (data || []) as { id: string | number; account_id: number | null }[]) {
        if (log.account_id !== null && log.account_id !== undefined) accountByImport.set(String(log.id), Number(log.account_id));
      }
    } catch {
      // The upload record could not be read: the rows stay unattributed, and an
      // unattributed resignation marks nobody.
    }
  }

  // A row from an older resignation upload of the same account is cancelled by the
  // newer one (Hassan, 2026-12-16): the import never deletes rows.
  const latest = await latestResignationImportByAccount(sb, [...new Set([...accountByImport.values()])]);
  const kept = resignationsFromLatestImport(recorded, (id) => accountByImport.get(String(id ?? '')) ?? null, latest);

  const nids = new Set<string>();
  const accounts = new Map<string, Set<number>>();
  for (const r of kept) {
    const n = String(r.national_id ?? '').trim();
    nids.add(n);
    const a = accountByImport.get(String(r.import_id ?? ''));
    if (a === undefined) continue;
    const set = accounts.get(n) ?? new Set<number>();
    set.add(a);
    accounts.set(n, set);
  }
  return { nids, dates: resignationDateByNid(kept), accounts };
}


/**
 * The newest resignation-sheet upload of each account, from the upload records.
 *
 * A resignation row from an older upload of the same account is cancelled: the
 * import never deletes rows, so a row the newer file no longer has stayed behind
 * and kept marking the person resigned (Hassan, 2026-12-16).
 */
export async function latestResignationImportByAccount(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  accountIds: number[]
): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const ids = [...new Set(accountIds.filter((a) => Number.isFinite(a) && a > 0))];
  if (!ids.length) return out;
  try {
    const { data } = await sb
      .from('import_logs')
      .select('id, account_id, created_at')
      .eq('source_type', 'res')
      .in('account_id', ids)
      .order('created_at', { ascending: false });
    for (const log of (data || []) as { id: string | number; account_id: number | null }[]) {
      const account = Number(log.account_id);
      if (!Number.isFinite(account) || out.has(account)) continue; // newest first
      out.set(account, String(log.id));
    }
  } catch {
    // No upload record readable: nothing is cancelled on a guess.
  }
  return out;
}

let cache: ActivityContext | null = null;
let inflight: Promise<ActivityContext> | null = null;

/**
 * The same context, but only the last two months of the accounts asked for.
 * The activity rule reads the two most recent months that exist for the account,
 * so older rows can never change a verdict — and reading the whole table cost
 * the employee list ~60 s on a cold start (measured 2026-12-08).
 */
/**
 * The same context, but only the last two months of the accounts asked for.
 * The activity rule reads the two most recent months that exist for an account,
 * so older rows can never change a verdict, and reading the whole table cost the
 * employee list about 60 s on a cold start (measured 2026-12-08).
 */
export async function loadActivityContextRecent(accountIds: number[]): Promise<ActivityContext> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb: any = supabaseService;
  const accounts = new Map<number, AccountCtx>();
  const monthsByAccount = new Map<number, string[]>();
  await Promise.all(accountIds.map(async (accountId) => {
    const months = await lastTwoPayrollMonths(sb, accountId);
    if (months.length) monthsByAccount.set(accountId, months);
  }));

  const pairs = new Set<string>();
  for (const months of monthsByAccount.values()) for (const k of months) pairs.add(k);
  for (const [accountId, months] of monthsByAccount) {
    accounts.set(accountId, {
      months,
      latest: months[months.length - 1] ?? '',
      byNid: new Map(),
      byCode: new Map(),
      codeNames: new Map(),
    });
  }

  if (pairs.size && accounts.size) {
    const orFilter = [...pairs].map((k) => {
      const [m, y] = k.split('/').map(Number);
      return `and(period_year.eq.${y},period_month.eq.${m})`;
    }).join(',');
    type MonthRowRow = {
      account_id: number;
      national_id: string | null;
      employee_code: string | null;
      employee_name: string | null;
      period_year: number;
      period_month: number;
    };
    // One read per sheet for both accounts, pages together rather than in turn.
    for (const table of ['monthly_payroll_records', 'monthly_insurance_records'] as const) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const filtered = (q: any) => q.in('account_id', [...accounts.keys()]).or(orFilter);
      const rows = await fetchAllRowsParallel<MonthRowRow>(
        (from, to, withCount) => filtered(sb.from(table)
          .select(
            'account_id, national_id, employee_code, employee_name, period_year, period_month',
            withCount ? { count: 'exact' } : undefined
          )
          .order('id', { ascending: true })
          .range(from, to)),
        1000,
        16
      );
      for (const r of rows) {
        const ctx = accounts.get(Number(r.account_id));
        if (!ctx) continue;
        const key = ym(Number(r.period_year), Number(r.period_month));
        if (!ctx.months.includes(key)) continue;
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
    }
  }

  const resignation = await loadResignationFacts(sb);
  const resignedNids = resignation.nids;
  const resignedDates = resignation.dates;
  const resignedAccounts = resignation.accounts;

  let rezainNids = new Set<string>();
  let rezainLoaded = false;
  try {
    const rez = await fetchAllRows<{ national_id: string | null; person_name: string | null }>(
      (from, to) => sb.from('rezain_records').select('national_id, person_name').order('id', { ascending: true }).range(from, to)
    );
    rezainLoaded = true;
    rezainNids = new Set(rez.map((r) => String(r.national_id ?? '').trim()).filter(Boolean));
  } catch {
    rezainLoaded = false;
  }

  return { accounts, resignedNids, resignedAccounts, resignedDates, rezainNids, rezainLoaded, loadedAt: Date.now() };
}

export async function loadActivityContext(): Promise<ActivityContext> {
  if (cache && Date.now() - cache.loadedAt < Number(process.env.ACTIVITY_TTL_MS ?? 15 * 60_000)) return cache;
  // Two first requests on the same instance used to each start the seven-account
  // read. They now share one promise (2026-12-07).
  if (inflight) return inflight;
  inflight = buildActivityContext().then(
    (ctx) => { inflight = null; return ctx; },
    (err) => { inflight = null; throw err; }
  );
  return inflight;
}

async function buildActivityContext(): Promise<ActivityContext> {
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

  const resignation = await loadResignationFacts(sb);
  const resignedNids = resignation.nids;
  const resignedDates = resignation.dates;
  const resignedAccounts = resignation.accounts;

  // شيت الرزاين: the tracker of insurance forms in hand / in progress. A person
  // registered there is not treated as a leaver by the payroll test alone.
  let rezainNids = new Set<string>();
  let rezainLoaded = false;
  try {
    const rez = await fetchAllRows<{ national_id: string | null; person_name: string | null }>(
      (from, to) => sb.from('rezain_records').select('national_id, person_name').order('id', { ascending: true }).range(from, to)
    );
    rezainLoaded = true;
    rezainNids = new Set(rez.map((r) => String(r.national_id ?? '').trim()).filter(Boolean));
  } catch {
    // The source does not exist yet: the rule then says only what it could check.
    rezainLoaded = false;
  }

  cache = { accounts, resignedNids, resignedAccounts, resignedDates, rezainNids, rezainLoaded, loadedAt: Date.now() };
  return cache;
}

export type ActivityInput = { company_account: string | null; employee_code: string | null; national_id: string | null; employee_name: string | null };

export function computeActivity(p: ActivityInput, ctx: ActivityContext): Activity {
  const nid = String(p.national_id ?? '').trim();
  const accountId = accountIdOf(p.company_account);
  // A resignation counts inside the account that records it (Hassan, 2026-12-16).
  // With no account for this person there is nothing to contradict the row, so a
  // recorded resignation still stands.
  const resignedIn = nid ? ctx.resignedAccounts?.get(nid) : undefined;
  const resignedHere = Boolean(nid) && ctx.resignedNids.has(nid) &&
    (accountId === null ? true : Boolean(resignedIn?.has(accountId)));
  if (resignedHere) {
    return {
      state: 'resigned',
      reason: `مسجل باستقالة في ${RESIGNATION_LABEL}`,
      months: [],
      sources: [],
      // The sheet's own date, and only when its rows agree on one (rule 9).
      resignation_date: ctx.resignedDates?.get(nid) ?? null,
    };
  }
  const a = accountId ? ctx.accounts.get(accountId) : undefined;
  if (!a) {
    return { state: 'no_data', reason: 'لا توجد بيانات مرتبات لهذا الـ Account في البرنامج', months: [], sources: [] };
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

  // National id only (rule 8). A four-part name is not an identity: two of the
  // six name matches here landed on a شيت الرزاين row belonging to neither man.
  const inRezain = !!nid && ctx.rezainNids.has(nid);

  // Test 1: absent from the last two months of his account (and not in الرزاين).
  if (!inLastTwo.length) {
    if (inRezain) {
      return {
        state: 'active',
        reason: `لا يوجد مرتب في ${lastTwo.map((m) => `شهر ${m}`).join(' ولا ')}، لكنه مسجل في ${REZAIN_LABEL}`,
        matched_by: matchedBy,
        months: lastTwo,
        sources,
      };
    }
    return {
      state: 'not_active',
      reason: `لا يوجد مرتب في ${lastTwo.map((m) => `شهر ${m}`).join(' ولا ')}، وغير مسجل في ${REZAIN_LABEL}`,
      matched_by: matchedBy,
      months: lastTwo,
      sources,
    };
  }

  // Name only the months he is actually in. The window is the last two months,
  // but a person can appear in one of them, and this sentence used to claim both.
  return {
    state: 'active',
    reason: `ظاهر في ${PAYROLL_LABEL} في ${inLastTwo.map((m) => `شهر ${m}`).join(' و ')}`,
    matched_by: matchedBy,
    months: inLastTwo,
    sources,
  };
}


// Per-person activity context --------------------------------------------------
// A national-id search needs ONE person's activity, not the payroll table.
// Building the table-wide cache for a single search cost 76 paged reads and
// 11.2 s of database time on a cold instance (measured 2026-12-07), so a
// single-person search reads only:
//   - the account's last two payroll months, index (account_id, period_year, period_month), 0.05 ms
//   - that person's own payroll rows by national id, index idx_payroll_nat_id, 0.11 ms
//   - his employee-code rows, only for the code+name fallback, index idx_payroll_code
//   - his resignation row, index idx_res_nat_id
//   - شيت الرزاين: 211 rows in one page, read whole so the name normalisation is unchanged
// computeActivity and its text are untouched: only where the rows come from changes.
type PayrollKeyRow = {
  national_id: string | null;
  employee_code: string | null;
  employee_name: string | null;
  period_year: number;
  period_month: number;
};

function addPayrollKeyRow(ctx: AccountCtx, r: PayrollKeyRow): void {
  if (!r.period_year || !r.period_month) return;
  const key = ym(Number(r.period_year), Number(r.period_month));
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

/** The last two payroll months that really exist for the account, oldest first. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function lastTwoPayrollMonths(sb: any, accountId: number): Promise<string[]> {
  // Every read is an index range on (account_id, period_year, period_month):
  // the newest month, then the newest month before it inside the same year, and
  // only if that is empty the newest month of an earlier year. A month that does
  // not exist for the account is never invented, which is what the rule needs.
  type MRow = { period_year: number; period_month: number };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const one = async (q: any): Promise<MRow | null> => {
    const { data, error } = await q;
    if (error) throw new Error(`payroll months read failed: ${error.message}`);
    return ((data || []) as MRow[])[0] || null;
  };
  const base = () => sb.from('monthly_payroll_records').select('period_year, period_month').eq('account_id', accountId);

  const latest = await one(base().order('period_year', { ascending: false }).order('period_month', { ascending: false }).limit(1));
  if (!latest || !latest.period_year || !latest.period_month) return [];
  const y = Number(latest.period_year);
  const m = Number(latest.period_month);

  let prev = await one(base().eq('period_year', y).lt('period_month', m).order('period_month', { ascending: false }).limit(1));
  if (!prev) {
    prev = await one(base().lt('period_year', y).order('period_year', { ascending: false }).order('period_month', { ascending: false }).limit(1));
  }

  const months = [ym(y, m)];
  if (prev && prev.period_year && prev.period_month) months.unshift(ym(Number(prev.period_year), Number(prev.period_month)));
  return months;
}

// An account's last two payroll months are account-level facts: they change only
// when a new month is imported, never per person. Cached on the same window as
// the rest of the app, so a person's context costs one round trip, not three.
const accountMonthsCache = new Map<number, { months: string[]; at: number }>();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function lastTwoPayrollMonthsCached(sb: any, accountId: number): Promise<string[]> {
  const hit = accountMonthsCache.get(accountId);
  if (hit && Date.now() - hit.at < Number(process.env.ACTIVITY_TTL_MS ?? 15 * 60_000)) return hit.months;
  const months = await lastTwoPayrollMonths(sb, accountId);
  // An account with no payroll yet is not cached: its first import must show up
  // immediately, not when the window turns over.
  if (months.length) accountMonthsCache.set(accountId, { months, at: Date.now() });
  return months;
}

/** One account, read for one person only: its last two months and his rows. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function personAccountCtx(sb: any, accountId: number, nid: string, rawCode: string): Promise<AccountCtx> {
  const months = await lastTwoPayrollMonthsCached(sb, accountId);
  const ctx: AccountCtx = { months, latest: months[months.length - 1] || '', byNid: new Map(), byCode: new Map(), codeNames: new Map() };
  const reads: Promise<void>[] = [];
  if (nid) {
    reads.push((async () => {
      const { data } = await sb.from('monthly_payroll_records')
        .select('national_id, employee_code, employee_name, period_year, period_month')
        .eq('account_id', accountId)
        .eq('national_id', nid)
        .limit(1000);
      for (const r of (data || []) as PayrollKeyRow[]) addPayrollKeyRow(ctx, r);
    })());
  }
  if (rawCode) {
    reads.push((async () => {
      const { data } = await sb.from('monthly_payroll_records')
        .select('national_id, employee_code, employee_name, period_year, period_month')
        .eq('account_id', accountId)
        .eq('employee_code', rawCode)
        .limit(1000);
      for (const r of (data || []) as PayrollKeyRow[]) addPayrollKeyRow(ctx, r);
    })());
  }
  await Promise.all(reads);
  return ctx;
}

// A person's context is a handful of read-only queries; a search asks for the
// same person again on every keystroke-complete, every period change and every
// card reopen. Cached for the same window as the table-wide context, so a repeat
// costs nothing and a fresh import shows up when the window turns over.
const personCache = new Map<string, { ctx: ActivityContext; at: number }>();
const personKey = (p: ActivityInput) =>
  `${String(p.national_id ?? '').trim()}|${String(p.employee_code ?? '').trim()}|${String(p.company_account ?? '').trim()}`;

export async function loadActivityContextForPerson(p: ActivityInput): Promise<ActivityContext> {
  const key = personKey(p);
  const hit = personCache.get(key);
  if (hit && Date.now() - hit.at < Number(process.env.ACTIVITY_TTL_MS ?? 15 * 60_000)) return hit.ctx;
  const ctx = await buildPersonContext(p);
  personCache.set(key, { ctx, at: Date.now() });
  return ctx;
}

async function buildPersonContext(p: ActivityInput): Promise<ActivityContext> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb: any = supabaseService;
  const nid = String(p.national_id ?? '').trim();
  const rawCode = String(p.employee_code ?? '').trim();
  const accountId = accountIdOf(p.company_account);
  const accounts = new Map<number, AccountCtx>();

  const resignationP = (async (): Promise<{ nids: Set<string>; dates: Map<string, string | null>; accounts: Map<string, Set<number>> }> => {
    if (!nid) return { nids: new Set<string>(), dates: new Map<string, string | null>(), accounts: new Map<string, Set<number>>() };
    return loadResignationFacts(sb, nid);
  })();

  const rezainP = (async (): Promise<{ nids: Set<string>; loaded: boolean }> => {
    try {
      const { data, error } = await sb.from('rezain_records').select('national_id').limit(1000);
      if (error) return { nids: new Set<string>(), loaded: false };
      const rows = (data || []) as Array<{ national_id: string | null }>;
      return {
        nids: new Set(rows.map((r) => String(r.national_id ?? '').trim()).filter(Boolean)),
        loaded: true,
      };
    } catch {
      return { nids: new Set<string>(), loaded: false };
    }
  })();

  const accountP = (async (): Promise<void> => {
    if (!accountId) return;
    accounts.set(accountId, await personAccountCtx(sb, accountId, nid, rawCode));
  })();

  const [resignation, rez] = await Promise.all([resignationP, rezainP, accountP]);

  return {
    accounts,
    resignedNids: resignation.nids,
    resignedAccounts: resignation.accounts,
    resignedDates: resignation.dates,
    rezainNids: rez.nids,
    rezainLoaded: rez.loaded,
    loadedAt: Date.now(),
  };
}

/**
 * The same per-person context, merged for a small batch (a national-id search
 * can carry more than one id, and one person can sit in two accounts).
 */
export async function loadActivityContextForPeople(people: ActivityInput[]): Promise<ActivityContext> {
  const ctxs = await Promise.all(people.map((p) => loadActivityContextForPerson(p)));
  const accounts = new Map<number, AccountCtx>();
  const resignedNids = new Set<string>();
  const resignedAccounts = new Map<string, Set<number>>();
  const resignedDates = new Map<string, string | null>();
  const rezainNids = new Set<string>();
  let rezainLoaded = false;
  for (const ctx of ctxs) {
    ctx.resignedNids.forEach((n) => resignedNids.add(n));
    ctx.resignedAccounts?.forEach((set, n) => {
      const t = resignedAccounts.get(n) ?? new Set<number>();
      set.forEach((a) => t.add(a));
      resignedAccounts.set(n, t);
    });
    ctx.resignedDates?.forEach((d, n) => resignedDates.set(n, d));
    ctx.rezainNids.forEach((n) => rezainNids.add(n));
    if (ctx.rezainLoaded) rezainLoaded = true;
    ctx.accounts.forEach((a, id) => {
      const cur = accounts.get(id);
      if (!cur) { accounts.set(id, a); return; }
      if (a.months.length > cur.months.length) { cur.months = a.months; cur.latest = a.latest; }
      a.byNid.forEach((set, k) => {
        const t = cur.byNid.get(k) ?? new Set<string>();
        set.forEach((m) => t.add(m));
        cur.byNid.set(k, t);
      });
      a.byCode.forEach((set, k) => {
        const t = cur.byCode.get(k) ?? new Set<string>();
        set.forEach((m) => t.add(m));
        cur.byCode.set(k, t);
      });
      a.codeNames.forEach((set, k) => {
        const t = cur.codeNames.get(k) ?? new Set<string>();
        set.forEach((n) => t.add(n));
        cur.codeNames.set(k, t);
      });
    });
  }
  return { accounts, resignedNids, resignedAccounts, resignedDates, rezainNids, rezainLoaded, loadedAt: Date.now() };
}

/**
 * Add one more account to a per-person context. The account a search finally
 * lands on can be decided after the context is built (وارد التأمين, the master
 * row, or the account resolver), so the decided account is read the same way
 * before the rule is applied. A no-op when the account is already there.
 */
export async function addAccountToPersonContext(ctx: ActivityContext, p: ActivityInput): Promise<ActivityContext> {
  const accountId = accountIdOf(p.company_account);
  if (!accountId || ctx.accounts.has(accountId)) return ctx;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb: any = supabaseService;
  ctx.accounts.set(accountId, await personAccountCtx(
    sb,
    accountId,
    String(p.national_id ?? '').trim(),
    String(p.employee_code ?? '').trim()
  ));
  return ctx;
}

/**
 * Does this account's newest resignation sheet still record a resignation for him?
 *
 * One answer for every screen: the row must record a resignation, it must belong to
 * his account, and it must come from that account's newest resignation upload. A row
 * from another account, an empty row, or a row the newer file dropped all answer no.
 */
export async function currentResignationFor(
  nationalId: string | null | undefined,
  accountId: number | null
): Promise<{ found: boolean; date: string | null }> {
  const nid = String(nationalId ?? '').trim();
  if (!nid || accountId === null) return { found: false, date: null };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb: any = supabaseService;
  let rows: ResignationFactRow[] = [];
  try {
    const { data } = await sb.from('resignation_records').select(RESIGNATION_COLS).eq('national_id', nid).limit(50);
    rows = (data || []) as ResignationFactRow[];
  } catch {
    return { found: false, date: null };
  }
  const recorded = rows.filter((r) => resignationIsRecorded(r));
  if (!recorded.length) return { found: false, date: null };
  const importIds = [...new Set(recorded.map((r) => String(r.import_id ?? '')).filter(Boolean))];
  const accountByImport = new Map<string, number>();
  try {
    const { data } = await sb.from('import_logs').select('id, account_id').in('id', importIds);
    for (const log of (data || []) as { id: string | number; account_id: number | null }[]) {
      if (log.account_id !== null && log.account_id !== undefined) accountByImport.set(String(log.id), Number(log.account_id));
    }
  } catch {
    return { found: false, date: null };
  }
  const latest = await latestResignationImportByAccount(sb, [accountId]);
  const kept = resignationsFromLatestImport(
    recorded.filter((r) => accountByImport.get(String(r.import_id ?? '')) === accountId),
    (id) => accountByImport.get(String(id ?? '')) ?? null,
    latest
  );
  if (!kept.length) return { found: false, date: null };
  return { found: true, date: resignationDateByNid(kept).get(nid) ?? null };
}
