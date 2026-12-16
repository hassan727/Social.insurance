import { getExactRowsForPerson, type ExactPersonRow } from './exactLookup';
import { compareSourcedCodes, type CodeDisagreement } from './sourceDisagreement';
import { classifySamePerson, type PossibleDuplicate } from './duplicatePeople';
import { supabaseService } from '@/lib/supabaseServer';
import { canonicalizeRow, baseSheetName, buildEmployeeSheetViews, displayPhone, type EmployeeSheetView } from './sheetFields';
import { loadPhonesForPerson, type PhoneValue } from './employeeContacts';
import { resolveAccountRecord } from '@/lib/accountResolver';
import { addAccountToPersonContext, computeActivity, latestResignationImportByAccount, loadActivityContext, loadActivityContextForPeople, type ActivityInput } from '@/lib/activityStatus';
import { resignationDateOf } from '@/lib/sheetDates';
import { checkNationalId } from '@/lib/nationalId';
import { resolveNationalIdForRow, type NationalIdResolution, type NationalIdCandidate } from '@/lib/nationalIdResolution';
import { visibleAccountOf } from './visibleAccounts';
import { buildLitMonths, monthKey, monthSource, monthSourceLabel, monthStatusPhrase, normCode, normNid, type MonthRow } from '@/lib/monthLighting';
import {
  buildResolvedState,
  jobTitleFromRows,
  loadWaradRows,
  socialS1FromRows,
  type ResolvedEmployeeState,
} from '@/lib/employeeReconciliation';
import { getOfficialPrintDate } from '@/lib/officialPrintRecord';
import { getEffectiveFields, getUnregisteredFieldSources, toFieldSourceView, type FieldSourceView } from './effectiveFields';
import { parseAnyDate } from '@/lib/dates';
import { resignationsFromLatestImport, rowsOfAccount, resignationIsRecorded, resignationRowsOf, rowAccountId } from './profileScope';
import { readIncomingRows } from './incomingRows';
import { sheetDateTextOf } from './sheetCellText';
import { WARAD_COLUMNS } from './waradColumns';
import { statusWordOf } from '@/lib/employeeState';
import { EMPTY_VALUE } from './uiText';

/** A date cell from any source as yyyy-mm-dd; other values keep their text. */
const isoDateOrNull = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  return parseAnyDate(v) ?? String(v).trim();
};

// س1 / س6 live in lib/subscriptionDates.ts (pure, one place). Re-exported here so
// every existing importer keeps working.
import {
  computeS1Date,
  firstMonthS1,
  readAttendance,
  computeS6Date,
  findCommonMonth,
  getDaysInMonth,
  type CommonMonth,
  type S1CalculationInfo,
  type S6CalculationInfo,
} from '@/lib/subscriptionDates';
export { computeS1Date, firstMonthS1, computeS6Date, findCommonMonth, getDaysInMonth };
export type { CommonMonth, S1CalculationInfo, S6CalculationInfo };

export interface SearchCandidate {
  id: string;
  national_id: string | null;
  employee_code: string | null;
  employee_name: string | null;
  source: string;
  source_label: string;
  company_account?: string | null;
  account_display?: {
    status: 'resolved' | 'conflict' | 'single' | 'unknown';
    code: string | null;
    masterCode: string | null;
    waradCode: string | null;
  };
  first_both_month?: string | null;
  first_both_year?: number | null;
  first_both_m?: number | null;
  attendance_days?: string | null;
  insurance_status?: string | null;
  /** resolved by the employee resolver (print → وارد التأمين), never a stored value */
  insurance_state?: 'insured' | 'not_insured' | 'unknown' | null;
  /** the sentence the resolver produced for that state (برنت / وارد التأمين — س6 (date)) */
  insurance_source_label?: string | null;
  /** س1 / س6 exactly as شيت وارد التأمينات carries them, for the card */
  warad_s1_date?: string | null;
  warad_s6_date?: string | null;
  /** the columns of his row in أرقام وارد التأمين, one card each on the result */
  warad_fields?: {
    formType: string | null;
    insuranceStatus: string | null;
    startDate: string | null;
    endDate: string | null;
    supplyMethod: string | null;
    crmNumber: string | null;
    recordDate: string | null;
    terminationReason: string | null;
    jobTitle: string | null;
  } | null;
  /** الرقم التأميني / رقم السيستم */
  system_number?: string | null;
  insurance_number?: string | null;
  job_title?: string | null;
  insurance_job_title?: string | null;
  phone_number?: string | null;
  subscription_start_date?: string | null;
  subscription_end_date?: string | null;
  hire_date?: string | null;
  /** the same dates as the sheet writes them, for display only */
  subscription_start_date_text?: string | null;
  subscription_end_date_text?: string | null;
  hire_date_text?: string | null;
  status?: string | null;
  has_resignation?: boolean;
  resignation_summary?: string;
  /** the resignation date the resignation sheet records (ISO), only when its rows agree on one */
  resignation_date?: string | null;
  /** الحالة المحسوبة بقاعدة 4 ديسمبر: مستقيل / أكتيف / نوت أكتيف — لا تُقرأ من نص الحالة المخزن */
  activity_state?: 'active' | 'not_active' | 'resigned' | 'no_data';
  activity_reason?: string;
  activity_months?: string[];
  sources?: string[];
  joint_periods?: string[];
  /** Source of each lit month: payroll / insurance / both (owner rule, 2026-12-07). */
  joint_period_sources?: Record<string, string>;
  target_month_status?: {
    year: number;
    month: number;
    inPayroll: boolean;
    inInsurance: boolean;
    inBoth: boolean;
    attendance_days?: string | null;
    statusLabel: string;
  } | null;
  s1_info?: S1CalculationInfo;
  s6_info?: S6CalculationInfo;
  s1_months?: { year: number; month: number; attendance_days: string | null; inBoth: boolean }[];
  /** months that carry his national id but not his employee code (never lit; a data gap) */
  nid_only_months?: string[];
  /** other master rows that look like the same man under a different national id (never merged here) */
  possible_duplicates?: PossibleDuplicate[];
  // Account-scoped search results (lib/accountSearch.ts): one result per employee record inside one account.
  account_id?: number | null;
  account_name?: string | null;
  account_code?: string | null;
  record_kind?: 'master' | 'unlinked_payroll';
  operating_no?: string | null;
  /** Plain Arabic facts for why this record needs review from the source. Empty or missing when there is no problem. */
  review_flags?: string[];
}

type PersonDraft = {
  id: string;
  national_id: string | null;
  employee_code: string | null;
  employee_name: string | null;
  company_account: string | null;
  status: string | null;
  insurance_status: string | null;
  insurance_number?: string | null;
  job_title?: string | null;
  insurance_job_title?: string | null;
  subscription_start_date?: string | null;
  subscription_end_date?: string | null;
  hire_date?: string | null;
  /** the same dates as the sheet writes them, for display only */
  subscription_start_date_text?: string | null;
  subscription_end_date_text?: string | null;
  hire_date_text?: string | null;
  phone_number?: string | null;
  masterAccountRaw?: string | null;
  waradAccountRaw?: string | null;
  sources: Set<string>;
};

/**
 * The key one search result row is grouped under.
 *
 * The national id is the identity, so it needs no account. A code repeats between
 * the two companies, and a name repeats inside one company, so both are keyed
 * inside the account the row belongs to: two people with one code, or two men with
 * one name, never collapse into one card. A row whose account is unknown keeps the
 * old unscoped key, because dropping it from the results would hide a person.
 */
function accountPartOf(companyAccount: string | null | undefined): string {
  const shown = visibleAccountOf(companyAccount);
  if (shown) return shown;
  return String(companyAccount ?? '').trim().toUpperCase();
}

function getPersonKey(r: {
  national_id?: string | null;
  employee_code?: string | null;
  employee_name?: string | null;
  company_account?: string | null;
}) {
  if (r.national_id && r.national_id.trim()) return `nat_${r.national_id.trim()}`;
  const account = accountPartOf(r.company_account);
  if (r.employee_code && r.employee_code.trim()) return account ? `code_${account}:${r.employee_code.trim()}` : `code_${r.employee_code.trim()}`;
  if (r.employee_name && r.employee_name.trim()) return account ? `name_${account}:${r.employee_name.trim()}` : `name_${r.employee_name.trim()}`;
  return null;
}

// The columns the search actually reads (2026-12-07 latency work). Selecting the
// whole row pulled jsonb payloads and fields no screen shows, so the transfer and
// the response were bigger than the answer needed.
const MASTER_SEARCH_COLS = 'id, national_id, employee_code, employee_name, company_account, current_status, insurance_status, insurance_number, current_job_title, insurance_job_title, insurance_start_date, hire_date, phone_number';
// Incoming insurance: read the CURRENT row of each operation (one per process), never the
// raw rows. A status change is an event in incoming_status_events, not a new row
// (migration 20261215000009), so the raw table would show an old status twice.
const incomingCurrent = () =>
  (supabaseService as unknown as { from: (t: string) => any }).from('v_incoming_current');

// The raw status columns travel with their derived meaning: insurance_state /
// procedure_status / supply_status / activity_state are what the screens read
// (migration 20261215000010). The raw values stay for evidence.
const WARAD_SEARCH_COLS = 'id, national_id, employee_code, employee_name, company_account, status, insurance_status, insurance_state, procedure_status, supply_status, activity_state, has_contradiction, contradiction_reason, insurance_number, job_title, insurance_job_title, subscription_start_date, subscription_end_date, raw_data';
const PAYROLL_SEARCH_COLS = 'id, national_id, employee_code, employee_name, job_title';
const INSURANCE_SEARCH_COLS = 'id, national_id, employee_code, employee_name, job_title, insurance_number';
const RESIGNATION_SEARCH_COLS = 'id, national_id, employee_code, employee_name, resignation_date, last_working_day, resignation_type';

/**
 * The account a source row was uploaded into (import_logs.account_id). Null when
 * the upload record does not name one — an unattributed row is never shown as
 * another account's fact (Hassan, 2026-12-16).
 */
async function importAccountIdOf(importId: unknown): Promise<number | null> {
  const id = String(importId ?? '').trim();
  if (!id) return null;
  try {
    const { data } = await supabaseService.from('import_logs').select('account_id').eq('id', id).maybeSingle();
    const a = (data as { account_id?: number | null } | null)?.account_id;
    return a === null || a === undefined ? null : Number(a);
  } catch {
    return null;
  }
}

function mergeIntoPersonMap(
  personMap: Map<string, PersonDraft>,
  records: Array<{
    id: string;
    national_id?: string | null;
    employee_code?: string | null;
    employee_name?: string | null;
    company_account?: string | null;
    status?: string | null;
    current_status?: string | null;
    insurance_status?: string | null;
    insurance_number?: string | null;
    job_title?: string | null;
    current_job_title?: string | null;
    insurance_job_title?: string | null;
    subscription_start_date?: string | null;
    insurance_start_date?: string | null;
    subscription_end_date?: string | null;
    hire_date?: string | null;
    phone_number?: string | null;
    /** the row as the sheet wrote it; a date cell keeps the sheet's own text here */
    raw_data?: Record<string, unknown> | null;
  }>,
  source: string
) {
  for (const raw of records) {
    const r = {
      id: raw.id,
      national_id: raw.national_id ? String(raw.national_id).trim() : null,
      employee_code: raw.employee_code ? String(raw.employee_code).trim() : null,
      employee_name: raw.employee_name ? String(raw.employee_name).trim() : null,
      company_account: raw.company_account ? String(raw.company_account).trim() : null,
      // No stored status: the state is computed from the payroll months (Hassan, 2026-12-16).
      status: null,
      insurance_status: raw.insurance_status ? String(raw.insurance_status).trim() : null,
      insurance_number: raw.insurance_number ? String(raw.insurance_number).trim() : null,
      job_title: (raw.current_job_title || raw.job_title) ? String(raw.current_job_title || raw.job_title).trim() : null,
      insurance_job_title: raw.insurance_job_title ? String(raw.insurance_job_title).trim() : null,
      // The parsed day for anything that compares or writes dates (the edit form),
      // and the sheet's own text for anything that shows one (Hassan, 2026-12-16).
      subscription_start_date: isoDateOrNull(raw.insurance_start_date || raw.subscription_start_date),
      subscription_end_date: isoDateOrNull(raw.subscription_end_date),
      hire_date: isoDateOrNull(raw.hire_date),
      subscription_start_date_text: sheetDateTextOf(raw, ['تاريخ بدايه الاشتراك', 'تاريخ بداية الاشتراك']) ?? (raw.insurance_start_date || raw.subscription_start_date || null),
      subscription_end_date_text: sheetDateTextOf(raw, ['تاريخ نهاية الاشتراك', 'تاريخ نهايه الاشتراك']) ?? (raw.subscription_end_date || null),
      hire_date_text: sheetDateTextOf(raw, ['تاريخ استلام العمل', 'تاريخ التعيين']) ?? (raw.hire_date || null),
      phone_number: raw.phone_number ? String(raw.phone_number).trim() : null,
    };

    const key = getPersonKey(r);
    if (!key) continue;

    const existing = personMap.get(key);
    if (!existing) {
      personMap.set(key, {
        id: r.id,
        national_id: r.national_id,
        employee_code: r.employee_code,
        employee_name: r.employee_name,
        company_account: r.company_account,
        masterAccountRaw: source === 'سجل الموظفين Master' ? r.company_account : null,
        waradAccountRaw: source === 'وارد التأمين' ? r.company_account : null,
        status: r.status,
        insurance_status: r.insurance_status,
        insurance_number: r.insurance_number,
        job_title: r.job_title,
        insurance_job_title: r.insurance_job_title,
        subscription_start_date: r.subscription_start_date,
        subscription_end_date: r.subscription_end_date,
        hire_date: r.hire_date,
        subscription_start_date_text: r.subscription_start_date_text,
        subscription_end_date_text: r.subscription_end_date_text,
        hire_date_text: r.hire_date_text,
        phone_number: r.phone_number,
        sources: new Set([source]),
      });
    } else {
      existing.sources.add(source);
      if (!existing.national_id && r.national_id) existing.national_id = r.national_id;
      if (!existing.employee_code && r.employee_code) existing.employee_code = r.employee_code;
      if ((!existing.employee_name || existing.employee_name === 'بدون اسم') && r.employee_name) {
        existing.employee_name = r.employee_name;
      }
      if (!existing.company_account && r.company_account) existing.company_account = r.company_account;
      if (source === 'سجل الموظفين Master' && !existing.masterAccountRaw && r.company_account) existing.masterAccountRaw = r.company_account;
      if (source === 'وارد التأمين' && !existing.waradAccountRaw && r.company_account) existing.waradAccountRaw = r.company_account;
      if (!existing.status && r.status) existing.status = r.status;
      if (!existing.insurance_status && r.insurance_status) existing.insurance_status = r.insurance_status;
      if (!existing.insurance_number && r.insurance_number) existing.insurance_number = r.insurance_number;
      if (!existing.job_title && r.job_title) existing.job_title = r.job_title;
      if (!existing.insurance_job_title && r.insurance_job_title) existing.insurance_job_title = r.insurance_job_title;
      if (!existing.subscription_start_date && r.subscription_start_date) existing.subscription_start_date = r.subscription_start_date;
      if (!existing.subscription_start_date_text && r.subscription_start_date_text) existing.subscription_start_date_text = r.subscription_start_date_text;
      if (!existing.subscription_end_date_text && r.subscription_end_date_text) existing.subscription_end_date_text = r.subscription_end_date_text;
      if (!existing.hire_date_text && r.hire_date_text) existing.hire_date_text = r.hire_date_text;
      if (!existing.subscription_end_date && r.subscription_end_date) existing.subscription_end_date = r.subscription_end_date;
      if (!existing.hire_date && r.hire_date) existing.hire_date = r.hire_date;
      if (!existing.phone_number && r.phone_number) existing.phone_number = r.phone_number;
    }
  }
}

/**
 * Enriches candidate drafts with full monthly attendance, S1/S6 readiness, and resignation data
 */
async function enrichPersonDrafts(
  distinctPeople: PersonDraft[],
  targetYear?: number,
  targetMonth?: number
): Promise<SearchCandidate[]> {
  // A national-id search carries national ids, not a table: read only those
  // people's rows by index instead of loading the whole payroll table for one
  // lookup (2026-12-07: 76 paged reads, 11.2 s of database time). A wide batch,
  // a name or code search, and every other caller keep the table-wide cache.
  const nidOf = (p: PersonDraft) => String(p.national_id ?? '').replace(/\D/g, '');
  const allNationalIds = distinctPeople.length > 0 && distinctPeople.length <= 3 &&
    distinctPeople.every((p) => nidOf(p).length === 14);
  // The activity context and each person's own rows are independent reads, so
  // they go out together: the person waits for the slower one, not for both in
  // turn (2026-12-09).
  const actxP = allNationalIds
    ? loadActivityContextForPeople(distinctPeople.map((p) => ({
        company_account: p.company_account,
        employee_code: p.employee_code,
        national_id: nidOf(p),
        employee_name: p.employee_name,
      })))
    : loadActivityContext();
  return Promise.all(
    distinctPeople.map(async (p) => {
      // Build conditions for matching this person
      const orConds: string[] = [];
      const cleanDraftNid = p.national_id ? p.national_id.replace(/\D/g, '') : '';
      if (cleanDraftNid.length === 14) {
        // STRICT ISOLATION: When a 14-digit National ID is present, NEVER cross-match on employee_code with OR!
        orConds.push(`national_id.eq.${cleanDraftNid}`);
      } else {
        if (p.national_id) orConds.push(`national_id.eq.${p.national_id}`);
        if (p.employee_code) orConds.push(`employee_code.eq.${p.employee_code}`);
      }

      let companyAccount = p.company_account;
      let insuranceStatus = p.insurance_status;
      let status = p.status;
      let hasResignation = false;
      let resignationSummary = EMPTY_VALUE;
      let firstBothMonth: string | null = null;
      let firstBothYear: number | null = null;
      let firstBothM: number | null = null;
      let attendanceDays: string | null = null;
      const jointPeriods: string[] = [];
      const jointPeriodSources: Record<string, string> = {};
      let targetMonthStatus: {
        year: number;
        month: number;
        inPayroll: boolean;
        inInsurance: boolean;
        inBoth: boolean;
        attendance_days: string | null;
        statusLabel: string;
      } | null = null;
      let accountDisplay: SearchCandidate['account_display'] = undefined;
      // The rule's verdict is computed from the context the reads below come back
      // with, so it is assigned in each branch instead of before them.
      let act!: ReturnType<typeof computeActivity>;

      if (orConds.length > 0) {
        const orClause = orConds.join(',');

        const [personRows, actx] = await Promise.all([Promise.all([
          // Fetch from incoming_insurance (ordered latest first): the current-row
          // view when the database has it, the base table otherwise (2026-12-16).
          readIncomingRows(supabaseService as unknown as { from: (t: string) => unknown }, { nid: cleanDraftNid || p.national_id, limit: 5 }),

          // Fetch all payroll records ordered ascending
          supabaseService
            .from('monthly_payroll_records')
            .select('period_year, period_month, attendance_days, account_id, national_id, employee_code')
            .or(orClause)
            .order('period_year', { ascending: true })
            .order('period_month', { ascending: true }),

          // Fetch all monthly insurance records ordered ascending
          supabaseService
            .from('monthly_insurance_records')
            .select('period_year, period_month, account_id, national_id, employee_code')
            .or(orClause)
            .order('period_year', { ascending: true })
            .order('period_month', { ascending: true }),

          // Fetch resignation records
          supabaseService
            .from('resignation_records')
            .select('resignation_date, resignation_type, last_working_day, import_id')
            .or(orClause)
            .limit(1)
            .maybeSingle(),

          // Fetch from employees_master
          supabaseService
            .from('employees_master')
            .select('company_account, current_status, insurance_status, employee_name, employee_code, insurance_number, current_job_title, insurance_job_title, insurance_start_date, hire_date, phone_number')
            .or(orClause)
            .limit(1)
            .maybeSingle(),
        ]), actxP]);
        const [incomingRes, payData, miData, resData, masterData] = personRows;

        // v_incoming_current already gives one row per operation with its current status,
        // so this is a plain choice between that person's operations, not a row count.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const incomingRows = ((incomingRes as { rows?: unknown[] }).rows || []) as any[];
        const incomingData = {
          data: incomingRows.find((r) => r.insurance_number && String(r.insurance_number).trim() !== '0' && r.insurance_state) ||
                incomingRows.find((r) => r.insurance_number && String(r.insurance_number).trim() !== '0') ||
                incomingRows.find((r) => r.insurance_state) ||
                incomingRows[0] || null
        };

        if (incomingData.data) {
          if (!companyAccount && incomingData.data.company_account) companyAccount = incomingData.data.company_account;
          if (!insuranceStatus && incomingData.data.insurance_status) insuranceStatus = incomingData.data.insurance_status;
          if (!status && incomingData.data.status) status = incomingData.data.status;
          if ((!p.employee_name || p.employee_name === 'بدون اسم') && incomingData.data.employee_name) {
            p.employee_name = incomingData.data.employee_name;
          }
          if (!p.insurance_number && incomingData.data.insurance_number) p.insurance_number = incomingData.data.insurance_number;
          if (!p.job_title && incomingData.data.job_title) p.job_title = incomingData.data.job_title;
          if (!p.insurance_job_title && incomingData.data.insurance_job_title) p.insurance_job_title = incomingData.data.insurance_job_title;
          if (!p.subscription_start_date && incomingData.data.subscription_start_date) p.subscription_start_date = incomingData.data.subscription_start_date;
          if (!p.subscription_end_date && incomingData.data.subscription_end_date) p.subscription_end_date = incomingData.data.subscription_end_date;
        }

        // Dynamic fallback from employees_master if fields missing in incoming_insurance
        if (masterData.data) {
          if (!companyAccount && masterData.data.company_account) companyAccount = masterData.data.company_account;
          if (!insuranceStatus && masterData.data.insurance_status) insuranceStatus = masterData.data.insurance_status;
          if ((!p.employee_name || p.employee_name === 'بدون اسم') && masterData.data.employee_name) {
            p.employee_name = masterData.data.employee_name;
          }
          if (!p.insurance_number && masterData.data.insurance_number) p.insurance_number = masterData.data.insurance_number;
          if (!p.job_title && masterData.data.current_job_title) p.job_title = masterData.data.current_job_title;
          if (!p.insurance_job_title && masterData.data.insurance_job_title) p.insurance_job_title = masterData.data.insurance_job_title;
          if (!p.subscription_start_date && masterData.data.insurance_start_date) p.subscription_start_date = masterData.data.insurance_start_date;
          if (!p.hire_date && masterData.data.hire_date) p.hire_date = masterData.data.hire_date;
          if (!p.phone_number && masterData.data.phone_number) p.phone_number = masterData.data.phone_number;
        }

        // ── Account display (fail-closed): resolve BOTH sources against
        // company_accounts. A master-vs-warad contradiction must never render
        // as one definitive company, and monthly claims built from unscoped
        // rows are withheld while the account is unresolved.
        const masterRaw = p.masterAccountRaw || (masterData.data?.company_account as string) || null;
        const waradRaw = p.waradAccountRaw || (incomingData.data?.company_account as string) || null;
        // Account decision (owner rule, 2026-12-07): the monthly rows decide,
        // because those are the actual transactions; when they sit in more than
        // one account the most recent month wins. With no monthly rows at all,
        // the 13-tab workbook decides. The warad sheet never decides on its own:
        // it stays visible as a warning when it disagrees.
        const monthlyRows = [
          ...(payData.data || []).map((r) => ({ y: Number(r.period_year), m: Number(r.period_month), a: Number(r.account_id), pay: true })),
          ...(miData.data || []).map((r) => ({ y: Number(r.period_year), m: Number(r.period_month), a: Number(r.account_id), pay: false })),
        ].filter((r) => Number.isInteger(r.a) && r.a > 0);
        monthlyRows.sort((x, y) => (y.y - x.y) || (y.m - x.m) || (Number(y.pay) - Number(x.pay)));
        const monthlyAccountId = monthlyRows.length ? monthlyRows[0].a : null;

        const [masterAcc, waradAcc, monthlyAcc] = await Promise.all([
          masterRaw ? resolveAccountRecord(masterRaw) : Promise.resolve(null),
          waradRaw ? resolveAccountRecord(waradRaw) : Promise.resolve(null),
          monthlyAccountId !== null ? resolveAccountRecord(String(monthlyAccountId)) : Promise.resolve(null),
        ]);
        const decidedAcc = monthlyAcc || masterAcc || null;
        const accountWarning = Boolean(
          decidedAcc &&
            ((masterAcc && masterAcc.id !== decidedAcc.id) || (waradAcc && waradAcc.id !== decidedAcc.id))
        );
        const masterCodeShown = masterAcc?.account_code ?? null;
        const waradCodeShown = waradAcc?.account_code ?? null;
        accountDisplay = decidedAcc
          ? {
              status: (accountWarning ? 'conflict' : monthlyAcc && masterAcc ? 'resolved' : 'single') as 'conflict' | 'resolved' | 'single',
              code: decidedAcc.account_code,
              masterCode: masterCodeShown,
              waradCode: waradCodeShown,
            }
          : { status: 'unknown' as const, code: null, masterCode: masterCodeShown, waradCode: waradCodeShown };
        if (decidedAcc) {
          companyAccount = decidedAcc.account_code;
        }

        const payrolls = payData.data || [];
        const insurances = miData.data || [];
        const resRec = resData.data;

        // Check resignation — two conditions, the same ones the file uses
        // (Hassan, 2026-12-16): the row has to record a resignation (a date, a
        // last working day or a type), and it has to belong to his account. An
        // empty Modern row used to mark a Gas employee as resigned here.
        if (resRec && resignationIsRecorded(resRec as { resignation_date?: string | null; last_working_day?: string | null; resignation_type?: string | null })) {
          const resAccount = await importAccountIdOf((resRec as { import_id?: string | null }).import_id);
          const belongs = resAccount === null ? decidedAcc === null : decidedAcc !== null && resAccount === decidedAcc.id;
          if (belongs) {
            hasResignation = true;
            const rDate = resRec.resignation_date ? `بتاريخ ${resRec.resignation_date}` : '';
            const rType = resRec.resignation_type ? `(${resRec.resignation_type})` : '';
            resignationSummary = `مستقيل ${rDate} ${rType}`.trim();
          }
        }

        // ── Month lighting (owner rule, 2026-12-07) ──────────────────────────
        // A month lights when that month holds a row carrying BOTH his national
        // id AND his employee code, inside his account: «طول ما الرقم القومي
        // بتاعه وكود أداؤه موجود في الشهر… مع الفصل ما بين الأكونتين». One key
        // alone never lights a month, and Gas and Modern never light each
        // other's months. What the month holds decides the label:
        // مرتبات وتأمينات / مرتبات / تأمينات (lib/monthLighting.ts).
        const personNid = normNid(p.national_id);
        const personCode = String(
          p.employee_code || (masterData.data?.employee_code as string) || (incomingData.data?.employee_code as string) || ''
        ).trim();
        const decidedAccountId = decidedAcc?.id ?? null;
        // The account is not passed as a filter: the row must carry BOTH his
        // national id and his code, which is what keeps two people apart. A
        // month that came from a second account he was really paid in still
        // belongs to him, and the row keeps its own account_id.
        const litMonths = buildLitMonths(
          payrolls as MonthRow[],
          insurances as MonthRow[],
          { accountId: null, nationalId: personNid, employeeCode: personCode }
        );
        for (const lit of litMonths) {
          jointPeriods.push(lit.key);
          jointPeriodSources[lit.key] = lit.source;
        }
        const litByKey = new Map(litMonths.map((m) => [m.key, m]));

        // A month that holds his national id but not his employee code (or the
        // other way round) is never lit. Naming those months keeps a data gap
        // visible instead of looking like the person was absent that month.
        const nidOnly = new Set<string>();
        if (personNid.length === 14) {
          for (const r of [...payrolls, ...insurances] as MonthRow[]) {
            if (normNid(r.national_id) !== personNid) continue;
            if (decidedAccountId !== null && Number(r.account_id) !== decidedAccountId) continue;
            const k = monthKey(r.period_year, r.period_month);
            if (!litByKey.has(k) && normCode(r.employee_code) !== normCode(personCode)) nidOnly.add(k);
          }
        }
        const nidOnlyMonths = [...nidOnly].sort();

        const bothMonths = litMonths.filter((m) => m.source === 'both');
        const latestLit = litMonths.length ? litMonths[litMonths.length - 1] : null;
        if (bothMonths.length) {
          firstBothMonth = `${bothMonths[0].month} / ${bothMonths[0].year}`;
          firstBothYear = bothMonths[0].year;
          firstBothM = bothMonths[0].month;
        } else if (litMonths.some((m) => m.source === 'payroll')) {
          firstBothMonth = 'مرتبات (لم يظهر في التأمينات معاً)';
        } else if (litMonths.length) {
          firstBothMonth = 'تأمينات (لم يظهر في المرتبات معاً)';
        } else {
          firstBothMonth = 'لم يظهر في الملفات الشهرية بعد';
        }
        attendanceDays =
          latestLit?.attendanceDays === null || latestLit?.attendanceDays === undefined
            ? '—'
            : String(latestLit.attendanceDays);

        // The month the card speaks about: the one he picked, else the latest lit.
        if (targetYear && targetMonth) {
          const lit = litByKey.get(monthKey(targetYear, targetMonth));
          const inP = lit ? lit.source === 'payroll' || lit.source === 'both' : false;
          const inI = lit ? lit.source === 'insurance' || lit.source === 'both' : false;
          targetMonthStatus = {
            year: targetYear,
            month: targetMonth,
            inPayroll: inP,
            inInsurance: inI,
            inBoth: inP && inI,
            attendance_days:
              lit?.attendanceDays === null || lit?.attendanceDays === undefined ? null : String(lit.attendanceDays),
            statusLabel: lit ? monthSourceLabel(lit.source) : 'غير مسجل في هذا الشهر',
          };
        }

        // Every lit month, for the interactive س1 picker: clicking a lit month
        // recomputes س1 from that month's attendance (Hassan, 2026-12-07).
        const s1Months = litMonths.map((m) => ({
          year: m.year,
          month: m.month,
          // SearchCandidate carries the monthly row's own shape, where the day count
          // arrives as text from the sheet.
          attendance_days: m.attendanceDays === null ? null : String(m.attendanceDays),
          inBoth: m.source === 'both',
        }));

        // ── س1: first month in both sheets, from that month's attendance ──
        // The date his own س1 row in أرقام وارد التأمين carries is decided with
        // the rest of the resolved state (buildResolvedState), so the card's date
        // and its ✓/✗ line come from one answer. Here only the attendance formula
        // is computed; a month with no attendance yields no date, never day 1.
        const s1Month = bothMonths[0] ?? null;
        const s1_info = computeS1Date(s1Month?.year, s1Month?.month, s1Month?.attendanceDays, null);

        // ── س6: the last month in both sheets, day after his last attended day ──
        // الحالة تأتي من القاعدة المحسوبة (استقالة ثم آخر شهرين)، مش من نص الحالة المخزن.
        // The account used here can be decided later in this function. A per-person
        // context holds only the account it was built for, so read the decided one
        // before applying the rule (the table-wide context already has every account).
        const ruleCtx = allNationalIds
          ? await addAccountToPersonContext(actx, {
              company_account: companyAccount,
              employee_code: p.employee_code,
              national_id: p.national_id,
              employee_name: p.employee_name,
            })
          : actx;
        act = computeActivity(
          { company_account: companyAccount, employee_code: p.employee_code, national_id: p.national_id, employee_name: p.employee_name },
          ruleCtx
        );
        const isEmpActive = act.state === 'active';
        const lastBoth = bothMonths.length ? bothMonths[bothMonths.length - 1] : null;
        const s6_info = computeS6Date(
          lastBoth ? { year: lastBoth.year, month: lastBoth.month, attendance_days: lastBoth.attendanceDays } : null,
          isEmpActive,
          hasResignation
        );

        // Fail-closed on unresolved account conflict: withhold every
        // monthly-derived claim (they are computed from rows that are NOT
        // account-scoped at this level) and never present absence of monthly
        // evidence as affirmative employment/termination.
        // A disagreement between the sheets is a warning, not a block (owner
        // rule, 2026-12-07): which month a person is in, and his computed
        // status, are facts about the person, not about a spelling of the
        // account. The warning badge stays on the card through account_display.
        const withhold = false;
        const withheldS6: S6CalculationInfo = {
          calculatedDate: null, formula: 'لا توجد قيمة مسجلة', sourceMonth: null, sourceYear: null,
          daysInMonth: null, workDays: null,
          status: 'insufficient_data',
          message: 'لا يمكن احتساب س٦ — الشركة الموظف غير محسوم (تعارض بين الدليل ووارد التأمين) — يحتاج مراجعة',
        };

        return {
          id: p.id,
          national_id: p.national_id,
          employee_code: p.employee_code,
          employee_name: p.employee_name || 'بدون اسم',
          company_account: withhold ? 'لا توجد قيمة مسجلة' : (companyAccount || 'لا توجد قيمة مسجلة'),
          account_display: accountDisplay,
          first_both_month: withhold ? 'محجوب — الشركة غير محسوم' : (firstBothMonth || 'غير متوفر'),
          first_both_year: withhold ? null : firstBothYear,
          first_both_m: withhold ? null : firstBothM,
          attendance_days: withhold ? 'لا توجد قيمة مسجلة' : (attendanceDays || 'لا توجد قيمة مسجلة'),
          insurance_status: insuranceStatus || 'غير مسجل',
          insurance_number: p.insurance_number || (incomingData?.data?.insurance_number as string) || null,
          job_title: p.job_title || (incomingData?.data?.job_title as string) || null,
          insurance_job_title: p.insurance_job_title || (incomingData?.data?.insurance_job_title as string) || null,
          subscription_start_date: p.subscription_start_date || (incomingData?.data?.subscription_start_date as string) || null,
          subscription_start_date_text: p.subscription_start_date_text || null,
          subscription_end_date_text: p.subscription_end_date_text || null,
          hire_date_text: p.hire_date_text || null,
          subscription_end_date: p.subscription_end_date || (incomingData?.data?.subscription_end_date as string) || null,
          hire_date: p.hire_date || null,
          phone_number: p.phone_number || null,
          status: status || EMPTY_VALUE,
          has_resignation: hasResignation,
          resignation_summary: resignationSummary,
          resignation_date: act.resignation_date ?? null,
          activity_state: act.state,
          activity_reason: act.reason,
          activity_months: act.months,
          source: 'consolidated',
          source_label: Array.from(p.sources).join(' • '),
          sources: Array.from(p.sources),
          joint_periods: jointPeriods,
          joint_period_sources: jointPeriodSources,
          target_month_status: withhold ? null : targetMonthStatus,
          s1_info: withhold ? undefined : s1_info,
          s6_info: withhold ? withheldS6 : s6_info,
          s1_months: withhold ? [] : s1Months,
          nid_only_months: withhold ? [] : nidOnlyMonths,
        };
      }

      // No identifier to read rows with: the verdict still comes from the context
      // (resignation / شيت الرزاين), which is what the top-of-loop computation did.
      act = computeActivity(
        { company_account: p.company_account, employee_code: p.employee_code, national_id: p.national_id, employee_name: p.employee_name },
        await actxP
      );

      return {
        id: p.id,
        national_id: p.national_id,
        employee_code: p.employee_code,
        employee_name: p.employee_name || 'بدون اسم',
        company_account: companyAccount || 'لا توجد قيمة مسجلة',
        account_display: accountDisplay,
        first_both_month: firstBothMonth || 'غير متوفر',
        first_both_year: firstBothYear,
        first_both_m: firstBothM,
        attendance_days: attendanceDays || 'لا توجد قيمة مسجلة',
        insurance_status: insuranceStatus || 'غير مسجل',
        insurance_number: p.insurance_number || null,
        job_title: p.job_title || null,
        insurance_job_title: p.insurance_job_title || null,
        subscription_start_date: p.subscription_start_date || null,
        subscription_start_date_text: p.subscription_start_date_text || null,
        subscription_end_date_text: p.subscription_end_date_text || null,
        hire_date_text: p.hire_date_text || null,
        subscription_end_date: p.subscription_end_date || null,
        hire_date: p.hire_date || null,
        phone_number: p.phone_number || null,
        status: status || EMPTY_VALUE,
        has_resignation: hasResignation,
        resignation_summary: resignationSummary,
        resignation_date: act.resignation_date ?? null,
        activity_state: act.state,
        activity_reason: act.reason,
        activity_months: act.months,
        source: 'consolidated',
        source_label: Array.from(p.sources).join(' • '),
        sources: Array.from(p.sources),
        joint_periods: jointPeriods,
        target_month_status: targetMonthStatus,
        nid_only_months: [],
      };
    })
  );
}

/**
 * Intelligent, Hierarchical, Zero-AI Employee Search
 * Handles:
 *  1. Batch Search: Pasting multiple IDs/Codes separated by commas or newlines (1 to 100 items) -> returns all of them!
 *  2. Exact 14-digit National ID: Strictly exact match (`eq`) -> returns strictly that 1 employee!
 *  3. Exact Employee Code or Insurance Number -> returns exact matching employee(s)!
 *  4. Prefix search for active typing (starts-with only, never middle wildcard!)
 *  5. Text / Name search (ranked by prefix match first)
 */
/**
 * Search employees across all datasets — STRICTLY BY NATIONAL ID (14 digits) ONLY.
 * Searching by employee code, insurance number, or names is intentionally disabled
 * to prevent duplicate mass entries and keep the search history log accurate and uncluttered.
 *
 * Supported formats:
 *  1. Exactly 14 digits National ID (single query)
 *  2. Multiple 14-digit National IDs separated by commas or newlines (batch query)
 */
async function findArchiveAndRequestCandidates(personMap: Map<string, PersonDraft>, nationalIds: string[]) {
  if (nationalIds.length === 0) return;
  const { data } = await supabaseService.from('sheet_data')
    .select('id,row_national_id,row_name,row_code,dynamic_sheets!inner(sheet_name)')
    .in('row_national_id', nationalIds)
    .in('dynamic_sheets.sheet_name', ['Archives', 'Requests'])
    .eq('is_latest', true);
  for (const line of (data ?? [])) {
    if (!line.row_national_id || !nationalIds.includes(line.row_national_id)) continue;
    if (!line.dynamic_sheets?.sheet_name) continue;
    mergeIntoPersonMap(personMap, [{ id: line.id, national_id: line.row_national_id,
      employee_name: line.row_name, employee_code: line.row_code }], line.dynamic_sheets.sheet_name);
  }
}

export async function searchEmployees(
  query: string,
  targetYear?: number,
  targetMonth?: number
): Promise<SearchCandidate[]> {
  const rawQ = (query || '').trim();
  if (!rawQ) return [];

  // 1. Detect if input contains multiple lines or commas (Batch Search by 14-digit National IDs)
  const tokens = rawQ
    .split(/[\r\n,]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  // ── BATCH SEARCH MODE (e.g. 2 to 100 National IDs pasted at once) ─
  if (tokens.length > 1) {
    const personMap = new Map<string, PersonDraft>();
    const batchNatIds: string[] = [];

    for (const tok of tokens) {
      const d = tok.replace(/\D/g, '');
      if (d.length === 14) batchNatIds.push(d);
    }

    if (batchNatIds.length > 0) {
      const [mRes, iRes, pRes, miRes, rRes] = await Promise.all([
        supabaseService.from('employees_master').select(MASTER_SEARCH_COLS).in('national_id', batchNatIds),
        incomingCurrent().select(WARAD_SEARCH_COLS).in('national_id', batchNatIds),
        supabaseService.from('monthly_payroll_records').select(PAYROLL_SEARCH_COLS).in('national_id', batchNatIds),
        supabaseService.from('monthly_insurance_records').select(INSURANCE_SEARCH_COLS).in('national_id', batchNatIds),
        supabaseService.from('resignation_records').select(RESIGNATION_SEARCH_COLS).in('national_id', batchNatIds),
      ]);
      mergeIntoPersonMap(personMap, mRes.data || [], 'سجل الموظفين Master');
      mergeIntoPersonMap(personMap, iRes.data || [], 'وارد التأمين');
      mergeIntoPersonMap(personMap, pRes.data || [], 'المرتبات');
      mergeIntoPersonMap(personMap, miRes.data || [], 'التأمينات');
      mergeIntoPersonMap(personMap, (rRes.data || []).filter((r) => resignationIsRecorded(r as { resignation_date?: string | null })), 'الاستقالات');

      await findArchiveAndRequestCandidates(personMap, batchNatIds);
      const distinct = Array.from(personMap.values()).slice(0, 100);
      return enrichPersonDrafts(distinct, targetYear, targetMonth);
    }

    return [];
  }

  // ── SINGLE ITEM SEARCH MODE: STRICT 14-DIGIT NATIONAL ID ONLY ──
  const q = tokens[0] || rawQ;
  const digitsOnly = q.replace(/\D/g, '');

  if (digitsOnly.length === 14) {
    const personMap = new Map<string, PersonDraft>();

    const [masterRes, insRes, payRes, miRes, resRes] = await Promise.all([
      supabaseService.from('employees_master').select(MASTER_SEARCH_COLS).eq('national_id', digitsOnly).limit(5),
      incomingCurrent().select(WARAD_SEARCH_COLS).eq('national_id', digitsOnly).limit(5),
      supabaseService.from('monthly_payroll_records').select(PAYROLL_SEARCH_COLS).eq('national_id', digitsOnly).limit(5),
      supabaseService.from('monthly_insurance_records').select(INSURANCE_SEARCH_COLS).eq('national_id', digitsOnly).limit(5),
      supabaseService.from('resignation_records').select(RESIGNATION_SEARCH_COLS).eq('national_id', digitsOnly).limit(5),
    ]);

    mergeIntoPersonMap(personMap, masterRes.data || [], 'سجل الموظفين Master');
    mergeIntoPersonMap(personMap, insRes.data || [], 'وارد التأمين');
    mergeIntoPersonMap(personMap, payRes.data || [], 'المرتبات');
    mergeIntoPersonMap(personMap, miRes.data || [], 'التأمينات');
    mergeIntoPersonMap(personMap, (resRes.data || []).filter((r) => resignationIsRecorded(r as { resignation_date?: string | null })), 'الاستقالات');

    await findArchiveAndRequestCandidates(personMap, [digitsOnly]);
    // Strict filter: only people who actually have this exact 14-digit national ID
    const distinct = Array.from(personMap.values()).filter(p => p.national_id === digitsOnly);
    if (distinct.length > 0) {
      return enrichPersonDrafts(distinct, targetYear, targetMonth);
    }
    return [];
  }

  // If not exactly 14 digits, do not search by codes, insurance numbers, or names
  return [];
}

export interface MonthAvailability {
  year: number;
  month: number;
  hasPayroll: boolean;
  hasInsurance: boolean;
}

const periodsCache = new Map<string, { value: MonthAvailability[]; at: number }>();
const ACCOUNT_TTL_MS = Number(process.env.ACTIVITY_TTL_MS ?? 15 * 60_000);

/**
 * The months each account has imported. Account-level, read-only, and it changes
 * only when an import lands — so it is cached on the same window as the rest of
 * the app instead of being re-read on every card (2026-12-09).
 */
export async function getAvailableImportedPeriods(accountId?: number | number[] | null): Promise<MonthAvailability[]> {
  const key = JSON.stringify(accountId ?? null);
  const hit = periodsCache.get(key);
  if (hit && Date.now() - hit.at < ACCOUNT_TTL_MS) return hit.value;
  const value = await computeAvailableImportedPeriods(accountId);
  periodsCache.set(key, { value, at: Date.now() });
  return value;
}

async function computeAvailableImportedPeriods(accountId?: number | number[] | null): Promise<MonthAvailability[]> {
  let logsQuery = supabaseService
    .from('import_logs')
    .select('source_type, period_year, period_month')
    .not('period_year', 'is', null)
    .not('period_month', 'is', null);
  // Only the accounts the person actually appears in contribute periods, so an
  // unrelated company's file never lights his chips. A person who was paid in
  // two accounts gets both accounts' months.
  if (Array.isArray(accountId)) {
    if (accountId.length > 0) logsQuery = logsQuery.in('account_id', accountId);
  } else if (accountId !== undefined && accountId !== null) {
    logsQuery = logsQuery.eq('account_id', accountId);
  }
  const { data: logs } = await logsQuery;

  const periodsMap = new Map<string, { year: number; month: number; hasPayroll: boolean; hasInsurance: boolean }>();

  (logs || []).forEach((log) => {
    if (log.period_year && log.period_month) {
      const key = `${log.period_year}-${String(log.period_month).padStart(2, '0')}`;
      const entry = periodsMap.get(key) || {
        year: log.period_year,
        month: log.period_month,
        hasPayroll: false,
        hasInsurance: false,
      };

      if (log.source_type === 'monthly_payroll') entry.hasPayroll = true;
      if (log.source_type === 'monthly_insurance') entry.hasInsurance = true;

      periodsMap.set(key, entry);
    }
  });

  // Sort periods descending
  return Array.from(periodsMap.values()).sort((a, b) => {
    if (a.year !== b.year) return b.year - a.year;
    return b.month - a.month;
  });
}

export interface UnifiedEmployeeProfile {
  found: boolean;
  masterId?: string | null;
  companyAccount?: string | null;
  companySource?: string | null;
  employeeCode?: string | null;
  employeeName?: string | null;
  nationalId?: string | null;
  currentStatus?: string | null;
  jobTitle?: string | null;
  region?: string | null;
  department?: string | null;
  hireDate?: string | null;
  phoneNumber?: string | null;
  address?: string | null;
  notes?: string | null;

  // Sheet-specific sections
  archives?: {
    contract?: string | null;
    idCard?: string | null;
    qualification?: string | null;
    military?: string | null;
    birthCertificate?: string | null;
    workPermit?: string | null;
    criminalRecord?: string | null;
    photos?: string | null;
    skillTest?: string | null;
    scan?: string | null;
    completenessScore: number;
    missingCount: number;
    availableCount: number;
    raw?: Record<string, unknown> | null;
  } | null;

  medical?: {
    exam111Status?: string | null;
    medicalCardStatus?: string | null;
    receiveDate?: string | null;
    issueDate?: string | null;
    renewal1?: string | null;
    renewal2?: string | null;
    privateMedical?: string | null;
    batch?: string | null;
    sendDate?: string | null;
    raw?: Record<string, unknown> | null;
  } | null;

  bank?: {
    saib?: string | null;
    cib?: string | null;
    adib?: string | null;
    dopay?: string | null;
    bankTransfer?: string | null;
    primaryBank?: string | null;
    accountNumber?: string | null;
    raw?: Record<string, unknown> | null;
  } | null;

  deductions?: Array<{
    type?: string | null;
    amount?: number | string | null;
    beneficiary?: string | null;
    department?: string | null;
    raw?: Record<string, unknown>;
  }>;

  discrepancies?: Array<{
    note?: string | null;
    actualSite?: string | null;
    region?: string | null;
    hireDate?: string | null;
    raw?: Record<string, unknown>;
  }>;

  requests?: Array<{
    requestType?: string | null;
    status?: string | null;
    date?: string | null;
    recipient?: string | null;
    notes?: string | null;
    raw?: Record<string, unknown>;
  }>;

  workInsurance?: {
    month5?: string | number | null;
    month6?: string | number | null;
    month7?: string | number | null;
    totalMonths?: string | number | null;
    /** «الاجر الشامل» in شغل تامينات — one column of that row, never the salary */
    totalSalary?: string | number | null;
    /** «الاجر التامينى» in the same row */
    insuranceSalary?: string | number | null;
    /** «الحاله التامينيه» in the same row */
    insuranceStatus?: string | null;
    raw?: Record<string, unknown> | null;
  } | null;

  socialInsuranceSheet?: {
    insuranceNumber?: string | null;
    insuranceSalary?: string | number | null;
    insuranceJobTitle?: string | null;
    subscriptionStartDate?: string | null;
    supplyMethod?: string | null;
    crmNumber?: string | null;
    raw?: Record<string, unknown> | null;
  } | null;

  allSheetsRaw?: Record<string, Record<string, unknown>>;
  /** every sheet the employee appears in, all rows, original headers (profile tab "كل الشيتات") */
  allSheets?: EmployeeSheetView[];
}

export interface EmployeeDetailsResult {
  // Exact sheet rows linked to this person by national ID (exact_sheets link table).
  exact_rows?: ExactPersonRow[];
  /** employees_master.id for the person this card is about; null when the person
   *  only exists as sheet rows. The card's editing surface needs it. */
  master_id?: string | null;
  identifiers: {
    national_id: string | null;
    employee_code: string | null;
    /** plain words naming where employee_code was taken from when the row itself had none */
    employee_code_source?: string | null;
    employee_name: string | null;
  };
  conflicts: string[];
  /** every phone he has, deduped after normalisation, each with the sheets that carried it */
  phones?: PhoneValue[];
  /** other master rows that look like the same man under a different national id (never merged here) */
  possible_duplicates?: PossibleDuplicate[];
  /** where the sources disagree about the employee code: both codes, each with its source */
  code_disagreement?: CodeDisagreement;
  // Cross-source field disagreements detected by the consolidation merge:
  // field key -> per-source newest values. The scalar value is WITHHELD
  // (never auto-selected); every competing value is shown with its source.
  field_conflicts?: Record<string, { source: string; value: unknown; at: string }[]>;
  accountDisplay?: {
    status: 'resolved' | 'conflict' | 'unknown';
    code: string | null;
    masterCode: string | null;
    waradCode: string | null;
  };
  latest_evidence?: {
    withheld: boolean;
    payroll: { year: number; month: number; accountCode: string | null } | null;
    insurance: { year: number; month: number; accountCode: string | null } | null;
  };
  incomingInsurance: {
    found: boolean;
    record: Record<string, unknown> | null;
    company_account: string | null; // Account
  };
  /**
   * His own row in أرقام وارد التأمين, every column as the sheet holds it, from
   * his account only (Hassan, 2026-12-16). The card prints these 19 columns as
   * they are; a column the row does not carry prints «--».
   */
  warad_row?: Record<string, unknown> | null;
  /**
   * His row in أرقام وارد التأمين as the exact copy of the tab spells it — the
   * sheet's own text, cell by cell. Dates here are «12/3/2026», not the calendar
   * day the importer stored. Empty when the exact copy has no row for him.
   */
  warad_cells?: Record<string, string>;
  /** what the account rule kept and left out, for review — never rendered as a value */
  account_scope?: {
    resignation: { kept: number; otherAccount: number; unknownAccount: number };
    warad: { kept: number; otherAccount: number; unknownAccount: number };
  };
  /** the formal check on the digits themselves — a flag for review, never a corrected value */
  national_id_check: { ok: boolean; issue: string | null; reason: string | null };
  resignation: {
    found: boolean;
    records: Record<string, unknown>[];
    /** the sheet's own resignation date, only when its rows agree on one */
    resignation_date: string | null;
    message: string;
  };
  firstAppearances: {
    payroll: { year: number; month: number } | null;
    insurance: { year: number; month: number } | null;
    both: { year: number; month: number } | null;
    notes: string;
  };
  allMonthsHistory: {
    year: number;
    month: number;
    payrollImported: boolean;
    insuranceImported: boolean;
    inPayroll: boolean;
    inInsurance: boolean;
    payrollRecord?: Record<string, unknown> | null;
    insuranceRecord?: Record<string, unknown> | null;
    statusSummary: string;
    lit: boolean;
  }[];
  selectedMonthStatus?: {
    year: number;
    month: number;
    payrollImported: boolean;
    insuranceImported: boolean;
    inPayroll: boolean;
    inInsurance: boolean;
    inBoth: boolean;
    status: string;
    details: string;
    payrollRecord?: Record<string, unknown> | null;
    insuranceRecord?: Record<string, unknown> | null;
  };
  activity?: { state: 'active' | 'not_active' | 'resigned' | 'unknown'; months: string[] };
  insurance?: _InsuranceResolution;
  resolved?: ResolvedEmployeeState;
  lastSalary?: { amount: number; month: number; year: number } | null;
  unifiedProfile?: UnifiedEmployeeProfile;
  /**
   * Source of each displayed value: the sheet/tab it came from, or a manual
   * edit made in the app (migration 20261215000011). Empty when the layer is
   * not applied — the card then prints no source line instead of a guess.
   */
  field_sources?: Record<string, FieldSourceView>;
  /** the id to display, its source, and the failing originals kept for review */
  national_id_resolution?: NationalIdResolution | null;
  masterStatus?: {
    value: string | null;
    insuranceValue: string | null;
    source: string;
  };
  s1_calculation?: S1CalculationInfo;
  s6_calculation?: S6CalculationInfo;
  /**
   * Months whose attendance in the file is longer than the month itself.
   * Read-only fact for the card: the row is marked, the sheet is never touched.
   */
  attendance_overages?: { year: number; month: number; registered: number; daysInMonth: number; text: string }[];
}


export function plainMonthState(hasPayFile: boolean, hasInsFile: boolean, inPay: boolean, inIns: boolean): string {
  // The month's own words come from one formatter (lib/monthLighting.ts); this
  // function only adds the two cases that are about the files, not the person.
  const phrase = monthStatusPhrase(monthSource(inPay, inIns));
  if (phrase !== 'غير مسجل') return phrase;
  if (!hasPayFile && !hasInsFile) return 'ملفات الشهر غير مستوردة';
  return 'غير موجود';
}

export function lastSalaryOf(rows: Record<string, unknown>[]): { amount: number; month: number; year: number } | null {
  const toNum = (v: unknown): number | null => {
    const t = String(v ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[٫]/g, '.').replace(/[,\s]/g, '');
    if (!/^\d+(\.\d+)?$/.test(t)) return null;
    const n = Number(t);
    return n > 0 ? n : null;
  };
  let best: { amount: number; month: number; year: number } | null = null;
  for (const r of rows) {
    const raw = (r.raw_data || {}) as Record<string, unknown>;
    const key = Object.keys(raw).find((k) => /صافى\s*التحويل|صافي\s*التحويل/.test(k));
    const n = key ? toNum(raw[key]) : null;
    if (n === null) continue;
    const y = Number(r.period_year), m = Number(r.period_month);
    if (!best || y > best.year || (y === best.year && m > best.month)) best = { amount: n, month: m, year: y };
  }
  return best;
}


export type { InsuranceResolution, InsuranceState } from './employeeReconciliation';
import type { InsuranceResolution as _InsuranceResolution } from './employeeReconciliation';

async function activityOf(person: ActivityInput): Promise<{ state: 'active' | 'not_active' | 'resigned' | 'unknown'; months: string[]; reason?: string; resignation_date?: string | null }> {
  try {
    // One person's months, not every account's payroll table. The table-wide sweep
    // cost the first request after a restart tens of seconds (measured 2026-12-08).
    const ctx = await loadActivityContextForPeople([person]);
    const r = computeActivity(person, ctx);
    // computeActivity already knows the four states. Flattening «مسجل باستقالة»
    // into «غير محدد» made a resigned card disagree with its own reason line
    // (2026-12-08): the state is passed through and only «no_data» becomes unknown.
    return { state: r.state === 'no_data' ? 'unknown' : r.state, months: r.months, reason: r.reason, resignation_date: r.resignation_date ?? null };
  } catch {
    return { state: 'unknown', months: [], reason: '' };
  }
}

let accountCatalog: { id: number; account_code: string; aliases: string[] | null }[] | null = null;
let accountCatalogAt = 0;

/** The account catalog: read once per window, not once per card. */
async function loadAccountCatalog(): Promise<{ id: number; account_code: string; aliases: string[] | null }[]> {
  if (accountCatalog && Date.now() - accountCatalogAt < ACCOUNT_TTL_MS) return accountCatalog;
  const { data } = await supabaseService
    .from('company_accounts')
    .select('id, account_code, aliases')
    .eq('is_active', true);
  accountCatalog = (data || []) as { id: number; account_code: string; aliases: string[] | null }[];
  accountCatalogAt = Date.now();
  return accountCatalog;
}

/** Does this person have any monthly row at all? One read, two counts. */
async function hasDataOfNid(nid: string): Promise<boolean> {
  const [pay, ins] = await Promise.all([
    supabaseService.from('monthly_payroll_records').select('id', { head: true, count: 'exact' }).eq('national_id', nid),
    supabaseService.from('monthly_insurance_records').select('id', { head: true, count: 'exact' }).eq('national_id', nid),
  ]);
  return (pay.count ?? 0) + (ins.count ?? 0) > 0;
}


/**
 * Every id the same performance code carries, from the sources that hold both,
 * resolved into one answer (Hassan, 2026-12-15). Read-only: nothing is written.
 */
async function resolveNidAcrossSources(
  code: string | null,
  ownNid: string | null
): Promise<NationalIdResolution | null> {
  const key = String(code || '').trim();
  if (!key) return null;
  const candidates: NationalIdCandidate[] = [];
  const { data: sheets } = await supabaseService
    .from('sheet_data').select('row_national_id, dynamic_sheets(sheet_name)').eq('row_code', key).limit(200);
  for (const r of (sheets || []) as Array<{ row_national_id: string | null; dynamic_sheets?: { sheet_name?: string } | { sheet_name?: string }[] | null }>) {
    const rel = Array.isArray(r.dynamic_sheets) ? r.dynamic_sheets[0] : r.dynamic_sheets;
    candidates.push({ nationalId: r.row_national_id, source: rel?.sheet_name || 'ورقة' });
  }
  const { data: pay } = await supabaseService
    .from('monthly_payroll_records').select('national_id').eq('employee_code', key).limit(200);
  for (const r of (pay || []) as Array<{ national_id: string | null }>) {
    candidates.push({ nationalId: r.national_id, source: 'بيان المرتبات' });
  }
  const { data: inc } = await supabaseService
    .from('incoming_insurance_records').select('national_id').eq('employee_code', key).limit(200);
  for (const r of (inc || []) as Array<{ national_id: string | null }>) {
    candidates.push({ nationalId: r.national_id, source: 'وارد التأمين' });
  }
  return resolveNationalIdForRow(ownNid, candidates);
}

export async function getEmployeeFullDetails(params: {
  national_id?: string | null;
  employee_code?: string | null;
  employee_name?: string | null;
  company_account?: string | null;
  selected_year?: number;
  selected_month?: number;
}): Promise<EmployeeDetailsResult> {
  const __t0 = Date.now();
  const lap = (l: string) => { if (process.env.DETAILS_TIMING) console.log(`[details] ${l} ${Date.now() - __t0}ms`); };
  const { national_id, employee_code, employee_name, company_account: requestedAccount, selected_year, selected_month } = params;
  const conflicts: string[] = [];

  const cleanNid = national_id ? national_id.replace(/\D/g, '') : '';
  const hasValidNid = cleanNid.length === 14;

  // Account catalog FIRST: a requested-account filter must match by account
  // IDENTITY (code/aliases), never by raw text equality — the UI passes the
  // canonical code (MG) while sources store text (m.g / مودرن جاس).
  const allAccounts = await loadAccountCatalog();
  const resolveAccountText = (txt: unknown): number | null => {
    const t = String(txt || '').trim().toLowerCase();
    if (!t) return null;
    const m = (allAccounts || []).find(
      (a) => a.account_code.toLowerCase() === t ||
        (Array.isArray(a.aliases) && a.aliases.some((al: string) => al.trim().toLowerCase() === t))
    );
    return m ? (m.id as number) : null;
  };
  const aliasTextsOf = (id: number): string[] => {
    const a = (allAccounts || []).find((x) => x.id === id);
    if (!a) return [];
    return [a.account_code, ...(Array.isArray(a.aliases) ? a.aliases : [])].map((t) => String(t).trim()).filter(Boolean);
  };
  const requestedAccountId = (requestedAccount && requestedAccount !== '—') ? resolveAccountText(requestedAccount) : null;

  // A code alone is not an identity: it repeats between the two companies. Without
  // a national id and without a chosen account, a code matches nothing — the screen
  // asks for the account instead of showing another company's person.
  const codeOnlyWithoutAccount = !hasValidNid && Boolean(employee_code) && requestedAccountId === null;
  if (codeOnlyWithoutAccount) {
    conflicts.push('لا يكفي الكود لتحديد الموظف. حدّد الحساب أو استخدم الرقم القومي.');
  }

  // ── Wave 1: the four reads that only need the search terms, together ───────
  // The master row, the warad rows, the resignation rows and the account probe of
  // the monthly sheets do not depend on each other. Awaiting them one after the
  // other cost four round trips before a single fact was known, and each round
  // trip to the database is 250-350 ms from here (measured 2026-12-09). They now
  // leave together and are collected once.
  const buildMasterQuery = () => {
    let q = supabaseService.from('employees_master').select('*').eq('national_id', cleanNid);
    if (requestedAccountId !== null) {
      const aliasOr = [`account_id.eq.${requestedAccountId}`, ...aliasTextsOf(requestedAccountId).map((t) => `company_account.ilike.${t}`)].join(',');
      q = q.or(aliasOr);
    } else if (requestedAccount && requestedAccount !== '—') {
      q = q.ilike('company_account', requestedAccount);
    }
    return q.limit(1).maybeSingle();
  };

  // The incoming rows: the current-row view when the database has it, the base
  // table otherwise (Hassan, 2026-12-16 — the card has to work on the production
  // database as it is, with no migration). One function reads both, and the
  // account rule below applies to whatever it returns.
  const buildIncomingQuery = (): PromiseLike<{ data: Record<string, unknown>[] | null }> => {
    if (hasValidNid) {
      // STRICT ISOLATION: with a 14-digit national ID, ONLY that exact id matches.
      // Never combined with employee_code using OR: codes overlap between companies.
      return readIncomingRows(supabaseService as unknown as { from: (t: string) => unknown }, { nid: cleanNid, limit: 10 })
        .then((r) => ({ data: r.rows }));
    }
    return buildIncomingQueryByCode();
  };

  const buildIncomingQueryByCode = () => {
    let q = incomingCurrent().select('*');
    if (hasValidNid) {
      q = q.eq('national_id', cleanNid).order('created_at', { ascending: false });
    } else {
      const ors: string[] = [];
      if (national_id) ors.push(`national_id.eq.${national_id}`);
      if (employee_code) {
        if (requestedAccountId !== null) {
          const aliasOr = aliasTextsOf(requestedAccountId).map((t) => `company_account.ilike.${t}`).join(',');
          q = q.eq('employee_code', employee_code).or(aliasOr);
        } else if (requestedAccount && requestedAccount !== '—') {
          q = q.eq('employee_code', employee_code).ilike('company_account', requestedAccount);
        }
        // No account and no national id: the code is not used at all (it would
        // reach the same code in the other company).
      }
      // Nothing left to filter by: answer "nothing" instead of reading an
      // unfiltered slice of the table and calling it this person's record.
      if (ors.length === 0) return Promise.resolve({ data: [] as Record<string, unknown>[] });
      q = q.or(ors.join(',')).order('created_at', { ascending: false });
    }
    return q.limit(10);
  };

  const buildResignationQuery = () => {
    let q = supabaseService.from('resignation_records').select('*');
    if (hasValidNid) {
      q = q.eq('national_id', cleanNid);
    } else {
      const ors: string[] = [];
      if (national_id) ors.push(`national_id.eq.${national_id}`);
      if (employee_code) {
        if (requestedAccountId !== null) {
          const aliasOr = aliasTextsOf(requestedAccountId).map((t) => `company_account.ilike.${t}`).join(',');
          q = q.eq('employee_code', employee_code).or(aliasOr);
        } else if (requestedAccount && requestedAccount !== '—') {
          q = q.eq('employee_code', employee_code).ilike('company_account', requestedAccount);
        }
        // Same rule as the warad query: a code needs its account.
      }
      if (ors.length === 0) return Promise.resolve({ data: [] as Record<string, unknown>[] });
      q = q.or(ors.join(','));
    }
    return q.limit(10);
  };

  const buildProbeQuery = (table: 'monthly_payroll_records' | 'monthly_insurance_records') => {
    let q = supabaseService.from(table).select('account_id, period_year, period_month');
    if (hasValidNid) q = q.eq('national_id', cleanNid);
    else if (employee_code && requestedAccountId !== null) q = q.eq('employee_code', employee_code).eq('account_id', requestedAccountId);
    return q.limit(5000);
  };

  const probeWanted = hasValidNid || (Boolean(employee_code) && requestedAccountId !== null);
  // A national id scopes the monthly rows on its own (every account he was paid
  // in), so those reads do not have to wait for the account probe. Started here
  // they land in the same round trip as wave 1; the code-only path still needs
  // the resolved account and stays sequential.
  const earlyMonthlyP = hasValidNid ? (async () => {
    const [payData, miData, qPay, qIns] = await Promise.all([
      supabaseService.from('monthly_payroll_records').select('*').eq('national_id', cleanNid).not('account_id', 'is', null)
        .order('period_year', { ascending: true }).order('period_month', { ascending: true }),
      supabaseService.from('monthly_insurance_records').select('*').eq('national_id', cleanNid).not('account_id', 'is', null)
        .order('period_year', { ascending: true }).order('period_month', { ascending: true }),
      supabaseService.from('monthly_payroll_records').select('*', { count: 'exact', head: true }).eq('national_id', cleanNid).is('account_id', null),
      supabaseService.from('monthly_insurance_records').select('*', { count: 'exact', head: true }).eq('national_id', cleanNid).is('account_id', null),
    ]);
    return { payData, miData, quarantinedPay: qPay.count ?? 0, quarantinedIns: qIns.count ?? 0 };
  })() : null;

  const [masterRes, incomingRes, resignationRes, payProbeRes, insProbeRes] = await Promise.all([
    hasValidNid ? buildMasterQuery() : Promise.resolve({ data: null as Record<string, unknown> | null }),
    buildIncomingQuery(),
    buildResignationQuery(),
    probeWanted ? buildProbeQuery('monthly_payroll_records') : Promise.resolve({ data: [] as unknown[] }),
    probeWanted ? buildProbeQuery('monthly_insurance_records') : Promise.resolve({ data: [] as unknown[] }),
  ]);

  lap('wave1 master+warad+res+probe');
  let masterEmp: Record<string, unknown> | null = null;
  const { data: mData } = masterRes as { data: Record<string, unknown> | null };
  if (mData) masterEmp = mData;

  // 1. The warad rows, chosen by the same rule as before: the person's own row
  // with an insurance number and a status first, then any with a number, then any
  // with a status, then the first row. Nothing is invented when none qualifies.
  let incomingRecord: Record<string, unknown> | null = null;
  const { data } = incomingRes as { data: Record<string, unknown>[] | null };
  /**
   * The person's own row in أرقام وارد التأمين: the one with an insurance number
   * and a stated insured state first, then a number, then any stated insured
   * state, then the first row. insurance_state is the derived column, so a raw
   * word like «مناقضه» never counts as an insured state (migration 20261215000010).
   * The ladder is one function because the row is chosen again after the account
   * is known — the same rule, applied to the rows that belong to him.
   */
  const pickWaradRow = (rows: Record<string, unknown>[]): Record<string, unknown> | null =>
    rows.find(r => r.insurance_number && String(r.insurance_number).trim() !== '0' && r.insurance_state) ||
    rows.find(r => r.insurance_number && String(r.insurance_number).trim() !== '0') ||
    rows.find(r => r.insurance_state) ||
    rows[0] ||
    null;

  if (data && data.length > 0) {
    let candidatePool = data;
    if (requestedAccount && requestedAccount !== '—') {
      const matchPool = requestedAccountId !== null
        ? data.filter(r => r.company_account && resolveAccountText(r.company_account) === requestedAccountId)
        : data.filter(r => r.company_account && String(r.company_account).trim().toLowerCase() === requestedAccount.trim().toLowerCase());
      if (matchPool.length > 0) candidatePool = matchPool;
    }
    incomingRecord = pickWaradRow(candidatePool);

    // Check for code conflict within THIS person's own records only
    data.forEach((r) => {
      if (hasValidNid && r.national_id === cleanNid && employee_code && r.employee_code && r.employee_code !== employee_code) {
        conflicts.push(`تعارض في أرقام وارد التأمين: الكود المسجل (${employee_code}) يختلف عن الوارد (${r.employee_code})`);
      }
    });
  }

  // 2. Resignation (RES.) rows.
  let resignationRecords: Record<string, unknown>[] = [];
  const { data: resData } = resignationRes as { data: Record<string, unknown>[] | null };
  if (resData) resignationRecords = resData;

  // Account resolution rule (consistent everywhere): scope by account ONLY
  // when master and the warad file's own company text AGREE. A known
  // contradiction (case 1: master says one company, warad says another) is
  // surfaced as a conflict and facts stay UNscoped — never silently filtered
  // by an untrusted source. A single available source scopes with a visible
  // pending-confirmation note. No source at all stays unscoped + noted.
  // Account decision (owner rule, 2026-12-07), the SAME rule as the search
  // card, so the summary and this panel can never disagree: the monthly rows
  // decide, because those are the actual transactions (the most recent month
  // wins when they sit in more than one account); with no monthly rows at all
  // the 13-tab workbook decides; the warad sheet only ever produces a warning.
  // A disagreement stays visible and never blocks the monthly facts.
  const masterAccountId = (masterEmp?.account_id as number | null) ?? null;
  const waradAccountId = resolveAccountText(incomingRecord?.company_account);
  const codeOf = (id: number) => (allAccounts || []).find((a) => a.id === id)?.account_code ?? String(id);

  let monthlyAccountId: number | null = null;
  const monthlySpans = new Map<number, number>();
  let unattributedMonthly = 0;
  if (probeWanted) {
    const probes: { account_id: number | null; period_year: number | null; period_month: number | null }[] = [];
    for (const r of [(payProbeRes as { data: unknown[] }).data, (insProbeRes as { data: unknown[] }).data]) {
      if (r) probes.push(...(r as { account_id: number | null; period_year: number | null; period_month: number | null }[]));
    }
    const attributed = probes.filter((r) => r.account_id !== null && r.account_id !== undefined);
    attributed.sort((a, b) => ((b.period_year ?? 0) - (a.period_year ?? 0)) || ((b.period_month ?? 0) - (a.period_month ?? 0)));
    if (attributed.length) monthlyAccountId = attributed[0].account_id as number;
    for (const row of probes) {
      const aid = row.account_id;
      if (aid === null || aid === undefined) unattributedMonthly++;
      else monthlySpans.set(aid, (monthlySpans.get(aid) ?? 0) + 1);
    }
  }

  let resolvedAccountId: number | null = null;
  if (monthlyAccountId !== null) resolvedAccountId = monthlyAccountId;
  else if (masterAccountId !== null) resolvedAccountId = masterAccountId;
  else if (waradAccountId !== null) resolvedAccountId = waradAccountId;
  else if (requestedAccountId !== null) resolvedAccountId = requestedAccountId;

  if (resolvedAccountId !== null) {
    const others: string[] = [];
    if (masterAccountId !== null && masterAccountId !== resolvedAccountId) others.push(`الدليل "${codeOf(masterAccountId)}"`);
    // The warad row's company cell is provenance, not a contradiction: its tab can be
    // named after another company inside the right company's file (Hassan, 2026-12-08).
    // It is shown as a source line, never as a conflict over the employee's account.
    if (others.length) {
      conflicts.push(`تعارض حساب: السجلات الشهرية تنسب الموظف إلى "${codeOf(resolvedAccountId)}" بينما ${others.join(' و ')} — الحساب محسوم من الشهور والتعارض ظاهر للمراجعة`);
    } else if (masterAccountId === null && waradAccountId === null) {
      conflicts.push('نسبة الحساب مستمدة من السجلات الشهرية نفسها — تحتاج تأكيداً');
    } else if (masterAccountId === null || waradAccountId === null) {
      conflicts.push('نسبة الحساب معتمدة على مصدر واحد فقط — تحتاج تأكيداً من المصدر الآخر');
    }
    if (unattributedMonthly > 0) {
      conflicts.push(`${unattributedMonthly} سجل شهري بلا حساب مؤكد — أُقصي من العرض ويحتاج مراجعة`);
    }
    if (monthlySpans.size > 1) {
      const parts = [...monthlySpans.entries()].map(([id, n]) => `"${codeOf(id)}" (${n})`);
      conflicts.push(`السجلات الشهرية موزعة على أكثر من حساب: ${parts.join('، ')} — الأحدث هو المعتمد`);
    }
  }

  // Nothing decides only when the person has no monthly rows, no workbook
  // account, no warad account and no account was requested. That is the only
  // case where the monthly facts stay withheld.
  const accountContradiction = false;
  const withholdMonthly = resolvedAccountId === null;

  // ── One rule for the whole file: his rows live inside his account ─────────
  // Hassan, 2026-12-16: every sheet read for this person is confined to the
  // account his file belongs to. The evidence is the upload the row was read by
  // (import_logs.account_id); the sheet's own company cell is the fallback. A row
  // from another account is dropped and counted — never printed on his file, and
  // never turned into «استقالة» on a Gas employee because a Modern row shares his
  // national id. A resignation row also has to record a resignation: a date, a
  // last working day or a type. An empty row says nothing about him.
  const waradRowsAll = (data || []) as Record<string, unknown>[];
  const importIds = new Set<string>();
  for (const r of [...waradRowsAll, ...resignationRecords]) {
    const id = (r as { import_id?: string | number | null }).import_id;
    if (id !== null && id !== undefined && String(id).trim()) importIds.add(String(id));
  }
  const accountByImport = new Map<string, number>();
  if (importIds.size > 0 && resolvedAccountId !== null) {
    const ids = [...importIds];
    for (let i = 0; i < ids.length; i += 200) {
      const { data: logRows } = await supabaseService
        .from('import_logs')
        .select('id, account_id')
        .in('id', ids.slice(i, i + 200));
      for (const log of (logRows || []) as { id: string | number; account_id: number | null }[]) {
        if (log.account_id !== null && log.account_id !== undefined) accountByImport.set(String(log.id), Number(log.account_id));
      }
    }
  }
  const accountOfRow = (r: { import_id?: string | number | null; company_account?: string | null }) =>
    rowAccountId(r, (id) => accountByImport.get(String(id ?? '')) ?? null, resolveAccountText);

  // A warad row whose account nothing proves (no upload record, blank company
  // cell) is kept and counted: it is his row by national id, and hiding his only
  // insurance row would be a different mistake from showing another account's.
  // A row PROVEN to be another account's is always dropped.
  const waradScope = rowsOfAccount(waradRowsAll, resolvedAccountId, accountOfRow, { keepUnknown: true });
  if (waradScope.kept.length > 0) incomingRecord = pickWaradRow(waradScope.kept);
  else if (resolvedAccountId !== null) incomingRecord = null;

  const resScope = resignationRowsOf(resignationRecords, resolvedAccountId, accountOfRow);
  resignationRecords = resScope.recorded;
  // The newest resignation sheet of his account decides: a row the newer file no
  // longer has was cancelled by it, not kept (Hassan, 2026-12-16). Nothing is
  // deleted — the older upload simply stops being the current word on him.
  if (resignationRecords.length && resolvedAccountId !== null) {
    const latestRes = await latestResignationImportByAccount(supabaseService, [resolvedAccountId]);
    resignationRecords = resignationsFromLatestImport(
      resignationRecords,
      (id) => accountOfRow({ import_id: id as string | number | null }),
      latestRes
    );
  }

  // ── Two reads that depend only on wave 1, started now ──
  // The activity verdict is decided from one person's own monthly rows plus his
  // account's last two months; nothing read below can change it. The sheet rows
  // are keyed by his master id and his national id, both known. Starting both
  // here lets them run alongside the payroll/insurance wave instead of queueing
  // behind it, which is where ~600 ms of the request used to go.
  type SheetRowRec = {
    sheet_id: string;
    row_national_id?: string | null;
    row_data: Record<string, unknown>;
    dynamic_sheets?: { sheet_name: string; display_name: string; account_id?: number | null } | null;
  };
  const activityInput = {
    company_account: resolvedAccountId !== null ? codeOf(resolvedAccountId) : ((masterEmp?.company_account as string) || (incomingRecord?.company_account as string) || (requestedAccount && requestedAccount !== '—' ? requestedAccount : null)),
    employee_code: (masterEmp?.employee_code as string) || (incomingRecord?.employee_code as string) || null,
    national_id: (masterEmp?.national_id as string) || (incomingRecord?.national_id as string) || null,
    employee_name: (masterEmp?.employee_name as string) || (incomingRecord?.employee_name as string) || null,
  };
  const activityP = loadActivityContextForPeople([activityInput]);

  const sheetNidEarly = hasValidNid ? cleanNid : (national_id || (incomingRecord?.national_id as string) || '');
  const sheetRecordsP: Promise<SheetRowRec[]> = (async () => {
    const conds: string[] = [];
    if (masterEmp?.id) conds.push(`employee_id.eq.${masterEmp.id}`);
    if (hasValidNid) conds.push(`row_national_id.eq.${cleanNid}`);
    else if (sheetNidEarly) conds.push(`row_national_id.eq.${sheetNidEarly}`);
    if (conds.length === 0) return [];
    const { data: sRows } = await supabaseService
      .from('sheet_data')
      .select('sheet_id, row_national_id, row_data, dynamic_sheets(sheet_name, display_name, account_id)')
      .or(conds.join(','))
      .eq('is_latest', true)
      .order('created_at', { ascending: false });
    return (sRows || []) as unknown as SheetRowRec[];
  })();

  // Everything below is decided by a national id (or the master row) that wave 1
  // already returned. None of it can change with the monthly wave, so it is
  // asked for now and awaited where it is used, instead of one round trip after
  // another at the end of the request.
  const activityNid = hasValidNid ? cleanNid : null;
  const waradRowsP = loadWaradRows(activityNid, resolvedAccountId);
  const printDateP = getOfficialPrintDate();
  const exactRowsP = masterEmp?.person_uid
    ? getExactRowsForPerson(String(masterEmp.person_uid))
    : Promise.resolve([] as ExactPersonRow[]);
  // A Supabase builder is lazy: it only sends its request when awaited. Each read
  // below is wrapped in an async call so it leaves now, not when its turn comes.
  const payrollCodeRowsP = hasValidNid
    ? (async () => supabaseService
        .from('monthly_payroll_records')
        .select('employee_code')
        .eq('national_id', cleanNid)
        .not('employee_code', 'is', null)
        .limit(5))()
    : Promise.resolve({ data: [] as { employee_code: string | null }[] });
  const dupNameHead = String(masterEmp?.employee_name || '').trim().split(/\s+/).slice(0, 3).join(' ');
  const dupLookupWanted = Boolean(hasValidNid && masterEmp && dupNameHead.length >= 4);
  const dupNameRowsP = dupLookupWanted
    ? (async () => supabaseService
        .from('employees_master')
        .select('national_id, employee_code, employee_name, company_account')
        .ilike('employee_name', `%${dupNameHead}%`)
        .limit(60))()
    : Promise.resolve({ data: [] as { national_id: string | null; employee_code: string | null; employee_name: string | null; company_account: string | null }[] });
  const dupSelfHasDataP = dupLookupWanted ? hasDataOfNid(cleanNid) : Promise.resolve(false);
  const resolvedActivityP = activityOf({
    company_account: (resolvedAccountId === null ? null : ((allAccounts || []).find((a) => a.id === resolvedAccountId)?.account_code ?? null)) ?? (requestedAccount || null),
    employee_code: employee_code || null,
    national_id: hasValidNid ? cleanNid : (national_id || null),
    employee_name: employee_name || null,
  });

  // 3+4. Payroll and monthly insurance for this employee, plus the quarantine
  // counts of his rows with no account, in one wave. The scoping rules are the
  // same as before — only the waiting is shared.
  let payrollRecords: Record<string, unknown>[] = [];
  let monthlyInsRecords: Record<string, unknown>[] = [];
  const monthlyWanted = (hasValidNid || (Boolean(employee_code) && requestedAccountId !== null)) && !withholdMonthly && !accountContradiction;
  if (monthlyWanted && earlyMonthlyP) {
    // Already in flight since wave 1.
    const { payData, miData, quarantinedPay, quarantinedIns } = await earlyMonthlyP;
    if (payData?.data) payrollRecords = payData.data;
    if (miData?.data) monthlyInsRecords = miData.data;
    if (quarantinedPay > 0 && resolvedAccountId !== null) {
      conflicts.push(`${quarantinedPay} سجل مرتبات شهري للموظف بلا حساب مؤكد — أُقصيت من العرض وتحتاج مراجعة`);
    }
    if (quarantinedIns > 0 && resolvedAccountId !== null) {
      conflicts.push(`${quarantinedIns} سجل تأمينات شهري للموظف بلا حساب مؤكد — أُقصيت من العرض وتحتاج مراجعة`);
    }
    lap('wave2 payroll+insurance');
  } else if (monthlyWanted) {
    let payrollQuery = supabaseService.from('monthly_payroll_records').select('*');
    if (hasValidNid) {
      // A national id identifies the person in every company, so his months are
      // read from every account he was paid in, not only the account his master
      // row sits in. A month lights whichever account it came from (Hassan,
      // 2026-12-07). Rows with no account attribution stay out and are counted
      // below as a quarantine surface.
      payrollQuery = payrollQuery.eq('national_id', cleanNid).not('account_id', 'is', null);
    } else {
      // An employee code only means something inside one account, so this path
      // stays scoped to the resolved account.
      const payrollOrConditions: string[] = [];
      if (national_id) payrollOrConditions.push(`national_id.eq.${national_id}`);
      if (employee_code) payrollOrConditions.push(`employee_code.eq.${employee_code}`);
      if (payrollOrConditions.length > 0) payrollQuery = payrollQuery.or(payrollOrConditions.join(','));
      if (resolvedAccountId !== null) payrollQuery = payrollQuery.eq('account_id', resolvedAccountId);
    }

    let miQuery = supabaseService.from('monthly_insurance_records').select('*');
    if (hasValidNid) {
      // Same rule as payroll: insurance months come from every account, by the
      // person's national id.
      miQuery = miQuery.eq('national_id', cleanNid).not('account_id', 'is', null);
    } else {
      const miOrConditions: string[] = [];
      if (national_id) miOrConditions.push(`national_id.eq.${national_id}`);
      if (employee_code) miOrConditions.push(`employee_code.eq.${employee_code}`);
      if (miOrConditions.length > 0) miQuery = miQuery.or(miOrConditions.join(','));
      if (resolvedAccountId !== null) miQuery = miQuery.eq('account_id', resolvedAccountId);
    }

    const quarantineWanted = hasValidNid && resolvedAccountId !== null;
    const payQuarantineP = quarantineWanted
      ? supabaseService.from('monthly_payroll_records').select('*', { count: 'exact', head: true }).eq('national_id', cleanNid).is('account_id', null)
      : Promise.resolve({ count: 0 as number | null });
    const insQuarantineP = quarantineWanted
      ? supabaseService.from('monthly_insurance_records').select('*', { count: 'exact', head: true }).eq('national_id', cleanNid).is('account_id', null)
      : Promise.resolve({ count: 0 as number | null });

    const [{ data: payData }, { data: miData }, { count: quarantinedPay }, { count: quarantinedIns }] = await Promise.all([
      payrollQuery.order('period_year', { ascending: true }).order('period_month', { ascending: true }),
      miQuery.order('period_year', { ascending: true }).order('period_month', { ascending: true }),
      payQuarantineP,
      insQuarantineP,
    ]);
    if (payData) payrollRecords = payData;
    if (miData) monthlyInsRecords = miData;
    if (quarantinedPay && quarantinedPay > 0) {
      conflicts.push(`${quarantinedPay} سجل مرتبات شهري للموظف بلا حساب مؤكد — أُقصيت من العرض وتحتاج مراجعة`);
    }
    if (quarantinedIns && quarantinedIns > 0) {
      conflicts.push(`${quarantinedIns} سجل تأمينات شهري للموظف بلا حساب مؤكد — أُقصيت من العرض وتحتاج مراجعة`);
    }
    lap('wave2 payroll+insurance');
  } else if (employee_name) {
    conflicts.push('البحث بالاسم فقط لا يكفي لجلب السجلات الشهرية — يلزم الرقم القومي أو الكود');
  }

  // 5. Get available imported periods — for THIS account only
  // Month chips: every month the person has a row for, plus every month of the
  // accounts he appears in, so a month Modern Gas paid him for still shows on
  // his card when his master row sits in Egypt Gas. The imported months matter
  // too: they are what lets the chip say «غير مسجل في هذا الشهر».
  const monthAccountIds = new Set<number>();
  if (resolvedAccountId !== null) monthAccountIds.add(resolvedAccountId);
  for (const row of [...payrollRecords, ...monthlyInsRecords]) {
    const rowAccount = (row as { account_id?: number | null }).account_id;
    if (typeof rowAccount === 'number') monthAccountIds.add(rowAccount);
  }
  lap('before periods');
  const availablePeriods = await getAvailableImportedPeriods(
    monthAccountIds.size > 1 ? [...monthAccountIds] : resolvedAccountId
  );

  // Calculate First Appearances strictly from imported and verified data
  let firstPayroll: { year: number; month: number } | null = null;
  let firstInsurance: { year: number; month: number } | null = null;
  let firstBoth: { year: number; month: number } | null = null;

  if (payrollRecords.length > 0) {
    firstPayroll = {
      year: payrollRecords[0].period_year as number,
      month: payrollRecords[0].period_month as number,
    };
  }

  if (monthlyInsRecords.length > 0) {
    firstInsurance = {
      year: monthlyInsRecords[0].period_year as number,
      month: monthlyInsRecords[0].period_month as number,
    };
  }

  // ── س1 / س6 on the same lit months the search card shows ──
  // One rule for every screen: a month is his when that month's row carries his
  // national id AND his employee code (lib/monthLighting.ts).
  // The code can be missing from the master and from وارد التأمين while the
  // monthly rows themselves carry it (an employee the master never got). His own
  // rows are then the evidence, so the file lights the same months the search
  // card already lit instead of going dark.
  const rowCode = [...(monthlyInsRecords as MonthRow[]), ...(payrollRecords as MonthRow[])]
    .map((r) => String(r.employee_code || '').trim())
    .find((c) => c.length > 0) || '';
  const profileLitMonths = buildLitMonths(
    payrollRecords as MonthRow[],
    monthlyInsRecords as MonthRow[],
    {
      accountId: null,
      nationalId: normNid(cleanNid || (masterEmp?.national_id as string) || (incomingRecord?.national_id as string) || ''),
      employeeCode: String(employee_code || (masterEmp?.employee_code as string) || (incomingRecord?.employee_code as string) || rowCode).trim(),
    }
  );
  const profileBothMonths = profileLitMonths.filter((m) => m.source === 'both');

  // The first month lit by BOTH sheets under the one rule (identity confirmed
  // by national id and employee code together), not the first month that merely
  // has a row in each sheet.
  if (profileBothMonths.length) {
    firstBoth = { year: profileBothMonths[0].year, month: profileBothMonths[0].month };
  }


  // Build complete history across all imported periods
  const profileLitKeys = new Set(profileLitMonths.map((m) => m.key));
  const allMonthsHistory = availablePeriods.map((period) => {
    const payRec = payrollRecords.find(
      (p) => p.period_year === period.year && p.period_month === period.month
    );
    const insRec = monthlyInsRecords.find(
      (m) => m.period_year === period.year && m.period_month === period.month
    );

    // Lit by the one rule: the row has to carry both his national id and his
    // employee code. A row with only one of them is his data but not proof.
    const lit = profileLitKeys.has(monthKey(period.year, period.month));
    // The two flags come from the same rule as the month chip, never from a bare
    // row match: an employee code is shared by several national ids in the same
    // account, so a loose find lit another man's month (Hassan, 2026-12-08).
    const litMonth = profileLitMonths.find((m) => m.key === monthKey(period.year, period.month));
    const inPayroll = litMonth ? litMonth.source === 'payroll' || litMonth.source === 'both' : false;
    const inInsurance = litMonth ? litMonth.source === 'insurance' || litMonth.source === 'both' : false;

    const statusSummary = plainMonthState(period.hasPayroll, period.hasInsurance, inPayroll, inInsurance);


  return {
      year: period.year,
      month: period.month,
      payrollImported: period.hasPayroll,
      insuranceImported: period.hasInsurance,
      inPayroll,
      inInsurance,
      payrollRecord: payRec || null,
      insuranceRecord: insRec || null,
      statusSummary,
      lit,
    };
  });

  // Check selected month if provided
  let selectedMonthStatus = undefined;
  if (selected_year && selected_month) {
    const targetPeriod = availablePeriods.find(
      (p) => p.year === selected_year && p.month === selected_month
    );
    const hasPayFile = targetPeriod ? targetPeriod.hasPayroll : false;
    const hasInsFile = targetPeriod ? targetPeriod.hasInsurance : false;

    const payRec = payrollRecords.find(
      (p) => p.period_year === selected_year && p.period_month === selected_month
    );
    const insRec = monthlyInsRecords.find(
      (m) => m.period_year === selected_year && m.period_month === selected_month
    );

    const status = plainMonthState(hasPayFile, hasInsFile, Boolean(payRec), Boolean(insRec));
    const details = '';

    selectedMonthStatus = {
      year: selected_year,
      month: selected_month,
      payrollImported: hasPayFile,
      insuranceImported: hasInsFile,
      inPayroll: Boolean(payRec),
      inInsurance: Boolean(insRec),
      inBoth: Boolean(payRec && insRec),
      status,
      details,
      payrollRecord: payRec || null,
      insuranceRecord: insRec || null,
    };
  }

  // 6. Build Unified Employee Profile (ملف الموحد الشامل من جميع أوراق العمل)
  const targetNid = hasValidNid ? cleanNid : (national_id || (incomingRecord?.national_id as string) || '');
  const targetCode = employee_code || (incomingRecord?.employee_code as string) || '';
  const targetName = employee_name || (incomingRecord?.employee_name as string) || '';

  // masterEmp was already resolved above for valid NIDs; try looser matching
  // only when it is still unknown.
  if (!masterEmp) {
    const masterOrConds: string[] = [];
    if (targetNid) masterOrConds.push(`national_id.eq.${targetNid}`);
    // never by employee code: codes repeat across accounts (national ID only)

    if (masterOrConds.length > 0) {
      const { data: mData } = await supabaseService
        .from('employees_master')
        .select('*')
        .or(masterOrConds.join(','))
        .limit(1)
        .maybeSingle();
      if (mData) masterEmp = mData;
    }
  }

  // The sheet rows were asked for right after wave 1, keyed by the same
  // employee id and national id this block used to build its filter from.
  const __sheetT0 = Date.now();
  const allSheetRecords: SheetRowRec[] = await sheetRecordsP;

  // Rows whose national ID column is missing or shifted are found by the employee code, but only
  // inside the employee's OWN account (codes repeat across EG/MG/GASCO/DMC) and only when the row
  // carries no other valid national ID. No account known = no code match (never a guess).
  const codeAccountId = (masterEmp?.account_id as number | null | undefined) ?? resolvedAccountId;
  // Code matching is disabled: rows are linked by national ID only (spec: never by code or name).
  const codeMatchEnabled = Boolean(process.env.ALLOW_CODE_MATCH_LEGACY === 'never-set');
  if (codeMatchEnabled && targetCode && codeAccountId !== null && codeAccountId !== undefined) {
    const { data: codeRows } = await supabaseService
      .from('sheet_data')
      .select('id, sheet_id, row_data, row_national_id, dynamic_sheets!inner(sheet_name, display_name, account_id)')
      .eq('row_code', targetCode)
      .eq('is_latest', true)
      .eq('dynamic_sheets.account_id', codeAccountId);
    if (codeRows) {
      const have = new Set(allSheetRecords.map((r) => JSON.stringify(r.row_data)));
      for (const cr of codeRows as unknown as Array<{ row_data: Record<string, unknown>; row_national_id: string | null; sheet_id: string; dynamic_sheets: { sheet_name: string; display_name: string; account_id: number | null } }>) {
        const rn = String(cr.row_national_id || '').replace(/\D/g, '');
        const otherPerson = rn.length === 14 && hasValidNid && rn !== cleanNid;
        if (otherPerson || have.has(JSON.stringify(cr.row_data))) continue;
        allSheetRecords.push(cr as unknown as (typeof allSheetRecords)[number]);
      }
    }
  }

  if (process.env.DETAILS_TIMING) console.log(`[details] sheet_data ${Date.now() - __sheetT0}ms rows=${allSheetRecords.length}`);
  // ── The same account rule, on the saved sheets ────────────────────────────
  // His rows in the workbook are read from the workbook of his own account
  // (dynamic_sheets.account_id). A row of the other company's workbook never
  // feeds his card — Medical, Bank, Deductions, Requests, شغل تامينات and
  // Social.insurance all come from here (Hassan, 2026-12-16). A sheet whose
  // account nothing proves is a shared legacy sheet: it still holds his row by
  // national id, so it is kept and counted, never silently dropped.
  const sheetScope = rowsOfAccount(
    allSheetRecords,
    resolvedAccountId,
    (sr) => (sr.dynamic_sheets?.account_id ?? null),
    { keepUnknown: true }
  );
  const scopedSheetRecords = sheetScope.kept;
  if (sheetScope.otherAccount > 0) {
    conflicts.push(`${sheetScope.otherAccount} صف في ورقةات حساب آخر — لم تُعرض على هذا الملف`);
  }

  // Organize by sheet_name
  const sheetsByName: Record<string, Record<string, unknown>[]> = {};
  for (const sr of scopedSheetRecords) {
    // one sheet, per-account copies share a name ("... (من EGYPT GAS)"); rows get the profile's
    // field names added next to their original headers
    const sName = baseSheetName(sr.dynamic_sheets?.sheet_name || 'unknown');
    if (!sheetsByName[sName]) sheetsByName[sName] = [];
    sheetsByName[sName].push(canonicalizeRow(sr.row_data));
  }

  // 1. Database Sheet
  const dbRow = sheetsByName['Database']?.[0] || {};
  // Handle shifted columns if present
  const isShifted = dbRow.employee_name && /^\d{4,6}$/.test(String(dbRow.employee_name));
  const cleanDbCode = isShifted ? String(dbRow.employee_name) : (dbRow.employee_code ? String(dbRow.employee_code) : targetCode);
  const cleanDbName = isShifted ? String(dbRow.national_id) : (dbRow.employee_name ? String(dbRow.employee_name) : targetName);
  const cleanDbNid = isShifted ? String(dbRow.job_title) : (dbRow.national_id ? String(dbRow.national_id) : targetNid);
  const cleanDbJob = isShifted ? String(dbRow.region) : (dbRow.job_title ? String(dbRow.job_title) : (incomingRecord?.job_title as string) || '');
  const cleanDbRegion = isShifted ? String(dbRow.department) : (dbRow.region ? String(dbRow.region) : '');
  const cleanDbDept = isShifted ? String(dbRow.hire_date) : (dbRow.department ? String(dbRow.department) : '');
  const cleanDbHireDate = isShifted ? String(dbRow.address) : (dbRow.hire_date ? String(dbRow.hire_date) : '');
  const cleanDbAddress = isShifted ? String(dbRow.phone_number) : (dbRow.address ? String(dbRow.address) : '');
  // The phone comes from his sheet row and from the phone lines only — never from
  // the master record (Hassan, 2026-12-16).
  const cleanDbPhone = isShifted ? String(dbRow.status) : (dbRow.phone_number ? displayPhone(dbRow.phone_number) : '');
  // Nothing recorded stays empty: «Active» was an invented status (Hassan, 2026-12-16).

  // 2. Archives Sheet (اكتمال مسوغات التعيين)
  const archRow = sheetsByName['Archives']?.[0] || {};
  let archivesData: UnifiedEmployeeProfile['archives'] = null;
  if (Object.keys(archRow).length > 0) {
    const docFields = [
      'contract', 'id_card', 'qualification', 'military',
      'birth_certificate', 'work_permit', 'criminal_record', 'photos', 'skill_test', 'scan'
    ];
    let availableCount = 0;
    let missingCount = 0;
    const isDocPresent = (val: unknown) => {
      const s = String(val || '').trim().toLowerCase();
      return s.includes('يوجد') || s.includes('اصل') || s.includes('أصل') || s.includes('صوره') || s.includes('صورة') || s === 'scan';
    };

    docFields.forEach((f) => {
      if (isDocPresent(archRow[f])) availableCount++;
      else missingCount++;
    });

    const completenessScore = Math.round((availableCount / docFields.length) * 100);

    archivesData = {
      contract: (archRow.contract as string) || null,
      idCard: (archRow.id_card as string) || null,
      qualification: (archRow.qualification as string) || null,
      military: (archRow.military as string) || null,
      birthCertificate: (archRow.birth_certificate as string) || null,
      workPermit: (archRow.work_permit as string) || null,
      criminalRecord: (archRow.criminal_record as string) || null,
      photos: (archRow.photos as string) || null,
      skillTest: (archRow.skill_test as string) || null,
      scan: (archRow.scan as string) || null,
      completenessScore,
      availableCount,
      missingCount,
      raw: archRow,
    };
  }

  // 3. Medical Sheet (الكشف الطبي ونماذج 111)
  const medRow = sheetsByName['Medical']?.[0] || {};
  let medicalData: UnifiedEmployeeProfile['medical'] = null;
  if (Object.keys(medRow).length > 0) {
    medicalData = {
      exam111Status: (medRow['111'] as string) || (medRow.exam_111 as string) || null,
      medicalCardStatus: (medRow.medical_card as string) || (medRow['بطاقه علاجيه'] as string) || null,
      receiveDate: (medRow.receive_date as string) || (medRow['تاريخ الاستلام'] as string) || null,
      issueDate: (medRow.issue_date as string) || (medRow['تاريخ الإصدار'] as string) || null,
      renewal1: (medRow.renewal_1 as string) || (medRow['التجديد الأول'] as string) || null,
      renewal2: (medRow.renewal_2 as string) || (medRow['التجديد التانى'] as string) || null,
      privateMedical: (medRow.private_medical as string) || (medRow['برايفت ميديكال'] as string) || null,
      batch: (medRow.batch as string) || (medRow['الدفعه'] as string) || null,
      sendDate: (medRow.send_date as string) || (medRow['تاريخ الارسال'] as string) || null,
      raw: medRow,
    };
  }

  // 4. Bank ACC. Sheet
  const bankRow = sheetsByName['Bank ACC.']?.[0] || sheetsByName['Bank ACC']?.[0] || {};
  let bankData: UnifiedEmployeeProfile['bank'] = null;
  if (Object.keys(bankRow).length > 0) {
    const saib = (bankRow.SAIB as string) || (bankRow.saib as string) || null;
    const cib = (bankRow.CIB as string) || (bankRow.cib as string) || null;
    const adib = (bankRow.ADIB as string) || (bankRow.adib as string) || null;
    const dopay = (bankRow.DOPAY as string) || (bankRow.dopay as string) || null;
    const transfer = (bankRow['Bank Transfer'] as string) || (bankRow.bank_transfer as string) || null;

    let primaryBank = transfer || '';
    let accountNumber = '';
    if (saib && saib !== '0') { primaryBank = 'SAIB'; accountNumber = saib; }
    else if (cib && cib !== '0') { primaryBank = 'CIB'; accountNumber = cib; }
    else if (adib && adib !== '0') { primaryBank = 'ADIB'; accountNumber = adib; }
    else if (dopay && dopay !== '0') { primaryBank = 'DOPAY'; accountNumber = dopay; }

    bankData = {
      saib,
      cib,
      adib,
      dopay,
      bankTransfer: transfer,
      primaryBank: primaryBank || '',
      // No literal placeholder here: the card says «لا توجد قيمة مسجلة» itself,
      // and a placeholder value would give the empty field a copy button.
      accountNumber: accountNumber || '',
      raw: bankRow,
    };
  }

  // 5. Deductions Sheet
  const deductionRows = sheetsByName['Deductions'] || [];
  const deductionsList = deductionRows.map((d) => ({
    type: (d.deduction_type as string) || (d['نوع الاستقطاع'] as string) || '',
    amount: (d.amount as number | string) || (d['المبلغ'] as number | string) || '',
    beneficiary: (d.beneficiary as string) || (d['المستفيد'] as string) || '',
    department: (d.department as string) || (d['الاداره'] as string) || '',
    raw: d,
  }));

  // 6. شيت المنقاضات / Discrepancies
  const discRows = sheetsByName['المنقاضات'] || sheetsByName['ورقة المنقاضات'] || sheetsByName['ورقة المناقضات'] || [];
  const discrepanciesList = discRows.map((dc) => ({
    note: (dc.note as string) || (dc.NOTE as string) || (dc['ملاحظات'] as string) || '',
    actualSite: (dc.actual_site as string) || (dc['الموقع الفعلى'] as string) || '',
    region: (dc.region as string) || (dc['المنطقه'] as string) || '',
    hireDate: (dc.hire_date as string) || (dc['تاريخ استلام العمل'] as string) || '',
    raw: dc,
  }));

  // 7. Requests Sheet
  const reqRows = sheetsByName['Requests'] || [];
  const requestsList = reqRows.map((rq) => ({
    requestType: (rq.request as string) || (rq['الطلب'] as string) || '',
    status: (rq.status as string) || (rq['الحاله'] as string) || '',
    date: (rq.date as string) || (rq['التاريخ'] as string) || '',
    recipient: (rq.recipient as string) || (rq['المستلم'] as string) || '',
    notes: (rq.note as string) || (rq['ملاحضات'] as string) || '',
    raw: rq,
  }));

  // Explicit 0 is meaningful and preserved; a missing/blank value is '—',
  // never coerced to an invented 0.
  const pickKeepZero = (...vals: unknown[]): string | number => {
    for (const v of vals) {
      if (v === undefined || v === null) continue;
      if (typeof v === 'string' && v.trim() === '') continue;
      return v as string | number;
    }
    return '';
  };
  // 8. شغل تأمينات
  const workInsRow = sheetsByName['شغل تامينات']?.[0] || sheetsByName['شغل تامينات ']?.[0] || {};
  let workInsuranceData: UnifiedEmployeeProfile['workInsurance'] = null;
  if (Object.keys(workInsRow).length > 0) {
    workInsuranceData = {
      month5: (workInsRow['شهر 5'] as string | number) || workInsRow.month_5 as string | number || '',
      month6: (workInsRow['شهر 6'] as string | number) || workInsRow.month_6 as string | number || '',
      month7: (workInsRow['شهر 7'] as string | number) || workInsRow.month_7 as string | number || '',
      totalMonths: pickKeepZero(workInsRow['عدد اشهر العمل'], workInsRow.work_months),
      totalSalary: pickKeepZero(workInsRow['الاجر الشامل'], workInsRow.gross_salary),
      insuranceSalary: pickKeepZero(workInsRow['الاجر التامينى'], workInsRow.insurance_salary),
      insuranceStatus: (workInsRow['الحاله التامينيه'] as string) || (workInsRow['الحالة التأمينية'] as string) || (workInsRow.insurance_status as string) || '',
      raw: workInsRow,
    };
  }

  // 9. Social.insurance
  const socialRow = sheetsByName['Social.insurance']?.[0] || {};
  let socialInsData: UnifiedEmployeeProfile['socialInsuranceSheet'] = null;
  if (Object.keys(socialRow).length > 0) {
    socialInsData = {
      insuranceNumber: (socialRow['الرقم التامينى'] as string) || (socialRow.insurance_number as string) || '',
      insuranceSalary: pickKeepZero(socialRow['الاجر التامينى'], socialRow.insurance_salary),
      insuranceJobTitle: (socialRow['الوظيفه في التامينات'] as string) || (socialRow.insurance_job_title as string) || '',
      subscriptionStartDate: (socialRow['تاريخ بدايه الاشتراك'] as string) || (socialRow.subscription_start_date as string) || '',
      supplyMethod: (socialRow['طريقه التوريد'] as string) || (socialRow.supply_method as string) || '',
      crmNumber: (socialRow['رقم ال CRM'] as string) || (socialRow.crm_number as string) || '',
      raw: socialRow,
    };
  }

  const unifiedProfile: UnifiedEmployeeProfile = {
    found: Boolean(masterEmp || allSheetRecords.length > 0 || incomingRecord),
    masterId: masterEmp?.id as string || null,
    // The account is the one his sheet rows were uploaded into, and the warad company
    // cell is a label from its tab. The master record is not a source (Hassan, 2026-12-16).
    companyAccount: (incomingRecord?.company_account as string) || (requestedAccount && requestedAccount !== '—' ? requestedAccount : null), // no default: unknown stays unknown
    companySource: incomingRecord?.company_account ? 'أرقام وارد التأمينات' : null,
    employeeCode: cleanDbCode || targetCode,
    employeeName: cleanDbName || targetName,
    nationalId: cleanDbNid || targetNid,
    // Filled from the computed state once it resolves: a stored status word is not
    // a source (Hassan, 2026-12-16).
    currentStatus: null,
    jobTitle: cleanDbJob,
    region: cleanDbRegion,
    department: cleanDbDept,
    hireDate: cleanDbHireDate,
    phoneNumber: cleanDbPhone,
    address: cleanDbAddress,
    notes: (dbRow.note as string) || '',
    archives: archivesData,
    medical: medicalData,
    bank: bankData,
    deductions: deductionsList,
    discrepancies: discrepanciesList,
    requests: requestsList,
    workInsurance: workInsuranceData,
    socialInsuranceSheet: socialInsData,
    allSheets: buildEmployeeSheetViews(scopedSheetRecords as unknown as Parameters<typeof buildEmployeeSheetViews>[0]),
    allSheetsRaw: Object.fromEntries(
      Object.entries(sheetsByName).map(([k, v]) => [k, v[0] || {}])
    ),
  };

  // The source layer's effective value is what every screen shows. The unified profile
  // is assembled from the consolidated row and the sheets, so a manual edit could sit in
  // the master while the profile still carried the imported value (the card then printed
  // «فني» under «تعديل يدوي» while the edit was «مهندس أول»). One read settles both.
  const fieldSources = masterEmp?.id
    ? toFieldSourceView(await getEffectiveFields(String(masterEmp.id)))
    : await getUnregisteredFieldSources(hasValidNid ? cleanNid : '', resolvedAccountId);

  // The id that should be shown for this employee, from every source that carries
  // one for the same performance code (Hassan, 2026-12-15): a failing value is
  // never printed as the person's number when a sound one exists elsewhere.
  const nidResolution = await resolveNidAcrossSources(
    String(masterEmp?.employee_code || cleanDbCode || targetCode || '').trim() || null,
    String(masterEmp?.national_id || cleanDbNid || national_id || '').trim() || null
  ).catch(() => null);
  {
    const effOf = <T extends string | null | undefined>(field: string, fallback: T): T | string | null => {
      const evidence = fieldSources[field];
      return evidence ? evidence.effective_value : fallback;
    };
    unifiedProfile.employeeName = effOf('employee_name', unifiedProfile.employeeName);
    unifiedProfile.nationalId = effOf('national_id', unifiedProfile.nationalId);
    unifiedProfile.employeeCode = effOf('employee_code', unifiedProfile.employeeCode);
    unifiedProfile.jobTitle = effOf('current_job_title', unifiedProfile.jobTitle);
    unifiedProfile.region = effOf('current_region', unifiedProfile.region);
    unifiedProfile.department = effOf('current_department', unifiedProfile.department);
    unifiedProfile.hireDate = effOf('hire_date', unifiedProfile.hireDate);
    unifiedProfile.phoneNumber = effOf('phone_number', unifiedProfile.phoneNumber);
    unifiedProfile.address = effOf('address', unifiedProfile.address);
  }

  // Company account: only evidence-supported sources. No fallback.
  // The master's account is the settled one; the warad row's company cell is a label
  // that can come from a tab name («... (من EGYPT GAS)») inside another company's file.
  // The disagreement is still reported, but the file never shows the wrong company
  // while the master says otherwise (Hassan, 2026-12-08).
  const companyAccount = (masterEmp?.company_account as string) || (incomingRecord?.company_account as string) || (requestedAccount && requestedAccount !== '—' ? requestedAccount : null);
  // Explicit account display: an unresolved contradiction must NEVER render
  // as one definitive company. Surface both labeled sources + unresolved.
  const codeOfId = (id: number | null) => id === null ? null : ((allAccounts || []).find((a) => a.id === id)?.account_code ?? String(id));
  const accountDisplay = accountContradiction
    ? { status: 'conflict' as const, code: null as string | null, masterCode: codeOfId(masterAccountId), waradCode: codeOfId(waradAccountId) }
    : resolvedAccountId !== null
      ? { status: 'resolved' as const, code: codeOfId(resolvedAccountId), masterCode: codeOfId(masterAccountId), waradCode: codeOfId(waradAccountId) }
      : { status: 'unknown' as const, code: null as string | null, masterCode: codeOfId(masterAccountId), waradCode: codeOfId(waradAccountId) };

  // Latest EVIDENCED monthly facts. The payroll/insurance period is a real
  // effective date (the month the money/coverage was for) — shown with its
  // account label. Import/upload dates are never presented as freshness.
  // Withheld entirely while the account is unresolved: an un-attributable
  // month is not evidence about THIS employee's company.
  const lastPayEv = payrollRecords.length > 0 ? payrollRecords[payrollRecords.length - 1] : null;
  const lastInsEv = monthlyInsRecords.length > 0 ? monthlyInsRecords[monthlyInsRecords.length - 1] : null;
  const latest_evidence = (withholdMonthly || accountContradiction)
    ? { withheld: true as const, payroll: null, insurance: null }
    : {
        withheld: false as const,
        payroll: lastPayEv
          ? { year: lastPayEv.period_year as number, month: lastPayEv.period_month as number, accountCode: codeOfId(resolvedAccountId) }
          : null,
        insurance: lastInsEv
          ? { year: lastInsEv.period_year as number, month: lastInsEv.period_month as number, accountCode: codeOfId(resolvedAccountId) }
          : null,
      };

  // Source-separated status conflicts: facts from different sources are
  // surfaced side by side, never reconciled by an inferred precedence, and
  // missing payroll is never treated as proof of termination.
  // No activity or insurance is inferred from a status word here (Hassan, 2026-12-15):
  // the two axes decide, and the sheet's own word is only ever displayed.
  // The supplied س1 date comes from the person's own row in أرقام وارد التأمين and
  // is applied inside buildResolvedState; here the date is computed.
  // س1 — قاعدة حسن (2026-12-13): الأقدم بين أول شهر مرتب، وأول شهر تأمين فيه رقم
  // تأميني فعلي (مش صفر). التاريخ = أول يوم في الشهر الأقدم، والمصدر يظهر مع التاريخ.
  const payrollMonthsAll = (payrollRecords || [])
    .map((r) => ({ year: Number(r.period_year || 0), month: Number(r.period_month || 0) }))
    .filter((m) => m.year > 0 && m.month > 0);
  const insuranceMonthsAll = (monthlyInsRecords || [])
    .map((r) => ({
      year: Number(r.period_year || 0),
      month: Number(r.period_month || 0),
      insuranceNumber: (r as { insurance_number?: string | null }).insurance_number ?? null,
    }))
    .filter((m) => m.year > 0 && m.month > 0);
  const s1_calculation = firstMonthS1(payrollMonthsAll, insuranceMonthsAll);

  // ── S6 Calculation (س6 - نهاية الاشتراك): last month in both payroll and insurance ──
  const hasResignation = resignationRecords.length > 0;
  // The status is computed from the data, never read from the stored status text
  // (Hassan, 2026-12-07: nothing stored may contradict the rule).
  // One person's months, not the whole table: the table-wide sweep cost the
  // first details request ~50s on a cold instance (measured 2026-12-08). The
  // context was started right after wave 1; computeActivity reads only the
  // resolved account, so that is the one context asked for.
  const computedActivity = computeActivity(activityInput, await activityP);
  lap('activity');
  // Temporary equivalence check (DETAILS_TIMING only): the same person resolved
  // from the table-wide sweep must land on the same state, or the cheaper read
  // is not a drop-in replacement.
  if (process.env.DETAILS_EQUIV) {
    const tableWide = computeActivity(activityInput, await loadActivityContext());
    console.log(`[details] ${tableWide.state === computedActivity.state ? 'ACTIVITY MATCH' : 'ACTIVITY MISMATCH'} nid=${activityInput.national_id} perPerson=${computedActivity.state} table=${tableWide.state}`);
  }
  const isActive = computedActivity.state === 'active';
  // When monthly inputs are withheld (unresolved account conflict) there is
  // NO basis for an affirmative employment/termination claim: absence of
  // evidence is not evidence. Report uncomputable, never "مستمر بالخدمة".
  const s6_calculation = (withholdMonthly || accountContradiction)
    ? {
        calculatedDate: null,
        formula: EMPTY_VALUE,
        sourceMonth: null,
        sourceYear: null,
        daysInMonth: null,
        workDays: null,
        status: 'insufficient_data' as const,
        message: 'السجلات الشهرية محجوبة — يحتاج مراجعة',
      }
    : computeS6Date(
        profileBothMonths.length
          ? {
              year: profileBothMonths[profileBothMonths.length - 1].year,
              month: profileBothMonths[profileBothMonths.length - 1].month,
              attendance_days: profileBothMonths[profileBothMonths.length - 1].attendanceDays,
            }
          : null,
        isActive,
        hasResignation
      );

  // Generic cross-source field conflicts recorded by the consolidation
  // merge (same-fact disagreement between independent sources, no automatic
  // selection). Surfaced in the SAME conflicts list the profile already
  // shows — values labeled with their sources, scalar stays withheld.
  const FIELD_LABELS: Record<string, string> = {
    employee_code: 'الكود', national_id: 'الرقم القومي',
    current_job_title: 'الوظيفة', current_region: 'المنطقة',
    current_department: 'الإدارة', current_status: 'حالة العمل',
    insurance_number: 'الرقم التأميني', insurance_status: 'الحالة التأمينية',
    insurance_salary: 'الأجر التأميني', insurance_job_title: 'الوظيفة في التأمينات',
    insurance_start_date: 'تاريخ بداية الاشتراك', phone_number: 'رقم الهاتف',
    address: 'العنوان', hire_date: 'تاريخ استلام العمل',
    resignation_date: 'تاريخ الاستقالة', last_working_day: 'آخر يوم عمل',
  };
  const fieldConflicts = ((masterEmp?.consolidated_data as Record<string, unknown> | null)?.field_conflicts || {}) as Record<string, { source: string; value: unknown; at: string }[]>;
  // Dedupe: a raw alias key and its canonical key describe the SAME fact;
  // when both are recorded, show the canonical one only.
  const ALIAS_TO_CANONICAL: Record<string, string> = {
    'الكود': 'employee_code', 'الرقم القومى': 'national_id',
    'job_title': 'current_job_title', 'الوظيفه': 'current_job_title',
    'region': 'current_region', 'المنطقه': 'current_region',
    'department': 'current_department', 'الاداره': 'current_department',
    'status': 'current_status', 'الحاله': 'current_status',
    'الرقم التامينى': 'insurance_number', 'الرقم التاميني': 'insurance_number',
    'الرقم التأميني': 'insurance_number', 'الرقم التأمينى': 'insurance_number',
    'الحاله التامينيه': 'insurance_status', 'الحالة التأمينية': 'insurance_status',
    'الاجر التامينى': 'insurance_salary',
    'الوظيفه في التامينات': 'insurance_job_title',
    'رقم الهاتف': 'phone_number', 'العنوان': 'address',
    'تاريخ استلام العمل': 'hire_date',
    'subscription_start_date': 'insurance_start_date', 'تاريخ بدايه الاشتراك': 'insurance_start_date',
    'resignation_date': 'resignation_date', 'تاريخ الاستقاله': 'resignation_date',
    'last_working_day': 'last_working_day', 'اخر يوم عمل': 'last_working_day',
  };
  for (const [field, entries] of Object.entries(fieldConflicts)) {
    if (!Array.isArray(entries) || entries.length < 2) continue;
    const canonical = ALIAS_TO_CANONICAL[field];
    if (canonical && Array.isArray(fieldConflicts[canonical]) && fieldConflicts[canonical].length >= 2) continue;
    const label = FIELD_LABELS[field] || field;
    const parts = entries.map((e) => `"${String(e.value)}" (مصدر: ${e.source})`).join(' مقابل ');
    conflicts.push(`تعارض ${label}: ${parts} — لم تُختر قيمة تلقائيًا ويحتاج مراجعة`);
  }

  const exactRows = await exactRowsP;
  lap('exactRows');

  // ── The tab as the file shows it ──────────────────────────────────────────
  // The importer stores a date cell as a calendar day (2026-12-03), so the sheet's
  // own text (12/3/2026) is only kept in the exact copy of the tab, which is
  // written with raw:false. Hassan, 2026-12-16: a date that comes from a sheet is
  // shown exactly as the sheet writes it. His row there is the display source for
  // the nineteen columns; the stored row stays the logic's source.
  const waradCells: Record<string, string> = (() => {
    const wanted = new Set(WARAD_COLUMNS.flatMap((c) => c.headers ?? [c.label]));
    const nid = hasValidNid ? cleanNid : '';
    let best: { cells: Record<string, string>; score: number } | null = null;
    for (const r of exactRows) {
      if (!/وارد/.test(String(r.tab ?? ''))) continue;
      const cells = (r.cells || {}) as Record<string, string | null>;
      if (nid && !Object.values(cells).some((v) => String(v ?? '').replace(/\D/g, '') === nid)) continue;
      const score = Object.keys(cells).filter((h) => wanted.has(h.trim())).length;
      if (score > 0 && (!best || score > best.score)) {
        best = {
          score,
          cells: Object.fromEntries(Object.entries(cells).map(([h, v]) => [h.trim(), String(v ?? '')])),
        };
      }
    }
    return best?.cells ?? {};
  })();

  // The saved row of the tab (sheet_data) carries the sheet's own cells too, and it
  // is there for rows imported long before raw_data kept the text. It is the second
  // display source, after the exact copy and before the stored column (Hassan,
  // 2026-12-16: the accordion finds «12/3/2026» there, so the block must too).
  const waradSheetCells: Record<string, string> = (() => {
    const nid = hasValidNid ? cleanNid : '';
    for (const sr of scopedSheetRecords) {
      const name = String(sr.dynamic_sheets?.sheet_name || '');
      if (!/وارد/.test(name)) continue;
      const rowNid = String(sr.row_national_id || '').replace(/\D/g, '');
      if (nid && rowNid !== nid) continue;
      const raw = (sr.row_data || {}) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        if (v === null || v === undefined) continue;
        const t = String(v).trim();
        if (t) out[k.trim()] = t;
      }
      if (Object.keys(out).length) return out;
    }
    return {};
  })();

  const resolvedActivity = await resolvedActivityP;
  // The status cell and the profile carry the computed word, from one place.
  unifiedProfile.currentStatus = statusWordOf(resolvedActivity.state);
  const resignationRow = resignationRecords[0] as { resignation_date?: string | null; supply_date?: string | null } | undefined;
  // The state is decided over facts this request already holds: the warad rows,
  // the official print date, and the س1/وظيفة cells of the sheet rows above.
  // resolveEmployeeState stays the batch path (search) and would re-read all four.
  const stateInput = {
    national_id: hasValidNid ? cleanNid : (national_id || null),
    s6ComputedDate: s6_calculation?.calculatedDate ?? null,
    // The computed س1, decided together with the person's own س1 row in the resolver.
    s1: s1_calculation,
    resignation: {
      found: hasResignation,
      // One date, and only when the sheet's own rows agree on it (Hassan, 2026-12-09).
      date: resignationDateOf(resignationRecords as Array<{ resignation_date?: string | null }>),
      supplyDate: resignationRow?.supply_date ?? null,
      crm: (incomingRecord?.crm_number as string | undefined) ?? null,
    },
    activity: resolvedActivity,
    systemNumber: (incomingRecord?.insurance_number as string) || null,
    s1SocialDate: socialS1FromRows(activityNid, allSheetRecords),
    jobTitleSheet: jobTitleFromRows(activityNid, allSheetRecords),
  };
  const resolvedState = buildResolvedState(stateInput, await waradRowsP, await printDateP);
  lap('resolvedState');
  // Every number he has, from every sheet that carries one (Hassan, 2026-12-16).
  const phones = await loadPhonesForPerson(activityNid, (masterEmp?.phone_number as string | null | undefined) ?? null);
  if (process.env.DETAILS_EQUIV) {
    // Temporary proof that the preloaded facts decide the same state the batch
    // resolver would: same input, its own four reads.
    const { resolveEmployeeState: legacyResolve } = await import('@/lib/employeeReconciliation');
    const legacy = await legacyResolve(stateInput);
    const a = JSON.stringify(resolvedState);
    const b = JSON.stringify(legacy);
    console.log(`[details] STATE ${a === b ? 'MATCH' : 'MISMATCH'}${a === b ? '' : ` new=${a} legacy=${b}`}`);
  }
  // A code that two sources disagree about is shown, never resolved by the app.
  const payrollCodeRow = await payrollCodeRowsP;
  lap('payrollCode');
  const payrollCode = (payrollCodeRow.data || [])
    .map((r: { employee_code: string | null }) => r.employee_code)
    .find((c) => normCode(c)) || null;
  const codeDisagreement = compareSourcedCodes([
    { source: 'السجل الأساسي للموظف', code: (masterEmp?.employee_code as string) || null },
    { source: 'وارد التأمينات', code: (incomingRecord?.employee_code as string) || null },
    { source: 'ورقة الريزاين', code: (resignationRecords[0]?.employee_code as string) || null },
    { source: 'المرتبات', code: payrollCode },
  ]);

  // Person-level code resolution. A single row can be code-less while the same
  // person's own records carry the code (the برنت row, the master). Take it from
  // the person, and say in plain words where it came from, so the source is
  // visible and nothing looks invented. Only a person with no code anywhere
  // stays without one.
  // Same man under a second national id: surface it, never merge it and never
  // delete a row. The id that carries the payroll and the insurance is the one
  // treated as the person; a near-identical id carrying nothing is its variant.
  let possibleDuplicates: PossibleDuplicate[] = [];
  if (hasValidNid && masterEmp) {
    const masterName = String(masterEmp.employee_name || '').trim();
    const nameHead = masterName.split(/\s+/).slice(0, 3).join(' ');
    if (nameHead.length >= 4) {
      // Accounts are written «M.G» in one row and «MG» in another, so compare the
      // resolved account, not the text.
      const acctKey = (v: unknown): string | null => {
        const id = resolveAccountText(v);
        return id !== null ? String(id) : (String(v || '').trim().toLowerCase() || null);
      };
      const hasDataOf = hasDataOfNid;
      const { data: nameRows } = await dupNameRowsP;
      lap('dupNameRows');
      const target = {
        national_id: cleanNid,
        employee_name: masterName,
        company_account: acctKey(masterEmp.company_account),
        employee_code: (masterEmp.employee_code as string) || null,
        has_data: await dupSelfHasDataP,
      };
      for (const row of ((nameRows || []) as { national_id: string | null; employee_code: string | null; employee_name: string | null; company_account: string | null }[])) {
        if (!row.national_id || row.national_id === cleanNid) continue;
        if (possibleDuplicates.some((d) => d.national_id === row.national_id)) continue;
        const candidate = {
          national_id: row.national_id,
          employee_name: row.employee_name,
          company_account: acctKey(row.company_account),
          employee_code: row.employee_code,
          has_data: false,
        };
        // Cheap filters first, so the payroll/insurance check only runs on a real candidate.
        if (!classifySamePerson(target, candidate)) continue;
        candidate.has_data = await hasDataOf(row.national_id);
        const relation = classifySamePerson(target, candidate);
        if (!relation) continue;
        possibleDuplicates.push({
          national_id: row.national_id,
          employee_name: row.employee_name,
          employee_code: row.employee_code,
          company_account: row.company_account,
          tier: relation.tier,
          relation: relation.relation,
          digit_distance: relation.digitDistance,
          has_data: candidate.has_data,
        });
      }
    }
  }

  const personCodeOf = (v: unknown): string | null => normCode(v) || null;
  const personRowCode = personCodeOf(incomingRecord?.employee_code);
  let personCode: string | null = null;
  let personCodeSource: string | null = null;
  if (personRowCode) {
    personCode = personRowCode;
    personCodeSource = null; // the row under the person's own eyes needs no explanation
  } else {
    const masterCode = personCodeOf(masterEmp?.employee_code) || personCodeOf(cleanDbCode);
    if (masterCode) {
      personCode = masterCode;
      personCodeSource = 'من السجل الأساسي للموظف';
    } else {
      const otherRow = waradScope.kept.find((r) => personCodeOf(r.employee_code));
      if (otherRow) {
        personCode = personCodeOf(otherRow.employee_code);
        const ft = String(otherRow.form_type || '').trim();
        personCodeSource = ft ? `من سجل آخر لنفس الرقم القومي: ${ft}` : 'من سجل آخر لنفس الرقم القومي';
      }
    }
  }

  return {
    exact_rows: exactRows,
    master_id: (masterEmp?.id as string | undefined) ?? null,
    warad_row: incomingRecord,
    warad_cells: { ...waradSheetCells, ...waradCells },
    account_scope: {
      resignation: { kept: resScope.recorded.length, otherAccount: resScope.otherAccount, unknownAccount: resScope.unknownAccount },
      warad: { kept: waradScope.kept.length, otherAccount: waradScope.otherAccount, unknownAccount: waradScope.unknownAccount },
    },
    field_conflicts: fieldConflicts,
    possible_duplicates: possibleDuplicates,
    code_disagreement: codeDisagreement,
    identifiers: {
      national_id: national_id || (incomingRecord?.national_id as string) || cleanDbNid || null,
      employee_code: personCode || employee_code || (incomingRecord?.employee_code as string) || cleanDbCode || null,
      employee_code_source: personCodeSource,
      employee_name: employee_name || (incomingRecord?.employee_name as string) || cleanDbName || null,
    },
    conflicts,
    accountDisplay,
    latest_evidence,
    incomingInsurance: {
      found: Boolean(incomingRecord || masterEmp || socialInsData),
      record: {
        ...(incomingRecord || {}),
        insurance_number: (incomingRecord?.insurance_number as string) || (socialInsData?.insuranceNumber as string) || null,
        job_title: (incomingRecord?.job_title as string) || cleanDbJob || null,
        insurance_job_title: (incomingRecord?.insurance_job_title as string) || (socialInsData?.insuranceJobTitle as string) || null,
        status: (incomingRecord?.status as string) || null, // warad record's own status only — master status is reported separately
        // Display exact source values; classifications remain a separate field for rules.
        insurance_status: (incomingRecord?.insurance_status as string | null) ?? null,
        insurance_status_raw: (incomingRecord?.insurance_status as string) || null,
        procedure_status: (incomingRecord?.procedure_status as string) || null,
        supply_status: (incomingRecord?.supply_status as string) || null,
        activity_state: (incomingRecord?.status_raw as string | null) ?? (incomingRecord?.status as string | null) ?? null,
        activity_classification: (incomingRecord?.activity_state as string | null) ?? null,
        has_contradiction: (incomingRecord?.has_contradiction as boolean) || false,
        contradiction_reason: (incomingRecord?.contradiction_reason as string) || null,
        subscription_start_date: (incomingRecord?.subscription_start_date as string) || (socialInsData?.subscriptionStartDate as string) || null,
        company_account: companyAccount || null,
        employee_code: (incomingRecord?.employee_code as string) || cleanDbCode || targetCode || null,
        national_id: (incomingRecord?.national_id as string) || cleanDbNid || targetNid || null,
        employee_name: (incomingRecord?.employee_name as string) || cleanDbName || targetName || 'بدون اسم',
      },
      company_account: companyAccount || null,
    },
    masterStatus: {
      // The computed state word, never the Database cell or the master (Hassan,
      // 2026-12-16): «منطق الحاله دايما محسوب من اخر شهر او شهرين».
      value: statusWordOf(resolvedActivity.state),
      insuranceValue: (incomingRecord?.insurance_status as string) || null,
      source: 'employees_master',
    },
    national_id_check: checkNationalId(hasValidNid ? cleanNid : (national_id || null)),
    // Where the displayed number came from, and what was left out of it. The card
    // prints one line from this; the wrong original and its reason go to the
    // review details, never into the value (ChatGPT/Hassan, 2026-12-15).
    national_id_resolution: nidResolution,
    resignation: {
      found: resignationRecords.length > 0,
      records: resignationRecords,
      resignation_date: resignationDateOf(resignationRecords as Array<{ resignation_date?: string | null }>),
      message: resignationRecords.length > 0
        ? `تم العثور على ${resignationRecords.length} سجل في ملف RES.`
        : 'لم يتم العثور على سجل مطابق في ملف RES المستورد',
    },
    firstAppearances: {
      payroll: firstPayroll,
      insurance: firstInsurance,
      both: firstBoth,
      notes: availablePeriods.length > 0
        ? 'النتائج محسوبة استناداً إلى الشهور المستوردة والمتاحة فقط، ولا تعبر عن بيانات تاريخية غير مستوردة.'
        : 'لا توجد شهور مستوردة حتى الآن لحساب أول ظهور.',
    },
    allMonthsHistory,
    selectedMonthStatus,
    lastSalary: lastSalaryOf(payrollRecords),
    insurance: resolvedState.insurance,
    activity: resolvedState.activity,
    resolved: resolvedState,
    phones,
    unifiedProfile,
    field_sources: fieldSources,
    // One answer for س1: the resolved state's, so the date and the ✓/✗ line on the
    // same screen can never be two different decisions (Hassan, 2026-12-09).
    s1_calculation: resolvedState.s1,
    s6_calculation,
    attendance_overages: (() => {
      const out: { year: number; month: number; registered: number; daysInMonth: number; text: string }[] = [];
      for (const r of payrollRecords) {
        const reading = readAttendance(
          (r as { attendance_days?: string | number | null }).attendance_days,
          Number((r as { period_year?: number }).period_year || 0),
          Number((r as { period_month?: number }).period_month || 0)
        );
        if (reading.over > 0 && reading.registered !== null) {
          out.push({
            year: Number((r as { period_year?: number }).period_year || 0),
            month: Number((r as { period_month?: number }).period_month || 0),
            registered: reading.registered,
            daysInMonth: reading.daysInMonth,
            text: reading.overText ?? '',
          });
        }
      }
      return out;
    })(),
  };
}
