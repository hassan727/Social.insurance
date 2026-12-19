/**
 * Where a generated insurance row takes its insurance number and its wage from.
 *
 * The rule (Hassan, 2026-12-15): a functional code is not an identifier. It repeats
 * between the two companies, so a monthly insurance record may only be matched to a
 * payroll row inside the SAME account. The national id still matches the person
 * across accounts, because it is the identity key — but a wage never travels from
 * one account's file into another account's month.
 *
 * No database here: the caller passes the rows it read, so the rule can be checked
 * in a plain node test as well as in the route.
 */

import { asAccountId, codeKey, normCode, normNid } from './personIdentity';

export interface IncomingInsuranceRow {
  /** the account the file was uploaded into (import_logs.account_id), not the company cell */
  account_id?: unknown;
  national_id?: unknown;
  employee_code?: unknown;
  insurance_number?: unknown;
  insurance_job_title?: unknown;
  job_title?: unknown;
}

export interface MonthlyInsuranceRow {
  account_id?: unknown;
  national_id?: unknown;
  employee_code?: unknown;
  insurance_number?: unknown;
  /** the stored wage column (2026-12-20); raw_data remains the fallback */
  insurance_wage?: unknown;
  raw_data?: Record<string, unknown> | null;
}

export interface InsuranceSource {
  /** the insurance wage read from that row, 0 when the row carries none */
  wage: number;
  insNum: string | null;
  insJob: string | null;
}

export interface InsuranceSourceIndex {
  /** `${account}:${national_id}` — the person inside one account */
  historyByNid: Map<string, InsuranceSource>;
  /** `${account}:${code}` — a code only means something inside its account */
  historyByCode: Map<string, InsuranceSource>;
  /** `${account}:${national_id}` from the incoming insurance file */
  incomingByNid: Map<string, InsuranceSource>;
  /**
   * national id only, from every incoming row: the person's own insurance number at
   * the authority, which does not change when he moves between accounts. Used only
   * when the same account has no row of its own.
   */
  incomingByNidNoAccount: Map<string, InsuranceSource>;
  /** `${account}:${code}` from the incoming insurance file */
  incomingByCode: Map<string, InsuranceSource>;
  /** incoming rows whose account could not be resolved — counted, never matched by code */
  incomingWithoutAccount: number;
  /** history rows with no account: quarantined, they are not used for anything */
  historyWithoutAccount: number;
}

export type WageOrigin = 'history' | 'default';
export type InsNumOrigin = 'history' | 'incoming' | 'none';

export interface ResolvedInsuranceSource {
  wage: number | null;
  wageOrigin: WageOrigin;
  insNum: string | null;
  insNumOrigin: InsNumOrigin;
  insJob: string | null;
  /** a plain sentence when the row could not be matched the honest way */
  note: string | null;
}

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());

/** A stored numeric column as a positive number, 0 when it is empty or not a number. */
const positiveNumber = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(text(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** The insurance wage as the sheets spell it, both spellings. */
export function insuranceWageOf(raw: Record<string, unknown> | null | undefined): number {
  if (!raw) return 0;
  const v = parseFloat(text(raw['الاجر التاميني'] || raw['الاجر التامينى'] || raw['الأجر التأميني'] || '0'));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** The insurance number as the sheets spell it. */
export function insuranceNumberOf(raw: Record<string, unknown> | null | undefined): string | null {
  if (!raw) return null;
  const v = text(raw['الرقم التأميني'] || raw['الرقم التاميني'] || raw['الرقم التامينى'] || raw['الرقم التأمينى']);
  return v && v !== '0' ? v : null;
}

/**
 * Indexes both sources. The first row wins for a given key, exactly as the old
 * single map did, so the values that were right before stay right; only the key
 * changed (account + identity instead of identity alone).
 */
export function buildInsuranceSourceIndex(
  incoming: IncomingInsuranceRow[],
  history: MonthlyInsuranceRow[]
): InsuranceSourceIndex {
  const index: InsuranceSourceIndex = {
    historyByNid: new Map(),
    historyByCode: new Map(),
    incomingByNid: new Map(),
    incomingByNidNoAccount: new Map(),
    incomingByCode: new Map(),
    incomingWithoutAccount: 0,
    historyWithoutAccount: 0,
  };

  for (const row of history || []) {
    const aid = asAccountId(row.account_id);
    if (aid === null) {
      index.historyWithoutAccount++;
      continue;
    }
    // The stored columns first (2026-12-20). raw_data stays as the fallback for a
    // row imported before those columns existed, so an older row keeps its wage.
    const wage = positiveNumber(row.insurance_wage) || insuranceWageOf(row.raw_data);
    const insNum = text(row.insurance_number) || insuranceNumberOf(row.raw_data) || null;
    const source: InsuranceSource = { wage, insNum, insJob: null };
    const nid = normNid(row.national_id);
    const nidScoped = nid ? `${aid}:${nid}` : null;
    if (nidScoped && wage > 0 && !index.historyByNid.has(nidScoped)) index.historyByNid.set(nidScoped, source);
    const ck = codeKey(aid, row.employee_code);
    if (ck && wage > 0 && !index.historyByCode.has(ck)) index.historyByCode.set(ck, source);
  }

  for (const row of incoming || []) {
    const aid = asAccountId(row.account_id);
    const source: InsuranceSource = {
      wage: 0,
      insNum: text(row.insurance_number) && text(row.insurance_number) !== '0' ? text(row.insurance_number) : null,
      insJob: text(row.insurance_job_title) || text(row.job_title) || null,
    };
    const nid = normNid(row.national_id);
    const ck = aid !== null ? codeKey(aid, row.employee_code) : null;
    if (aid === null) index.incomingWithoutAccount++;
    if (nid) {
      if (aid !== null) {
        const nidScoped = `${aid}:${nid}`;
        if (!index.incomingByNid.has(nidScoped)) index.incomingByNid.set(nidScoped, source);
      }
      if (!index.incomingByNidNoAccount.has(nid)) index.incomingByNidNoAccount.set(nid, source);
    }
    if (ck && !index.incomingByCode.has(ck)) index.incomingByCode.set(ck, source);
  }

  return index;
}

/**
 * The insurance number and wage one payroll row may use.
 *
 * - the wage comes from a previous month of the SAME account only; when there is
 *   none the caller's default wage applies, and the summary says so;
 * - the insurance number comes from that same-account history, then from the
 *   incoming file of the same account, then from the person's incoming row when its
 *   account is unknown (the number belongs to the person, not to the company);
 * - a payroll row without an account is never matched by its code.
 */
export function resolveInsuranceSource(
  payroll: { account_id?: unknown; national_id?: unknown; employee_code?: unknown },
  index: InsuranceSourceIndex
): ResolvedInsuranceSource {
  const aid = asAccountId(payroll.account_id);
  const nid = normNid(payroll.national_id);
  const code = normCode(payroll.employee_code);

  const hist = aid !== null
    ? (nid ? index.historyByNid.get(`${aid}:${nid}`) : undefined) ||
      (code ? index.historyByCode.get(`${aid}:${code}`) : undefined)
    : undefined;

  const inc = (aid !== null && nid ? index.incomingByNid.get(`${aid}:${nid}`) : undefined) ||
    (nid ? index.incomingByNidNoAccount.get(nid) : undefined) ||
    (aid !== null && code ? index.incomingByCode.get(`${aid}:${code}`) : undefined);

  const wage = hist && hist.wage > 0 ? hist.wage : null;
  const insNum = hist?.insNum || inc?.insNum || null;
  const insNumOrigin: InsNumOrigin = hist?.insNum ? 'history' : inc?.insNum ? 'incoming' : 'none';

  let note: string | null = null;
  if (aid === null) {
    note = `الصف بلا حساب: الكود ${code || '—'} لم يُستخدم في المطابقة`;
  } else if (!hist && code && !nid) {
    note = `لا يوجد سجل سابق في نفس الحساب للكود ${code}: الأجر الافتراضي`;
  }

  return {
    wage,
    wageOrigin: wage === null ? 'default' : 'history',
    insNum,
    insNumOrigin,
    insJob: inc?.insJob ?? null,
    note,
  };
}
