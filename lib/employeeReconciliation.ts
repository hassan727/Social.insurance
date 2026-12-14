import { supabaseService } from '@/lib/supabaseServer';
import { getOfficialPrintDate } from '@/lib/officialPrintRecord';
import type { Activity } from '@/lib/employeeState';
import { parseAnyDate } from '@/lib/dates';
import { resignationChipLabel } from '@/lib/sheetDates';
import { resolveS1, type S1CalculationInfo, type S1Resolution } from '@/lib/subscriptionDates';

/**
 * One place that resolves a person's insurance, activity, س6 and resignation facts
 * from the sources. Every screen reads what this returns; no screen decides for itself.
 *
 * Rules:
 *  - The print comes first: a person in برنت العمالة is مؤمن عليه as of the print's date.
 *  - Absent from the print, شيت وارد التأمين decides: his movement there, س6 exit or س1 entry.
 *  - Absence from the print alone is never «غير مؤمن عليه».
 *  - When two dates exist for the same fact, the latest date wins.
 *  - A resignation implies a س6 in وارد التأمين, a CRM number and a توريد date.
 *    A missing one is a gap the program reports, and the resignation's own date is used.
 */

export interface DatedFact<T> {
  value: T;
  date: string | null;
  source: string;
}

/** The latest date wins; a fact with no date loses to one that has a date. */
export function latestFact<T>(facts: Array<DatedFact<T>>): DatedFact<T> | null {
  const normalized = facts.map((f) => ({ ...f, date: parseAnyDate(f.date) }));
  const usable = normalized.filter((f) => f.date);
  if (usable.length) {
    return usable.sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
  }
  return normalized.length ? normalized[0] : null;
}

/** The oldest of the facts, for a start date: a start is the earliest, not the latest. */
export function earliestFact<T>(facts: Array<DatedFact<T>>): DatedFact<T> | null {
  const normalized = facts.map((f) => ({ ...f, date: parseAnyDate(f.date) }));
  const usable = normalized.filter((f) => f.date);
  if (usable.length) {
    return usable.sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
  }
  return normalized.length ? normalized[0] : null;
}

const fmtDMY = (iso: string | null): string => {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};

const ymd = (v: unknown): string | null => parseAnyDate(v);

export type InsuranceState = 'insured' | 'not_insured' | 'unknown';
export type Movement = 'س1' | 'س6';

export interface InsuranceResolution {
  state: InsuranceState;
  source: 'print' | 'warad' | null;
  asOf: string | null;
  movement: Movement | null;
  sourceLabel: string;
  printAvailable: boolean;
  /** The words his latest وارد التأمين row actually holds in «الحاله التامينية», so the
   *  card echoes the sheet instead of a longer phrase the sheet never uses (2026-12-08). */
  sheetStatus?: string | null;
}

export interface S6Resolution {
  date: string | null;
  source: string;
  fromResignation: boolean;
}
export interface Gap {
  code: 's6' | 'crm' | 'supply';
  label: string;
}

export interface ResolvedEmployeeState {
  insurance: InsuranceResolution;
  activity: { state: Activity; months: string[]; reason?: string };
  s6: S6Resolution;
  /**
   * start of subscription (س1): one answer, one owner. Either the date his س1 row
   * in أرقام وارد التأمين carries (basis 'supplied') or the date computed from
   * that month's attendance (basis 'computed'), with the words that say which
   * (Hassan, 2026-12-09). The card's ✓/✗ line and its date both read this.
   */
  s1: S1Resolution;
  /**
   * What شيت وارد التأمينات itself holds for this person: whether a س1 form and
   * a س6 form were supplied, with their dates. This is what the card and the
   * profile must show (Hassan, 2026-12-07), next to the system number.
   */
  warad: {
    /** the tab the person's newest row actually came from */
    tab: string | null;
    s1Date: string | null;
    /** the tab that wrote the date: أرقام وارد التأمين / تاب Social.insurance (مناقضات) / برنت العمالة */
    s1Source: string | null;
    s6Date: string | null;
    movement: Movement | null;
    /** every column his row in أرقام وارد التأمين actually holds, as the sheet has it */
    fields: WaradFields;
  };
  /** الرقم التأميني / رقم السيستم as the sources hold it */
  systemNumber: string | null;
  /** the job he actually does, from the sheets or the warad row — never «—» when a source has it */
  jobTitle: string | null;
  /** the state the file shows next to his name: a resignation record wins over the stored flag */
  activityLabel: string;
  gaps: Gap[];
  /** plain Arabic lines the screen can show as facts, never as warnings */
  notes: string[];
  /** every date conflict the resolver settled, with the winner */
  dateNotes: string[];
  /** one short sentence: source — fact date */
  statusLine: string;
  /** only when something is missing: «ناقص: …» */
  gapLine: string;
}

/**
 * Which tab a row in أرقام وارد التأمين actually came from.
 *
 * The table collects several tabs of the workbook, and each tab has its own
 * columns. Naming the tab on the card is the difference between «the warad sheet
 * says 01/01/2026» and «the contradictions tab says 01/01/2026» (Hassan,
 * 2026-12-14). Nothing is guessed: the row's own column names decide.
 */
export type WaradSourceTab = 'warad' | 'social' | 'print' | 'unknown';

export function waradSourceTabOf(row: { form_type?: string | null; raw_data?: unknown }): WaradSourceTab {
  if (String(row.form_type || '').includes('برنت')) return 'print';
  const raw = (row.raw_data && typeof row.raw_data === 'object' ? row.raw_data : {}) as Record<string, unknown>;
  const keys = Object.keys(raw);
  // The Social.insurance tab, read either way: by its own Arabic headers, or by
  // the keys the importer stores them under. It is the only tab whose rows carry
  // a sequence number («بلب» / seq), a movement date («التاريخ» / date) and an
  // insurance wage («الاجر التامينى» / insurance_salary) (checked against the
  // production rows, 2026-12-14).
  if (
    keys.some((k) =>
      ['بلب', 'طريقه التوريد', 'طريقة التوريد', 'الحاله التامينيه', 'الحالة التأمينية', 'تاريخ بدايه الاشتراك', 'تاريخ بداية الاشتراك'].includes(k)
    ) ||
    raw['seq'] !== undefined ||
    raw['insurance_salary'] !== undefined ||
    raw['date'] !== undefined
  ) {
    return 'social';
  }
  // The أرقام وارد التأمين tab: «الحساب», «الشركه», «الرقم التاميني».
  if (keys.some((k) => ['الحساب', 'الشركه', 'الشركة', 'الرقم التاميني', 'الرقم التأميني'].includes(k))) return 'warad';
  return 'unknown';
}

/** The name of that tab, as the card writes it. */
export function waradSourceLabelOf(row: { form_type?: string | null; raw_data?: unknown }): string {
  const tab = waradSourceTabOf(row);
  if (tab === 'social') return 'تاب Social.insurance (مناقضات)';
  if (tab === 'print') return 'برنت العمالة';
  if (tab === 'warad') return 'أرقام وارد التأمين';
  return 'أرقام وارد التأمين';
}

/**
 * A contradiction marker is not an insurance status. The contradictions tab
 * writes «مناقضه» in its «الحاله التامينيه» cell to say the row disagrees with
 * another source — it says nothing about whether the man is insured (Hassan,
 * 2026-12-14).
 */
export function isContradictionMarker(v: unknown): boolean {
  return /مناقض|متناقض/.test(String(v ?? ''));
}

export interface WaradRow {
  national_id?: string | null;
  raw_data?: unknown;
  form_type: string | null;
  insurance_status: string | null;
  record_date: string | null;
  subscription_start_date: string | null;
  subscription_end_date: string | null;
  crm_number: string | null;
  supply_method?: string | null;
  job_title?: string | null;
  termination_reason?: string | null;
}

/**
 * The identity a source row carries in its own data.
 *
 * Hassan's rule (2026-12-14): the national ID is the only identity. An employee
 * code (كود الأداء) is a per-company label, it repeats between accounts and
 * between people, and it never links a row to a person on its own.
 *
 * A row whose own national ID is a valid 14-digit ID belongs to THAT id: the
 * national_id column is only a copy of it, and a copy that disagrees with the
 * row is not evidence about the person whose card is open. One exception, and
 * it is the sheet's: when the row's own digits name nobody the system knows
 * (a mistyped digit), the copy stands and the row stays with its person — the
 * digit to fix is in the sheet, not the link.
 *
 * @param known the national ids that belong to a person we know (employees_master)
 */
export function rowIdentityNid(
  row: { national_id?: string | null; raw_data?: unknown },
  known?: Set<string>
): string | null {
  const raw = (row.raw_data && typeof row.raw_data === 'object' ? row.raw_data : {}) as Record<string, unknown>;
  const own = cleanNidDigits(
    raw['الرقم القومى 2'] ?? raw['الرقم القومي 2'] ?? raw['national_id'] ?? raw['الرقم القومى'] ?? raw['الرقم القومي']
  );
  if (own && (!known || known.has(own))) return own;
  return cleanNidDigits(row.national_id);
}

/** 14 digits, or null: anything else is not an identity. */
function cleanNidDigits(v: unknown): string | null {
  const digits = String(v ?? '').replace(/\D/g, '');
  return /^\d{14}$/.test(digits) ? digits : null;
}

/**
 * The national ids that belong to a person in the master, read in one go.
 * Used only to tell a row's own digits (the sheet) from a mistyped one.
 */
export async function knownNationalIds(nids: string[]): Promise<Set<string>> {
  const clean = [...new Set(nids.map((n) => cleanNidDigits(n)).filter((n): n is string => !!n))];
  const out = new Set<string>();
  if (!clean.length) return out;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = supabaseService;
    for (let i = 0; i < clean.length; i += 500) {
      const { data } = await sb
        .from('employees_master')
        .select('national_id')
        .in('national_id', clean.slice(i, i + 500));
      for (const r of (data ?? []) as Array<{ national_id: string | null }>) {
        const nid = cleanNidDigits(r.national_id);
        if (nid) out.add(nid);
      }
    }
  } catch {
    /* no master answer: every row keeps the id its column carries */
  }
  return out;
}

/**
 * Does this source row belong to the person with this national id?
 *
 * No national id on the person means no link at all: an employee code is never
 * enough (Hassan, 2026-12-14).
 */
export function belongsToNid(
  row: { national_id?: string | null; raw_data?: unknown },
  nid: string | null | undefined,
  known?: Set<string>
): boolean {
  const want = cleanNidDigits(nid);
  if (!want) return false;
  return rowIdentityNid(row, known) === want;
}

/** The row's own columns, shown on the search result as one card each. */
export type WaradFields = {
  formType: string | null;
  insuranceStatus: string | null;
  startDate: string | null;
  endDate: string | null;
  supplyMethod: string | null;
  crmNumber: string | null;
  recordDate: string | null;
  terminationReason: string | null;
  jobTitle: string | null;
};

const EMPTY_WARAD_FIELDS: WaradFields = {
  formType: null,
  insuranceStatus: null,
  startDate: null,
  endDate: null,
  supplyMethod: null,
  crmNumber: null,
  recordDate: null,
  terminationReason: null,
  jobTitle: null,
};

const normForm = (f: string | null) =>
  String(f || '')
    .replace(/\s+/g, '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

export async function loadWaradRows(nid: string | null): Promise<WaradRow[]> {
  if (!cleanNidDigits(nid)) return [];
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = supabaseService;
    const { data, error } = await sb
      .from('incoming_insurance_records')
      .select('national_id, raw_data, form_type, insurance_status, record_date, subscription_start_date, subscription_end_date, crm_number, supply_method, job_title, termination_reason')
      .eq('national_id', nid)
      .limit(50);
    if (error || !data) return [];
    // A row whose own national id is another man's is not this man's row, however
    // its stored copy reads (Hassan, 2026-12-14).
    const rows = data as Array<WaradRow & { national_id?: string | null; raw_data?: unknown }>;
    const known = await knownNationalIds(rows.map((r) => rowIdentityNid(r) ?? ''));
    return rows.filter((r) => belongsToNid(r, nid, known)) as WaradRow[];
  } catch {
    return [];
  }
}

/** A sheet row the caller already holds (lookupService reads them for the card). */
export type PreloadedSheetRow = {
  row_national_id?: string | null;
  row_data: Record<string, unknown> | null;
  dynamic_sheets?: { sheet_name?: string | null } | null;
};

/**
 * The س1 date from شيت التأمينات, taken from rows already in hand instead of a
 * second read of the same table. Same rule as loadSocialS1For: only the rows
 * carrying this national id, only the Social sheet, newest date wins.
 */
export function socialS1FromRows(nid: string | null, rows: PreloadedSheetRow[]): string | null {
  const clean = /^\d{14}$/.test(String(nid ?? '')) ? String(nid) : null;
  if (!clean) return null;
  let best: string | null = null;
  for (const r of rows) {
    if (String(r.row_national_id || '') !== clean) continue;
    const sheet = String(r.dynamic_sheets?.sheet_name || '');
    if (!/^Social/i.test(sheet)) continue;
    const raw = r.row_data?.['تاريخ بدايه الاشتراك'] ?? r.row_data?.subscription_start_date ?? '';
    const value = ymd(raw);
    if (!value) continue;
    if (!best || String(value) > String(best)) best = value;
  }
  return best;
}

/** The «الوظيفة» value from the Database sheet, taken from rows already in hand. */
export function jobTitleFromRows(nid: string | null, rows: PreloadedSheetRow[]): string | null {
  const clean = /^\d{14}$/.test(String(nid ?? '')) ? String(nid) : null;
  if (!clean) return null;
  for (const r of rows) {
    if (String(r.row_national_id || '') !== clean) continue;
    const sheet = String(r.dynamic_sheets?.sheet_name || '');
    if (!/^Database/i.test(sheet)) continue;
    const value = cleanText(r.row_data?.['الوظيفه'] ?? r.row_data?.job_title);
    if (value) return value;
  }
  return null;
}

/** The warad rows for a page of people, in one read instead of one read each. */
export async function loadWaradRowsFor(nids: string[]): Promise<Map<string, WaradRow[]>> {
  const out = new Map<string, WaradRow[]>();
  const clean = [...new Set(nids.map((n) => String(n ?? '').trim()).filter((n) => /^\d{14}$/.test(n)))];
  if (!clean.length) return out;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = supabaseService;
    const { data, error } = await sb
      .from('incoming_insurance_records')
      .select('national_id, raw_data, form_type, insurance_status, record_date, subscription_start_date, subscription_end_date, crm_number, supply_method, job_title, termination_reason')
      .in('national_id', clean)
      .limit(5000);
    if (error || !data) return out;
    const rows = data as Array<WaradRow & { national_id: string | null; raw_data?: unknown }>;
    const known = await knownNationalIds(rows.map((r) => rowIdentityNid(r) ?? ''));
    for (const r of rows) {
      // The row is filed under the identity its own data carries, not under the
      // copy in the column: a print row for one man must never surface on another
      // man's card because a code was shared (Hassan, 2026-12-14).
      const nid = rowIdentityNid(r, known);
      if (!nid || !clean.includes(nid)) continue;
      const list = out.get(nid) ?? [];
      list.push(r);
      out.set(nid, list);
    }
  } catch {
    /* no warad rows: the sheets and the master still answer */
  }
  return out;
}

/**
 * The same state resolveEmployeeState decides, for a page of results, over four
 * reads in total instead of four per person (search list, 2026-12-09). The
 * decision itself is still buildResolvedState: one place, no I/O.
 */
export async function resolveEmployeeStatesBulk(
  items: Array<{ national_id: string | null; systemNumber?: string | null }>
): Promise<Map<string, ResolvedEmployeeState>> {
  const out = new Map<string, ResolvedEmployeeState>();
  const nids = [...new Set(items.map((i) => String(i.national_id ?? '').trim()).filter((n) => /^\d{14}$/.test(n)))];
  if (!nids.length) return out;
  const [printDate, waradByNid, social, titles] = await Promise.all([
    getOfficialPrintDate(),
    loadWaradRowsFor(nids),
    loadSocialS1For(nids),
    loadJobTitleFor(nids),
  ]);
  for (const item of items) {
    const nid = String(item.national_id ?? '').trim();
    if (!/^\d{14}$/.test(nid) || out.has(nid)) continue;
    out.set(
      nid,
      buildResolvedState(
        {
          national_id: nid,
          activity: { state: 'unknown', months: [] },
          systemNumber: item.systemNumber ?? null,
          s1SocialDate: social.get(nid) ?? null,
          jobTitleSheet: titles.get(nid) ?? null,
        },
        waradByNid.get(nid) ?? [],
        printDate
      )
    );
  }
  return out;
}

export interface ReconcileInput {
  national_id: string | null;
  /** the computed س6 end date from the monthly sheets, when one was computed */
  s6ComputedDate?: string | null;
  /**
   * the س1 the monthly sheets give when no س1 row exists in أرقام وارد التأمين:
   * computed from that month's attendance, or 'none' with the reason. A supplied
   * date on the person's وارد row overrides it inside buildResolvedState.
   */
  s1?: S1CalculationInfo | null;
  /** a start date another sheet carries (شيت التأمينات); evidence only, never س1 */
  s1SocialDate?: string | null;
  /** the job title recorded in the sheets (Database sheet, الوظيفة) */
  jobTitleSheet?: string | null;
  /** the job title stored on the master record */
  jobTitleMaster?: string | null;
  resignation?: {
    found: boolean;
    date?: string | null;
    supplyDate?: string | null;
    crm?: string | null;
  } | null;
  activity: { state: Activity; months: string[]; reason?: string };
  /** الرقم التأميني / رقم السيستم when the caller already has it */
  systemNumber?: string | null;
}

export async function resolveEmployeeState(input: ReconcileInput): Promise<ResolvedEmployeeState> {
  // These four reads are independent, and each one is a round trip to the
  // database. Run them together: the search box waits on the slowest, not on
  // their sum (2026-12-07 latency work).
  const [printDate, rows, social, titles] = await Promise.all([
    getOfficialPrintDate(),
    loadWaradRows(input.national_id),
    input.s1SocialDate ? Promise.resolve(null) : loadSocialS1For(input.national_id ? [input.national_id] : []),
    input.jobTitleSheet ? Promise.resolve(null) : loadJobTitleFor(input.national_id ? [input.national_id] : []),
  ]);
  return buildResolvedState(
    {
      ...input,
      s1SocialDate: input.s1SocialDate ?? (input.national_id ? social?.get(input.national_id) ?? null : null),
      jobTitleSheet: input.jobTitleSheet ?? (input.national_id ? titles?.get(input.national_id) ?? null : null),
    },
    rows,
    printDate
  );
}

const cleanText = (v: unknown): string => {
  const s = String(v ?? '').trim();
  return s && s !== '—' && s !== '-' ? s : '';
};

/**
 * The columns of the newest row he has in أرقام وارد التأمين, as the sheet holds
 * them: one card per column on the search result, empty columns left out. A date
 * that the calendar does not accept stays as it was written, never dropped.
 */
export function waradFieldsOf(rows: WaradRow[]): WaradFields {
  if (!rows.length) return EMPTY_WARAD_FIELDS;
  const newest = latestFact(rows.map((r) => ({ value: r, date: ymd(r.record_date), source: 'وارد التأمين' })));
  const row = newest?.value ?? rows[0];
  const dateOrRaw = (v: unknown): string | null => {
    const raw = cleanText(v);
    if (!raw) return null;
    return ymd(raw) || raw;
  };
  return {
    formType: cleanText(row.form_type) || null,
    // «مناقضه» is the contradictions tab's own marker, not an insurance status.
    insuranceStatus: isContradictionMarker(row.insurance_status) ? null : cleanText(row.insurance_status) || null,
    startDate: dateOrRaw(row.subscription_start_date),
    endDate: dateOrRaw(row.subscription_end_date),
    supplyMethod: cleanText(row.supply_method) || null,
    crmNumber: cleanText(row.crm_number) || null,
    recordDate: dateOrRaw(row.record_date),
    terminationReason: cleanText(row.termination_reason) || null,
    jobTitle: cleanText(row.job_title) || null,
  };
}

/** The job he actually does: the Database sheet first, then the latest وارد row, then the master. */
export function resolveJobTitle(input: ReconcileInput, rows: WaradRow[]): string | null {
  const sheet = cleanText(input.jobTitleSheet);
  if (sheet) return sheet;
  const warad = latestFact(
    rows
      .filter((r) => cleanText(r.job_title))
      .map((r) => ({ value: cleanText(r.job_title), date: ymd(r.record_date), source: 'وارد التأمين' }))
  );
  if (warad) return warad.value;
  return cleanText(input.jobTitleMaster) || null;
}

/** The «الوظيفة» value from the Database sheet rows, batched for a page of people. */
export async function loadJobTitleFor(nids: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const clean = nids.filter((n) => /^\d{14}$/.test(String(n)));
  if (!clean.length) return out;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = supabaseService;
    const { data, error } = await sb
      .from('sheet_data')
      .select('row_national_id, row_data, dynamic_sheets!inner(sheet_name)')
      .in('row_national_id', clean)
      .eq('is_latest', true)
      .ilike('dynamic_sheets.sheet_name', 'Database%')
      .limit(500);
    if (error || !data) return out;
    for (const r of data as Array<{ row_national_id: string | null; row_data: Record<string, unknown> | null; dynamic_sheets?: { sheet_name?: string | null } | null }>) {
      const sheet = String(r.dynamic_sheets?.sheet_name || '');
      if (!/Database/i.test(sheet)) continue;
      const nid = String(r.row_national_id || '');
      const value = cleanText(r.row_data?.['الوظيفه'] ?? r.row_data?.job_title);
      if (!nid || !value) continue;
      if (!out.get(nid)) out.set(nid, value);
    }
  } catch {
    /* no Database row: the warad row and the master still answer */
  }
  return out;
}

/** The س1 date from the Social.insurance sheet rows, batched for a page of people. */
export async function loadSocialS1For(nids: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const clean = nids.filter((n) => /^\d{14}$/.test(String(n)));
  if (!clean.length) return out;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = supabaseService;
    const { data, error } = await sb
      .from('sheet_data')
      .select('row_national_id, row_data, dynamic_sheets!inner(sheet_name)')
      .in('row_national_id', clean)
      .eq('is_latest', true)
      .ilike('dynamic_sheets.sheet_name', 'Social%')
      .limit(500);
    if (error || !data) return out;
    for (const r of data as Array<{ row_national_id: string | null; row_data: Record<string, unknown> | null; dynamic_sheets?: { sheet_name?: string | null } | null }>) {
      const sheet = String(r.dynamic_sheets?.sheet_name || '');
      if (!/Social/i.test(sheet)) continue;
      const nid = String(r.row_national_id || '');
      const raw = r.row_data?.['تاريخ بدايه الاشتراك'] ?? r.row_data?.subscription_start_date ?? '';
      const value = ymd(raw);
      if (!nid || !value) continue;
      const current = out.get(nid);
      if (!current || String(value) > String(current)) out.set(nid, value);
    }
  } catch {
    /* no sheet row: س1 falls back to the recorded and computed dates */
  }
  return out;
}

/** The decision itself, over rows the caller already loaded (one place, no I/O). */
export function buildResolvedState(
  input: ReconcileInput,
  rows: WaradRow[],
  printDate: string
): ResolvedEmployeeState {
  const dateNotes: string[] = [];

  // ── insurance ─────────────────────────────────────────────────────────────
  let insurance: InsuranceResolution = {
    state: 'unknown',
    source: null,
    asOf: null,
    movement: null,
    sourceLabel: '',
    printAvailable: !!printDate,
  };

  // The sheet's own words for his status, newest row first. Never invented: empty stays empty.
  const statusFacts = rows
    .map((r) => ({ value: String(r.insurance_status || '').trim(), date: ymd(r.record_date), source: 'وارد التأمين' }))
    .filter((x) => x.value && x.value !== '—' && !isContradictionMarker(x.value));
  const sheetStatus = latestFact(statusFacts)?.value ?? null;

  const printRows = rows.filter((r) => String(r.form_type || '').includes('برنت'));
  if (printRows.length) {
    insurance = {
      state: 'insured',
      source: 'print',
      asOf: ymd(printDate),
      movement: null,
      sourceLabel: printDate ? `برنت العمالة (${fmtDMY(printDate)})` : 'برنت العمالة',
      printAvailable: !!printDate,
      sheetStatus,
    };
  } else {
    const movements = rows
      .map((r) => {
        const form = normForm(r.form_type);
        if (!/^س[16]$/.test(form)) return null;
        const date =
          form === 'س6'
            ? ymd(r.subscription_end_date) || ymd(r.record_date)
            : ymd(r.subscription_start_date) || ymd(r.record_date);
        return { movement: (form === 'س6' ? 'س6' : 'س1') as Movement, date };
      })
      .filter((m): m is { movement: Movement; date: string | null } => !!m);

    if (movements.length) {
      const types = new Set(movements.map((m) => m.movement));
      const winner = latestFact(
        movements.map((m) => ({ value: m.movement, date: m.date, source: m.movement }))
      );
      // Both movements with no date on either: their order is unknown, so no verdict.
      if (winner && (winner.date || types.size === 1)) {
        const movement = winner.value;
        const d = fmtDMY(winner.date);
        insurance = {
          state: movement === 'س6' ? 'not_insured' : 'insured',
          source: 'warad',
          asOf: winner.date,
          movement,
          sourceLabel: d ? `وارد التأمين — ${movement} (${d})` : `وارد التأمين — ${movement}`,
          printAvailable: !!printDate,
          sheetStatus,
        };
      }
    } else {
      const statuses = rows
        .map((r) => ({ status: String(r.insurance_status || '').trim(), date: ymd(r.record_date) }))
        .filter((r) => r.status && r.status !== '—');
      const winner = latestFact(statuses.map((s) => ({ value: s.status, date: s.date, source: 'وارد التأمين' })));
      if (winner) {
        const s = winner.value;
        const state: InsuranceState = /غير|ملغ|منته|not|inactive/i.test(s)
          ? 'not_insured'
          : /مؤمن|مشترك|نشط|مستمر/i.test(s)
            ? 'insured'
            : 'unknown';
        if (state !== 'unknown') {
          const d = fmtDMY(winner.date);
          insurance = {
            state,
            source: 'warad',
            asOf: winner.date,
            movement: null,
            sourceLabel: d ? `وارد التأمين (${d})` : 'وارد التأمين',
            printAvailable: !!printDate,
            sheetStatus: s,
          };
        }
      }
    }
  }

  // ── س1: the person's own س1 row in أرقام وارد التأمين, else the attendance formula ──
  // One decision (resolveS1): a س1 row in أرقام وارد التأمين gives the date and it is
  // shown as supplied; with no such row the date is days − attendance + 1 of the
  // reference month and it is shown as computed. Nothing else can produce a س1
  // date — not the first day of a month, and not a start date from another sheet,
  // which is kept here as evidence with its source named (Hassan, 2026-12-09).
  const s1Rows = rows.filter((r) => ymd(r.subscription_start_date));
  const s1Typed = s1Rows.filter((r) => normForm(r.form_type) === 'س1');
  const s1Pool = s1Typed.length ? s1Typed : s1Rows;
  const waradS1 = latestFact(
    s1Pool.map((r) => ({ value: 'س1', date: ymd(r.subscription_start_date), source: 'وارد التأمين' }))
  );
  const waradS1Date = waradS1 ? ymd(waradS1.date) : null;
  // The card names the tab the date was written in, never a generic sheet name
  // (Hassan, 2026-12-14): a date from the contradictions tab is not a date from
  // أرقام وارد التأمين.
  const s1Row = waradS1Date ? s1Pool.find((r) => ymd(r.subscription_start_date) === waradS1Date) : null;
  const s1SourceLabel = s1Row ? waradSourceLabelOf(s1Row) : null;
  const s1 = resolveS1(input.s1 ?? null, waradS1Date, s1SourceLabel);
  // Notes carry facts and their source only. No sentence about how the date was
  // reached and no label describing it (Hassan, 2026-12-09).
  if (s1.date) {
    dateNotes.push(`بداية الاشتراك (س1): ${fmtDMY(s1.date)} — ${s1.basis === 'supplied' ? (s1SourceLabel || 'وارد التأمين') : 'محسوب'}`);
  }

  // ── س6: latest of the movement in وارد التأمين, the computed month, the resignation ──
  // Only the end date the row itself carries. The row's record date is when the
  // sheet was keyed in, not the end of service (Hassan 2026-12-07). Rows whose
  // form type is literally س6 are preferred, but a missing form type must never
  // hide a date the sheet really holds.
  // A date the calendar does not have (31/04/2026) is never used as س6, and it
  // is never silently dropped either: it is named so the sheet can be fixed.
  const impossible = rows
    .map((r) => String(r.subscription_end_date ?? '').trim())
    .filter((raw) => raw && raw !== '—' && !ymd(raw));
  if (impossible.length) {
    dateNotes.push(`تاريخ نهاية خدمة في وارد التأمين غير موجود في التقويم: ${impossible.join('، ')} — لم يُستخدم في س6`);
  }
  const s6Rows = rows.filter((r) => ymd(r.subscription_end_date));
  const s6Typed = s6Rows.filter((r) => normForm(r.form_type) === 'س6');
  const waradS6 = latestFact(
    (s6Typed.length ? s6Typed : s6Rows).map((r) => ({ value: 'س6', date: ymd(r.subscription_end_date), source: 'وارد التأمين' }))
  );
  // س1 / س6 exactly as شيت وارد التأمينات carries them: the form's own date,
  // never the row's record date, and never a stored status word. (waradS1 is read
  // above, where the س1 decision is made.)
  const resignationFound = !!input.resignation?.found;

  // Hassan 2026-12-07: س6 has one source only — the last month where the person
  // is in payroll AND monthly insurance, with the day taken from that month's
  // attendance. A resignation date is not س6 and must never stand in for it;
  // with no such month the answer is "no data", not a date from another field.
  const s6Candidates: Array<DatedFact<string>> = [];
  if (input.s6ComputedDate) {
    s6Candidates.push({ value: input.s6ComputedDate, date: ymd(input.s6ComputedDate), source: 'شهور المرتبات والتأمينات' });
  }

  const s6Winner = latestFact(s6Candidates);
  const s6: S6Resolution = s6Winner
    ? { date: ymd(s6Winner.value), source: s6Winner.source, fromResignation: false }
    : { date: null, source: '', fromResignation: false };
  if (s6Candidates.length > 1 && s6Winner) {
    dateNotes.push(`نهاية الاشتراك (س6): ${fmtDMY(s6Winner.date)} — الأحدث، من ${s6Winner.source}`);
  }

  // ── a resignation implies س6, a CRM number and a توريد date ───────────────
  const gaps: Gap[] = [];
  if (resignationFound) {
    // A س6 row without an end date is not a missing form. Saying «مش في وارد التأمين»
    // over a row that exists is the app contradicting the sheet (Hassan, 2026-12-08).
    const s6Row = rows.find((r) => normForm(r.form_type) === 'س6');
    const s6RowExists = !!s6Row;
    if (!waradS6) {
      gaps.push({
        code: 's6',
        // The gap names what is missing. No description of the cell, no account of
        // what was checked (Hassan, 2026-12-09).
        label: s6RowExists ? 'س6 بدون تاريخ نهاية اشتراك' : 'س6 مش في وارد التأمين',
      });
    }
    const crm = String(input.resignation?.crm || '').trim() ||
      String(rows.map((r) => r.crm_number).find((c) => c && String(c).trim()) || '').trim();
    if (!crm) gaps.push({ code: 'crm', label: 'رقم CRM' });
    if (!input.resignation?.supplyDate) gaps.push({ code: 'supply', label: 'تاريخ التوريد' });
  }

  // ── what is missing, named as a list: no sentence about what was checked ───
  // Hassan, 2026-12-09: data facts only. «ناقص: …» names the missing items; it
  // does not explain the app's reasoning and does not speak in the first person.
  const gapSentence = gaps.length ? `ناقص: ${gaps.map((g) => g.label).join(' · ')}` : '';

  const notes: string[] = [];
  if (gapSentence) notes.push(gapSentence);

  // The sentence may only date itself from a real event: the computed س6. The
  // warad record date is when a row was recorded, not when the thing happened.
  const factDate = s6.date;
  const sourceName = insurance.state === 'unknown'
    ? (s6.source || '')
    : insurance.source === 'print'
      ? 'برنت العمالة'
      : insurance.movement === 'س6'
        ? 'وارد التأمين — س6'
        : insurance.movement === 'س1'
          ? 'وارد التأمين — س1'
          : 'وارد التأمين';
  const statusLine = factDate ? `${sourceName} ${fmtDMY(factDate)}` : sourceName;
  const gapLine = gapSentence;

  return {
    insurance,
    activity: input.activity,
    s6,
    s1,
    jobTitle: resolveJobTitle(input, rows),
    activityLabel: resignationFound || input.activity.state === 'resigned'
      ? resignationChipLabel(input.resignation?.date)
      : input.activity.state === 'active'
        ? 'Active'
        : input.activity.state === 'not_active'
          ? 'Not active'
          : 'غير محدد',
    gaps,
    notes,
    dateNotes,
    statusLine,
    gapLine,
    warad: {
      tab: rows.length
        ? waradSourceLabelOf((latestFact(rows.map((r) => ({ value: r, date: ymd(r.record_date), source: 'وارد التأمين' })))?.value ?? rows[0]))
        : null,
      s1Date: waradS1Date,
      s1Source: s1SourceLabel,
      s6Date: waradS6 ? ymd(waradS6.date) : null,
      movement: insurance.movement,
      fields: waradFieldsOf(rows),
    },
    systemNumber: cleanText(input.systemNumber) || null,
  };
}
