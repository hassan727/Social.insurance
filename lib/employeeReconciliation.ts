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
  warad: { s1Date: string | null; s6Date: string | null; movement: Movement | null };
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

export interface WaradRow {
  form_type: string | null;
  insurance_status: string | null;
  record_date: string | null;
  subscription_start_date: string | null;
  subscription_end_date: string | null;
  crm_number: string | null;
  job_title?: string | null;
  termination_reason?: string | null;
}

const normForm = (f: string | null) =>
  String(f || '')
    .replace(/\s+/g, '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

export async function loadWaradRows(nid: string | null): Promise<WaradRow[]> {
  if (!nid) return [];
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = supabaseService;
    const { data, error } = await sb
      .from('incoming_insurance_records')
      .select('form_type, insurance_status, record_date, subscription_start_date, subscription_end_date, crm_number, job_title, termination_reason')
      .eq('national_id', nid)
      .limit(50);
    if (error || !data) return [];
    return data as WaradRow[];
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
      .select('national_id, form_type, insurance_status, record_date, subscription_start_date, subscription_end_date, crm_number, job_title, termination_reason')
      .in('national_id', clean)
      .limit(5000);
    if (error || !data) return out;
    for (const r of data as Array<WaradRow & { national_id: string | null }>) {
      const nid = String(r.national_id ?? '').trim();
      if (!nid) continue;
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
    .filter((x) => x.value && x.value !== '—');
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
  const waradS1 = latestFact(
    (s1Typed.length ? s1Typed : s1Rows).map((r) => ({ value: 'س1', date: ymd(r.subscription_start_date), source: 'وارد التأمين' }))
  );
  const waradS1Date = waradS1 ? ymd(waradS1.date) : null;
  const otherStart = ymd(input.s1SocialDate);
  const s1Base = resolveS1(input.s1 ?? null, waradS1Date);
  // A start date another sheet carries is never the س1 date. It is not hidden either:
  // when there is no س1 date at all, the reason says the other sheet has one, so a
  // real date the system already holds is not lost to the person reading the card.
  const s1: S1Resolution = !s1Base.date && otherStart
    ? { ...s1Base, message: `${s1Base.message} — شيت التأمينات فيه تاريخ ${fmtDMY(otherStart)}، ومش س1 متورد` }
    : s1Base;
  if (s1.date) {
    dateNotes.push(
      s1.basis === 'supplied'
        ? `بداية الاشتراك (س1): ${fmtDMY(s1.date)} — متورد في أرقام وارد التأمين`
        : `بداية الاشتراك (س1): ${fmtDMY(s1.date)} — محسوب (${s1.formula})، ومش متورد في أرقام وارد التأمين`
    );
  } else {
    dateNotes.push(`بداية الاشتراك (س1): مفيش تاريخ — ${s1.message}`);
  }
  if (otherStart && otherStart !== s1.date) {
    dateNotes.push(`شيت التأمينات فيه تاريخ بداية اشتراك ${fmtDMY(otherStart)} — مش مصدر س1، معروض للتأكيد فقط`);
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
    const s6Reason = s6Row
      ? ['نوع الاستماره س6', s6Row.insurance_status ? `الحاله التامينية ${String(s6Row.insurance_status).trim()}` : null,
         s6Row.termination_reason ? `سبب الانتهاء ${String(s6Row.termination_reason).trim()}` : null].filter(Boolean).join(' · ')
      : '';
    if (!waradS6) {
      gaps.push({
        code: 's6',
        label: s6RowExists
          ? `س6 موجودة في وارد التأمين بدون تاريخ نهاية اشتراك — خلية «تاريخ نهاية الاشتراك» فاضية (${s6Reason})`
          : 'س6 مش في وارد التأمين',
      });
      if (s6RowExists) {
        dateNotes.push('س6: الصف موجود في وارد التأمين ونوع الاستمارة س6، والخلية اللي اتقرأت وفاضية هي «تاريخ نهاية الاشتراك»');
      }
    }
    const crm = String(input.resignation?.crm || '').trim() ||
      String(rows.map((r) => r.crm_number).find((c) => c && String(c).trim()) || '').trim();
    if (!crm) gaps.push({ code: 'crm', label: 'رقم CRM' });
    if (!input.resignation?.supplyDate) gaps.push({ code: 'supply', label: 'تاريخ التوريد' });
  }

  // ── one plain Arabic sentence built from the findings that actually ran ───
  // No column names and no field list: every clause below is the outcome of a
  // real check (a warad row exists? a supply date exists? a CRM number exists?),
  // and each case says only what that check found.
  const readinessSentence = (() => {
    if (!resignationFound || !gaps.length) return '';
    const hasWaradS6 = !!waradS6;
    const hasSupply = !gaps.some((g) => g.code === 'supply');
    const hasCrm = !gaps.some((g) => g.code === 'crm');
    const clauses: string[] = ['الموظف ماضي استقالة'];
    // A س6 row that exists without an end date is not a missing form. The sentence
    // says what is there and which cell is empty (Hassan, 2026-12-08).
    const s6RowHere = rows.some((r) => normForm(r.form_type) === 'س6');
    if (s6RowHere && !hasWaradS6) {
      clauses.push('وس6 موجودة في شيت وارد التأمين (نوع الاستمارة س6) بدون تاريخ نهاية اشتراك — الخلية فاضية' +
        (hasSupply ? '' : '، ومفيش تاريخ توريد مسجل'));
    } else if (!hasWaradS6 && !hasSupply) {
      clauses.push('ومفيش س6 متوردة — راجعنا شيت وارد التأمينات وملقيناش أي بيانات توريد مسجلة له');
    } else if (!hasWaradS6) {
      clauses.push('ويوجد تاريخ توريد مسجل، لكن لا توجد س6 موردة');
    } else if (!hasSupply) {
      clauses.push('ومسجل له س6 في شيت وارد التأمين، لكن لا يوجد تاريخ توريد مسجل');
    } else {
      clauses.push('وس6 وتاريخ التوريد مسجلان في شيت وارد التأمين');
    }
    if (!hasCrm) clauses.push('ولا يوجد رقم CRM مسجل له');
    return `${clauses.join('، ')}.`;
  })();

  const notes: string[] = [];
  if (readinessSentence) notes.push(readinessSentence);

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
  const gapLine = readinessSentence;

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
      s1Date: waradS1Date,
      s6Date: waradS6 ? ymd(waradS6.date) : null,
      movement: insurance.movement,
    },
    systemNumber: cleanText(input.systemNumber) || null,
  };
}
