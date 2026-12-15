// Month lighting rule (owner decision, 2026-12-07).
// A month lights up in the employee search when the employee appears in that
// month's payroll sheet, OR that month's insurance sheet, OR both. Every
// account, with no "both sheets" requirement, and the label says what the month
// actually holds: مرتبات / تأمينات / مرتبات وتأمينات.
//
// The previous rule (2026-12-01) demanded both sheets for code EG and only
// payroll for the rest. It is removed: presence in a month is a fact, not a
// property of the account.

import { nidKey } from './identityMatching';

export type MonthSource = 'payroll' | 'insurance' | 'both';

/** What a lit month actually contains for this employee. */
export function monthSource(inPayroll: boolean, inInsurance: boolean): MonthSource | null {
  if (inPayroll && inInsurance) return 'both';
  if (inPayroll) return 'payroll';
  if (inInsurance) return 'insurance';
  return null;
}

/** Arabic label for a lit month, the words the owner asked for. */
export function monthSourceLabel(src: MonthSource | null | undefined): string {
  if (src === 'both') return 'مرتبات وتأمينات';
  if (src === 'payroll') return 'مرتبات';
  if (src === 'insurance') return 'تأمينات';
  return '';
}

/**
 * The phrase the card badge, the search row and the monthly panel all use for
 * one month. One formatter, one set of words: «مرتبات» / «تأمينات» /
 * «مرتبات وتأمينات», with nothing appended (Hassan, 2026-12-09: «إيه كلمة بس دي؟»).
 */
export function monthStatusPhrase(src: MonthSource | null | undefined): string {
  return monthSourceLabel(src) || 'غير مسجل';
}

/**
 * A month lights when the employee is in that month's payroll or in that
 * month's insurance. The account code is accepted for call-site compatibility
 * and no longer changes the answer.
 */
export function monthLightsUp(
  _accountCode: string | null | undefined,
  inPayroll: boolean,
  inInsurance: boolean
): boolean {
  return inPayroll || inInsurance;
}

/** Kept for call sites that still ask. No account requires both sheets now. */
export const ACCOUNT_CODES_NEEDING_BOTH: readonly string[] = [];

export function accountNeedsBoth(_accountCode?: string | null): boolean {
  return false;
}

function monthSortKey(a: string, b: string): number {
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return ay - by || am - bm;
}

/** One monthly row, as every sheet read hands it over. */
export type MonthRow = {
  period_year?: number | string | null;
  period_month?: number | string | null;
  national_id?: string | null;
  employee_code?: string | null;
  person_id?: string | null;
  account_id?: number | string | null;
  attendance_days?: number | null;
};

/**
 * The national ID as this module compares it: the ONE normalizer, from
 * lib/identityMatching.ts (nidKey) — Arabic-Indic digits mapped, Excel float/scientific
 * artifacts stripped, spaces and hyphens removed, and the value counts only when it is
 * exactly 14 digits. Anything else is '' here, so it never acts as an identity key.
 * (This module used to strip every non-digit itself, which kept a 13- or 15-digit number
 * and a letter-filled cell as if they were identities — 2026-12-15 review.)
 */
export const normNid = (c: unknown): string => nidKey(c) ?? '';

export type LitMonth = {
  /** "yyyy-m", the one key the month badges and every comparison use */
  key: string;
  year: number;
  month: number;
  source: MonthSource;
  attendance_days: number | null;
  /** the caller's word for the same thing, used by the س1 picker */
  attendanceDays: number | null;
};

export type LitMonthOptions = {
  /** kept for callers that scope by account; null means "whatever row carries his keys" */
  accountId?: number | null;
  nationalId?: string | null;
  employeeCode?: string | null;
};

/**
 * The one month key the whole app builds and reads: `2026-11`.
 * A lit month, a period list and every comparison go through this helper, so a
 * key can never be produced one way here and read another way there (the two
 * formats `11/2026` and `2026-11` silently disagreed, 2026-12-08).
 */
export const monthKey = (
  year: number | string | null | undefined,
  month: number | string | null | undefined
): string => {
  const y = Number(year);
  const m = Number(month);
  if (!y || !m) return '';
  return `${y}-${m}`;
};

const rowKey = (r: MonthRow): string => {
  const y = Number(r.period_year);
  const m = Number(r.period_month);
  if (!y || !m) return '';
  return monthKey(y, m);
};

/**
 * The lit months for one employee, ascending, each with the sheet it comes from.
 * One source of truth for every screen that draws a month row.
 *
 * Hassan's rule (2026-12-07): a month lights when that month's row carries BOTH his
 * national id AND his employee code. One key alone never lights a month, which is
 * what keeps two people with a shared code or a shared id apart. A month he is in
 * through payroll only, or insurance only, still lights, and the label says which.
 */
export function buildLitMonths(
  payrollRows: MonthRow[],
  insuranceRows: MonthRow[],
  opts: LitMonthOptions = {}
): LitMonth[] {
  const nid = normNid(opts.nationalId);
  const code = String(opts.employeeCode ?? '').trim().replace(/^0+(?=\d)/, '');
  // With no identity to check against, the caller has already filtered the rows.
  const mine = (r: MonthRow): boolean => {
    if (!nid && !code) return true;
    const rowNid = normNid(r.national_id);
    const rowCode = String(r.employee_code ?? '').trim().replace(/^0+(?=\d)/, '');
    if (nid && rowNid !== nid) return false;
    if (code && rowCode !== code) return false;
    return Boolean(nid || code);
  };

  const attendance = new Map<string, number | null>();
  const payroll = new Set<string>();
  for (const r of payrollRows) {
    if (!mine(r)) continue;
    const k = rowKey(r);
    if (!k) continue;
    payroll.add(k);
    const d = r.attendance_days;
    if (d !== null && d !== undefined && Number.isFinite(Number(d))) attendance.set(k, Number(d));
  }
  const insurance = new Set<string>();
  for (const r of insuranceRows) {
    if (!mine(r)) continue;
    const k = rowKey(r);
    if (!k) continue;
    insurance.add(k);
  }

  const keys = Array.from(new Set([...payroll, ...insurance])).sort(monthSortKey);
  return keys.map((key) => {
    const [year, month] = key.split('-').map(Number);
    const days = attendance.get(key) ?? null;
    return {
      key,
      year,
      month,
      source: monthSource(payroll.has(key), insurance.has(key)) as MonthSource,
      attendance_days: days,
      attendanceDays: days,
    };
  });
}

/**
 * A placeholder is not an employee code: 0, 00, -, — and empty all mean "no code
 * on this row" (Hassan, 2026-12-07). Leading zeros are dropped so 0521 and 521 are
 * the same code. Kept here because every sheet reader already imports this module.
 */
export const normCode = (c: unknown): string => {
  const s = String(c ?? '').trim().replace(/^0+(?=\d)/, '');
  return /^[0\-.—–]*$/.test(s) ? '' : s;
};
