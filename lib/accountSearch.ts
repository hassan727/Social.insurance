// Search by performance code, name, operating no, SAP code or internal id.
// Every result is ONE employee record inside ONE account. Nothing is merged
// across accounts and nothing is merged by code, name or NID. A code that
// exists in several accounts returns one labeled result per account.
// Month lighting is computed per record inside its own account using the
// account's own rule (lib/monthLighting.ts), never per code.

import { supabaseService } from '@/lib/supabaseServer';
import { buildLitMonths, type MonthRow } from '@/lib/monthLighting';
import { computeActivity, loadActivityContextRecent, type ActivityContext } from '@/lib/activityStatus';
import type { SearchCandidate } from '@/lib/lookupService';
import { nidProblem, holdReason } from '@/lib/reviewFlags';
import { checkNationalId } from '@/lib/nationalId';

type AccountRow = { id: number; account_code: string; account_name: string; aliases: string[] | null };
type MasterRow = {
  id: string; account_id: number | null; employee_code: string | null; national_id: string | null;
  employee_name: string | null; operating_no: string | null; person_id: string | null; person_uid: string | null;
  current_status: string | null; insurance_status: string | null; current_job_title: string | null;
  insurance_number: string | null; hire_date: string | null; phone_number: string | null;
};
type PayRow = {
  account_id: number; employee_code: string | null; employee_name: string | null; national_id: string | null;
  person_id: string | null; period_year: number; period_month: number; sap_code: string | null;
  review_status?: string | null; note?: string | null;
};

const MAX_CARDS = 60;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NID_RE = /^[0-9]{14}$/;
/**
 * The activity context a search needs: the last two months of the two accounts the
 * app shows, read once per instance instead of the whole payroll table.
 *
 * Why not getSnapshot(): that reads every master row (3,200) and then pages through
 * the whole payroll table by offset/limit (measured 2026-12-25: 16.2 s on the first
 * name search of a fresh instance). A search already knows the people it found; it
 * needs the months they were paid in, not every row in the database.
 */
const ACTIVITY_ACCOUNTS = [1, 2]; // غاز مصر, مودرن جاز — the only accounts the app shows
let recentActivityCache: { ctx: ActivityContext; at: number } | null = null;
let recentActivityInflight: Promise<ActivityContext> | null = null;

async function recentActivityContext(): Promise<ActivityContext> {
  const ttl = Number(process.env.ACTIVITY_TTL_MS ?? 15 * 60_000);
  if (recentActivityCache && Date.now() - recentActivityCache.at < ttl) return recentActivityCache.ctx;
  if (!recentActivityInflight) {
    recentActivityInflight = loadActivityContextRecent(ACTIVITY_ACCOUNTS)
      .then((ctx) => {
        recentActivityCache = { ctx, at: Date.now() };
        return ctx;
      })
      .finally(() => { recentActivityInflight = null; });
  }
  return recentActivityInflight;
}

export function normName(s: string | null | undefined): string {
  return String(s || '')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// Spelling-tolerant ilike pattern: alef/hamza, yaa/alef-maqsura and taa-marbuta/haa variants match each other.
function namePattern(safe: string): string {
  return '%' + safe
    .replace(/[أإآا]/g, '_')
    .replace(/[ىي]/g, '_')
    .replace(/[ةه]/g, '_')
    .replace(/\s+/g, '%') + '%';
}

export function resolveScope(accounts: AccountRow[], scope: string | null | undefined): number | null {
  const s = String(scope || '').trim().toLowerCase();
  if (!s || s === 'all') return null;
  const m = accounts.find((a) =>
    String(a.id) === s || a.account_code.toLowerCase() === s ||
    (Array.isArray(a.aliases) && a.aliases.some((x) => x.trim().toLowerCase() === s)));
  return m ? m.id : -1; // -1 = unknown scope, matches nothing
}

export async function searchRecords(term: string, scope?: string | null, mode?: 'nid' | 'code' | 'name'): Promise<SearchCandidate[]> {
  const safe = String(term || '').replace(/[%_,()"'\\*]/g, ' ').replace(/\s+/g, ' ').trim();
  if (safe.length < 2) return [];

  const { data: accRaw } = await supabaseService.from('company_accounts').select('id, account_code, account_name, aliases');
  const accounts = (accRaw || []) as AccountRow[];
  const accById = new Map(accounts.map((a) => [a.id, a]));
  const scopeId = resolveScope(accounts, scope);
  if (scopeId === -1) return [];

  const codeLike = /^[0-9A-Za-z\-]{3,24}$/.test(safe);
  const isUuid = UUID_RE.test(safe);

  // Search mode (user picks from a small dropdown): nid (default) matches national IDs only,
  // code matches codes only, name matches names only. No mode (legacy caller) = name + code.
  const digitsRun = safe.replace(/\D/g, '');
  const wantName = !mode || mode === 'name';
  const wantCode = !mode || mode === 'code';
  const wantNid = mode === 'nid';

  // 1) Master records
  const mConds: string[] = [];
  if (wantName) mConds.push(`employee_name.ilike.${namePattern(safe)}`);
  if (wantCode && codeLike) { mConds.push(`employee_code.eq.${safe}`, `operating_no.ilike.${safe}%`); }
  // The national id is the exact 14-digit id and nothing else (Hassan, 2026-12-09).
  // A partial id finds nobody: a substring match answered «15 موظف» for five
  // digits and put 15 strangers in front of the operator.
  if (wantNid && /^[0-9]{14}$/.test(digitsRun)) mConds.push(`national_id.eq.${digitsRun}`);
  if (!mode && isUuid) { mConds.push(`person_uid.eq.${safe}`, `person_id.eq.${safe}`, `id.eq.${safe}`); }
  const mSel = 'id, account_id, employee_code, national_id, employee_name, operating_no, person_id, person_uid, current_status, insurance_status, current_job_title, insurance_number, hire_date, phone_number';
  let mq = supabaseService.from('employees_master').select(mSel).or(mConds.join(',')).limit(200);
  if (scopeId !== null) mq = mq.eq('account_id', scopeId);

  // 2) Payroll rows that match directly (this is how people with no master record / no valid NID are found)
  const pConds: string[] = [];
  if (wantName) pConds.push(`employee_name.ilike.${namePattern(safe)}`);
  if (wantCode && codeLike) { pConds.push(`employee_code.eq.${safe}`, `sap_code.eq.${safe}`); }
  if (wantNid && /^[0-9]{14}$/.test(digitsRun)) pConds.push(`national_id.eq.${digitsRun}`);
  if (mConds.length === 0 && pConds.length === 0) return [];
  const pSel = 'account_id, employee_code, employee_name, national_id, person_id, period_year, period_month, sap_code, review_status, note';
  let pq = supabaseService.from('monthly_payroll_records').select(pSel).or(pConds.join(',')).limit(1500);
  if (scopeId !== null) pq = pq.eq('account_id', scopeId);

  const [mRes, pRes] = await Promise.all([mq, pq]);
  const masters = new Map<string, MasterRow>();
  for (const m of (mRes.data || []) as unknown as MasterRow[]) masters.set(m.id, m);
  const payHits = (pRes.data || []) as unknown as PayRow[];

  // 3) Payroll hits that belong to a master record we have not loaded yet (linked by person_id or exact NID in same account)
  const needPids = new Set<string>(); const needNids = new Set<string>();
  const haveP = new Set([...masters.values()].map((m) => m.person_id).filter(Boolean) as string[]);
  for (const r of payHits) {
    if (r.person_id && !haveP.has(r.person_id)) needPids.add(r.person_id);
    else if (!r.person_id && r.national_id && NID_RE.test(r.national_id)) needNids.add(r.national_id);
  }
  const extraConds: string[] = [];
  if (needPids.size) extraConds.push(`person_id.in.(${[...needPids].join(',')})`);
  if (needNids.size) extraConds.push(`national_id.in.(${[...needNids].join(',')})`);
  if (extraConds.length) {
    const { data } = await supabaseService.from('employees_master').select(mSel).or(extraConds.join(',')).limit(500);
    for (const m of (data || []) as unknown as MasterRow[]) {
      if (scopeId === null || m.account_id === scopeId) masters.set(m.id, m);
    }
  }

  // 4) Unlinked payroll cards: rows whose person is not tied to any loaded master record of THEIR account
  const masterByPid = new Map<string, MasterRow>(); const masterByNid = new Map<string, MasterRow>();
  for (const m of masters.values()) {
    if (m.person_id) masterByPid.set(`${m.account_id}|${m.person_id}`, m);
    if (m.national_id && NID_RE.test(m.national_id)) masterByNid.set(`${m.account_id}|${m.national_id}`, m);
  }
  const unlinked = new Map<string, { account_id: number; code: string | null; name: string | null; sap: string | null; reasons: Set<string> }>();
  for (const r of payHits) {
    const tied = (r.person_id && masterByPid.has(`${r.account_id}|${r.person_id}`)) ||
      (r.national_id && masterByNid.has(`${r.account_id}|${r.national_id}`));
    if (tied) continue;
    const key = `${r.account_id}|${r.employee_code || ''}|${normName(r.employee_name)}`;
    if (!unlinked.has(key)) unlinked.set(key, { account_id: r.account_id, code: r.employee_code, name: r.employee_name, sap: r.sap_code, reasons: new Set<string>() });
    if (r.review_status === 'review') unlinked.get(key)!.reasons.add(holdReason(r.note));
  }

  const masterList = [...masters.values()];
  // 5) Months per record, from every account the person appears in. Hassan
  // 2026-12-07: a month lights when the person is in that month's payroll or
  // insurance whichever account they belong to, so a person whose master row
  // sits in EG still lights the months Modern Gas paid him for.
  const pids = masterList.map((m) => m.person_id).filter(Boolean) as string[];
  const nids = masterList.map((m) => m.national_id).filter((n): n is string => !!n && NID_RE.test(n));
  const monthsOf = async (table: 'monthly_payroll_records' | 'monthly_insurance_records') => {
    const rows: Array<{ account_id: number; person_id: string | null; national_id: string | null; period_year: number; period_month: number }> = [];
    const sel = 'account_id, person_id, national_id, employee_code, period_year, period_month';
    for (let i = 0; i < pids.length; i += 150) {
      const { data } = await supabaseService.from(table).select(sel).in('person_id', pids.slice(i, i + 150)).limit(5000);
      rows.push(...((data || []) as unknown as typeof rows));
    }
    for (let i = 0; i < nids.length; i += 150) {
      const { data } = await supabaseService.from(table).select(sel).in('national_id', nids.slice(i, i + 150)).limit(5000);
      rows.push(...((data || []) as unknown as typeof rows));
    }
    return rows;
  };
  const unlinkedCodes = new Map<number, Set<string>>();
  for (const u of unlinked.values()) {
    if (!u.code) continue;
    if (!unlinkedCodes.has(u.account_id)) unlinkedCodes.set(u.account_id, new Set());
    unlinkedCodes.get(u.account_id)!.add(u.code);
  }
  const [payRows, insRows, unlinkedRows] = await Promise.all([
    masterList.length ? monthsOf('monthly_payroll_records') : Promise.resolve([]),
    masterList.length ? monthsOf('monthly_insurance_records') : Promise.resolve([]),
    Promise.all([...unlinkedCodes.entries()].map(async ([acct, codes]) => {
      const { data } = await supabaseService.from('monthly_payroll_records')
        .select('account_id, employee_code, employee_name, period_year, period_month')
        .eq('account_id', acct).is('person_id', null).in('employee_code', [...codes]).limit(5000);
      return (data || []) as Array<{ account_id: number; employee_code: string; employee_name: string | null; period_year: number; period_month: number }>;
    })).then((x) => x.flat()),
  ]);

  const out: SearchCandidate[] = [];
  // A search needs the activity of the people it found, not of the whole table
  // (2026-12-25): one cached read of the last two months of the shown accounts,
  // shared by every search on this instance. Nothing reads the master table or
  // pages through the payroll table any more.
  const actCtx = await recentActivityContext();
  const activityStateOf = (m: MasterRow) =>
    computeActivity(
      {
        company_account: accById.get(m.account_id ?? -1)?.account_code ?? null,
        employee_code: m.employee_code,
        national_id: m.national_id,
        employee_name: m.employee_name,
      },
      actCtx
    ).state;
  const monthKey = (y: number, m: number) => `${y}-${m}`;
  const latest = (keys: string[]) => keys
    .map((k) => k.split('-').map(Number) as [number, number])
    .sort((a, b) => (b[0] - a[0]) || (b[1] - a[1]))[0] || null;

  for (const m of masterList) {
    const acc = m.account_id !== null ? accById.get(m.account_id) : undefined;
    // His rows in every account he appears in, then the one lighting rule: a
    // month lights when that month's row carries both his national id and his
    // employee code (lib/monthLighting.ts).
    const mine = (r: { person_id: string | null; national_id: string | null }) =>
      (m.person_id && r.person_id === m.person_id) ||
      (m.national_id && NID_RE.test(m.national_id) && r.national_id === m.national_id);
    const litMonths = buildLitMonths(
      payRows.filter(mine) as MonthRow[],
      insRows.filter(mine) as MonthRow[],
      { accountId: null, nationalId: m.national_id, employeeCode: m.employee_code }
    );
    const lit = litMonths.map((x) => x.key);
    const lat = latest(lit);
    const mFlag = nidProblem(m.national_id);
    out.push({
      id: m.id,
      review_flags: mFlag ? [mFlag] : [],
      national_id: m.national_id && NID_RE.test(m.national_id) ? m.national_id : null,
      employee_code: m.employee_code,
      employee_name: m.employee_name,
      source: 'consolidated',
      source_label: 'سجل الموظفين Master',
      company_account: acc?.account_code ?? null,
      account_id: m.account_id,
      account_name: acc?.account_name ?? null,
      account_code: acc?.account_code ?? null,
      record_kind: 'master',
      operating_no: m.operating_no,
      status: m.current_status,
      activity_state: activityStateOf(m),
      insurance_status: m.insurance_status,
      insurance_number: m.insurance_number,
      job_title: m.current_job_title,
      hire_date: m.hire_date,
      phone_number: m.phone_number,
      account_display: { status: 'resolved', code: acc?.account_code ?? null, masterCode: acc?.account_code ?? null, waradCode: null },
      joint_periods: lit,
      first_both_year: lat ? lat[0] : null,
      first_both_m: lat ? lat[1] : null,
    } as SearchCandidate);
  }

  for (const [key, u] of unlinked) {
    const acc = accById.get(u.account_id);
    // A payroll row with no valid national id has no second key to prove the
    // month with, so this card keeps the established fallback: the same code AND
    // the same name inside the same account. The card is flagged for review.
    const months = new Set(unlinkedRows
      .filter((r) => r.account_id === u.account_id && r.employee_code === u.code && normName(r.employee_name) === normName(u.name))
      .map((r) => monthKey(r.period_year, r.period_month)));
    const lit = [...months];
    const lat = latest(lit);
    out.push({
      id: `unlinked:${key}`,
      review_flags: u.reasons.size ? [...u.reasons] : ['غير مربوط برقم قومي صالح'],
      national_id: null,
      employee_code: u.code,
      employee_name: u.name,
      source: 'consolidated',
      source_label: 'مرتبات غير مربوطة بالرقم القومي',
      company_account: acc?.account_code ?? null,
      account_id: u.account_id,
      account_name: acc?.account_name ?? null,
      account_code: acc?.account_code ?? null,
      record_kind: 'unlinked_payroll',
      account_display: { status: 'resolved', code: acc?.account_code ?? null, masterCode: null, waradCode: null },
      joint_periods: lit,
      first_both_year: lat ? lat[0] : null,
      first_both_m: lat ? lat[1] : null,
    } as SearchCandidate);
  }

  const q = normName(safe);
  const rank = (c: SearchCandidate) => {
    if (c.employee_code && c.employee_code === safe) return 0;
    const n = normName(c.employee_name);
    if (n === q) return 1;
    if (n.startsWith(q)) return 2;
    return 3;
  };
  out.sort((a, b) => rank(a) - rank(b) || ((a as { account_id?: number }).account_id ?? 0) - ((b as { account_id?: number }).account_id ?? 0) || String(a.employee_name).localeCompare(String(b.employee_name), 'ar'));
  return out.slice(0, MAX_CARDS);
}

/**
 * A failing national id is a search signal (Hassan, 2026-12-15): when someone
 * searches with an id that does not hold together, the program follows the
 * performance code those rows carry, finds the id that passes the check, and
 * the person is still reached. Read-only: nothing is written.
 */
export async function resolveFailingNationalId(
  nationalId: string,
  scope?: string | null
): Promise<{ searched: string; codes: string[]; corrected: Array<{ nationalId: string; sources: string[]; count: number }> }> {
  const searched = String(nationalId || '').replace(/\D/g, '');
  const out: { searched: string; codes: string[]; corrected: Array<{ nationalId: string; sources: string[]; count: number }> } =
    { searched, codes: [], corrected: [] };
  if (searched.length !== 14) return out;

  const { data: accRaw } = await supabaseService.from('company_accounts').select('id, account_code, account_name, aliases');
  const accounts = (accRaw || []) as AccountRow[];
  const scopeId = resolveScope(accounts, scope);
  if (scopeId === -1) return out;

  // Every code that carries this id, from the sources that hold both.
  const codes = new Set<string>();
  const { data: payRows } = await supabaseService
    .from('monthly_payroll_records').select('employee_code, account_id').eq('national_id', searched).limit(200);
  for (const r of (payRows || []) as Array<{ employee_code: string | null; account_id: number | null }>) {
    if (r.employee_code && (scopeId === null || r.account_id === scopeId)) codes.add(String(r.employee_code).trim());
  }
  const { data: sheetRows } = await supabaseService
    .from('sheet_data').select('row_code').eq('row_national_id', searched).limit(200);
  for (const r of (sheetRows || []) as Array<{ row_code: string | null }>) {
    if (r.row_code) codes.add(String(r.row_code).trim());
  }
  const { data: incRows } = await supabaseService
    .from('incoming_insurance_records').select('employee_code').eq('national_id', searched).limit(200);
  for (const r of (incRows || []) as Array<{ employee_code: string | null }>) {
    if (r.employee_code) codes.add(String(r.employee_code).trim());
  }
  out.codes = [...codes];

  // For each code, the ids that pass the check, most repeated first.
  const tally = new Map<string, { count: number; sources: Set<string> }>();
  for (const code of out.codes.slice(0, 5)) {
    const { data: s2 } = await supabaseService
      .from('sheet_data').select('row_national_id, dynamic_sheets(sheet_name)').eq('row_code', code).limit(200);
    for (const r of (s2 || []) as Array<{ row_national_id: string | null; dynamic_sheets?: { sheet_name?: string } | { sheet_name?: string }[] | null }>) {
      const id = String(r.row_national_id || '').replace(/\D/g, '');
      if (id.length !== 14 || !checkNationalId(id).ok) continue;
      const rel = Array.isArray(r.dynamic_sheets) ? r.dynamic_sheets[0] : r.dynamic_sheets;
      const row = tally.get(id) ?? { count: 0, sources: new Set<string>() };
      row.count += 1; row.sources.add(rel?.sheet_name || 'ورقة'); tally.set(id, row);
    }
    const { data: p2 } = await supabaseService
      .from('monthly_payroll_records').select('national_id').eq('employee_code', code).limit(200);
    for (const r of (p2 || []) as Array<{ national_id: string | null }>) {
      const id = String(r.national_id || '').replace(/\D/g, '');
      if (id.length !== 14 || !checkNationalId(id).ok) continue;
      const row = tally.get(id) ?? { count: 0, sources: new Set<string>() };
      row.count += 1; row.sources.add('بيان المرتبات'); tally.set(id, row);
    }
  }
  out.corrected = [...tally.entries()]
    .map(([id, v]) => ({ nationalId: id, count: v.count, sources: [...v.sources] }))
    .sort((a, b) => b.count - a.count || a.nationalId.localeCompare(b.nationalId));
  return out;
}
