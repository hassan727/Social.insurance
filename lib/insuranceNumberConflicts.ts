import { supabaseService } from './supabaseServer';
import { visibleAccountOf } from './visibleAccounts';

/**
 * Insurance-number conflicts, computed from the real sources on every refresh
 * (owner rule, 2026-12-13): an empty value stays empty and is never guessed; a
 * value is checked against its repetition in every sheet and tab before it is
 * judged; and the value that repeats most is the correct one, with the odd one
 * out shown as the conflict.
 *
 * Sources, as the owner named them:
 *   - the master row (employees_master.insurance_number)
 *   - the insurance invoices (monthly_insurance_records, one row per month)
 *   - the sheet tabs that carry «الرقم التامينى»: Social.insurance and New for
 *     غاز مصر, Social.insurance for مودرن, plus شغل تامينات and
 *     ارقام وارد التامين for each account.
 *
 * Only غاز مصر and مودرن are read. A person is judged by his national id, and
 * a row without a valid national id cannot be attributed to anyone, so it is
 * left out rather than guessed onto a person.
 */

export type InsuranceSourceRef = {
  /** Human label: the tab or the invoice month. */
  label: string;
  /** The tab name, null for an invoice. */
  sheet: string | null;
  /** The row inside that tab, null for an invoice. */
  row: number | null;
};

export type InsuranceValue = {
  value: string;
  count: number;
  sources: InsuranceSourceRef[];
  /** Other people whose master row already carries this number: never adopt it blindly. */
  heldBy: { nationalId: string; employeeName: string | null }[];
};

export type InsuranceNumberConflict = {
  nationalId: string;
  employeeId: string | null;
  employeeName: string | null;
  employeeCode: string | null;
  account: string;
  masterValue: string;
  values: InsuranceValue[];
  /** The value that repeats most, null on a tie. */
  winner: string | null;
  winnerCount: number;
  total: number;
};

type TabSpec = { id: string; name: string; account: 1 | 2 };

const TABS: TabSpec[] = [
  { id: '78ff41eb-1a06-432c-a038-2f9a0403a195', name: 'Social.insurance', account: 1 },
  { id: 'e6666e3f-2731-41f8-956a-fef3a12cabb2', name: 'New', account: 1 },
  { id: '114f2d6b-b9c3-4f77-8403-e821e5b0c134', name: 'شغل تامينات', account: 1 },
  { id: 'c3b5ec4b-efcb-42ea-8795-532da513397a', name: 'ارقام وارد التامين', account: 1 },
  { id: '931a52bf-146c-492b-81d9-fa28cae43aef', name: 'Social.insurance', account: 2 },
  { id: '8f4ea084-2fe7-46ef-9683-22f25b8f7be1', name: 'ارقام وارد التامين (من EGYPT GAS)', account: 2 },
];

/** A national id is 14 digits; an insurance number is digits only, leading zeros dropped. */
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const nidOf = (v: unknown) => {
  const d = digits(v);
  return d.length === 14 ? d : '';
};
const insOf = (v: unknown) => {
  const d = digits(v);
  return d.replace(/^0+/, '');
};

const PAGE = 1000;
/**
 * Read a table page by page. Pages are fetched four at a time and the read stops
 * on the first short page: the invoice table is 58 pages, and asking Postgres for
 * an exact count plus deep offsets on it timed out on the serverless runtime
 * (2026-12-13). Every query here is filtered to a month or a tab, so each one
 * reads a small slice.
 */
async function readAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<T[]> {
  const out: T[] = [];
  const STEP = 4;
  for (let base = 0; base < 200000; base += PAGE * STEP) {
    const ranges = Array.from({ length: STEP }, (_, i) => [base + i * PAGE, base + i * PAGE + PAGE - 1] as [number, number]);
    const pages = await Promise.all(ranges.map(([a, b]) => build(a, b)));
    let short = false;
    for (const p of pages) {
      if (p.error) throw new Error(p.error.message);
      const rows = (p.data || []) as T[];
      out.push(...rows);
      if (rows.length < PAGE) { short = true; break; }
    }
    if (short) break;
  }
  return out;
}

type Collected = {
  at: number;
  conflicts: InsuranceNumberConflict[];
  scanned: { people: number; rows: number; sources: string[] };
};

let cache: Collected | null = null;
const TTL_MS = 30 * 60_000;

/**
 * Every (national id -> insurance number) pair in every source, then the people
 * whose sources disagree. Cached for half an hour: the inputs only change when a
 * file is imported or a value is saved, and the read is wide.
 */
export async function findInsuranceNumberConflicts(): Promise<Collected> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache;

  // 1) The master rows of the two accounts.
  const masters = await readAll<{ id: string; national_id: string | null; employee_code: string | null; employee_name: string | null; insurance_number: string | null; company_account: string | null }>(
    (from, to) => supabaseService
      .from('employees_master')
      .select('id, national_id, employee_code, employee_name, insurance_number, company_account')
      .in('account_id', [1, 2])
      .not('national_id', 'is', null)
      .order('id')
      .range(from, to)
  );

  type Pair = { nid: string; value: string; ref: InsuranceSourceRef };
  const pairs: Pair[] = [];

  for (const m of masters) {
    const nid = nidOf(m.national_id);
    const value = insOf(m.insurance_number);
    if (!nid || !value) continue;
    pairs.push({ nid, value, ref: { label: 'السجل الأساسي للموظف', sheet: null, row: null } });
  }

  // 2) The insurance invoices, one month at a time: a filtered month is a few
  //    thousand rows, while one range over all 58k rows times out.
  type InvRow = { national_id: string | null; insurance_number: string | null; period_year: number | null; period_month: number | null };
  const invoices: InvRow[] = [];
  for (let m = 1; m <= 12; m++) {
    const rows = await readAll<InvRow>(
      (from, to) => supabaseService
        .from('monthly_insurance_records')
        .select('national_id, insurance_number, period_year, period_month')
        .in('account_id', [1, 2])
        .eq('period_month', m)
        .not('insurance_number', 'is', null)
        .order('id')
        .range(from, to)
    );
    invoices.push(...rows);
  }
  for (const r of invoices) {
    const nid = nidOf(r.national_id);
    const value = insOf(r.insurance_number);
    if (!nid || !value) continue;
    pairs.push({ nid, value, ref: { label: `فاتورة تأمينات ${r.period_month}/${r.period_year}`, sheet: null, row: null } });
  }

  // 3) The sheet tabs that carry an insurance number, read as (id, row, value) only.
  for (const tab of TABS) {
    const rows = await readAll<{ row_number: number | null; row_national_id: string | null; ins: string | null }>(
      (from, to) => supabaseService
        .from('sheet_data')
        .select('row_number, row_national_id, ins:row_data->>الرقم التامينى')
        .eq('sheet_id', tab.id)
        .order('row_number')
        .range(from, to)
    );
    for (const r of rows) {
      const nid = nidOf(r.row_national_id);
      const value = insOf(r.ins);
      if (!nid || !value) continue;
      pairs.push({ nid, value, ref: { label: tab.name, sheet: tab.name, row: r.row_number ?? null } });
    }
  }

  // 4) The people whose sources disagree.
  const byPerson = new Map<string, Pair[]>();
  for (const p of pairs) {
    const list = byPerson.get(p.nid) ?? [];
    list.push(p);
    byPerson.set(p.nid, list);
  }

  const masterByNid = new Map<string, (typeof masters)[number]>();
  const holdersOf = new Map<string, { nationalId: string; employeeName: string | null }[]>();
  for (const m of masters) {
    const nid = nidOf(m.national_id);
    if (nid && !masterByNid.has(nid)) masterByNid.set(nid, m);
    const v = insOf(m.insurance_number);
    if (v && nid) {
      const list = holdersOf.get(v) ?? [];
      list.push({ nationalId: nid, employeeName: m.employee_name ?? null });
      holdersOf.set(v, list);
    }
  }

  const conflicts: InsuranceNumberConflict[] = [];
  for (const [nid, list] of byPerson) {
    const groups = new Map<string, InsuranceValue>();
    for (const p of list) {
      const g = groups.get(p.value) ?? { value: p.value, count: 0, sources: [], heldBy: [] };
      g.count += 1;
      // One entry per place: the master once, a month once, a tab row once.
      const key = `${p.ref.label}|${p.ref.row ?? ''}`;
      if (!g.sources.some((s) => `${s.label}|${s.row ?? ''}` === key)) g.sources.push(p.ref);
      groups.set(p.value, g);
    }
    if (groups.size < 2) continue;

    const values = [...groups.values()]
      .map((g) => ({ ...g, heldBy: (holdersOf.get(g.value) ?? []).filter((h) => h.nationalId !== nid) }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
    // A number that already belongs to another person is not a winner: two
    // people would end up with one insurance number (found on 2026-12-13).
    const tie = values.length > 1 && values[0].count === values[1].count;
    const blocked = !tie && values[0].heldBy.length > 0;
    const m = masterByNid.get(nid);
    conflicts.push({
      nationalId: nid,
      employeeId: m?.id ?? null,
      employeeName: m?.employee_name ?? null,
      employeeCode: m?.employee_code ?? null,
      account: visibleAccountOf(m?.company_account) ?? '',
      masterValue: insOf(m?.insurance_number),
      values,
      winner: tie || blocked ? null : values[0].value,
      winnerCount: tie || blocked ? 0 : values[0].count,
      total: list.length,
    });
  }

  conflicts.sort((a, b) => b.total - a.total || a.nationalId.localeCompare(b.nationalId));

  cache = {
    at: Date.now(),
    conflicts,
    scanned: { people: byPerson.size, rows: pairs.length, sources: ['السجل الأساسي للموظف', 'فواتير التأمينات', ...TABS.map((t) => t.name)] },
  };
  return cache;
}

/** Forget the cache after a value is saved, so the next read reflects it. */
export function invalidateInsuranceNumberConflicts() {
  cache = null;
}
