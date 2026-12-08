// Month lighting rule (owner decision, 2026-12-07).
// A month lights up in the employee search when the employee appears in that
// month's payroll sheet, OR that month's insurance sheet, OR both. Every
// account, with no "both sheets" requirement, and the label says what the month
// actually holds: مرتبات / تأمينات / مرتبات وتأمينات.
//
// The previous rule (2026-12-01) demanded both sheets for code EG and only
// payroll for the rest. It is removed: presence in a month is a fact, not a
// property of the account.

export type MonthSource = 'payroll' | 'insurance' | 'both';

/** What a lit month actually contains for this employee. */
export function monthSource(inPayroll: boolean, inInsurance: boolean): MonthSource | null {
  if (inPayroll && inInsurance) return 'both';
  if (inPayroll) return 'payroll';
  if (inInsurance) return 'insurance';
  return null;
}

/** The phrase the card badge and the monthly panel both use for one month. */
export function monthStatusPhrase(src: MonthSource | null | undefined): string {
  if (src === 'both') return 'مرتبات وتأمينات';
  if (src === 'payroll') return 'مرتبات بس';
  if (src === 'insurance') return 'تأمينات بس';
  return 'غير مسجل';
}

/** Arabic label for a lit month, the words the owner asked for. */
export function monthSourceLabel(src: MonthSource | null | undefined): string {
  if (src === 'both') return 'مرتبات وتأمينات';
  if (src === 'payroll') return 'مرتبات';
  if (src === 'insurance') return 'تأمينات';
  return '';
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

/**
 * The lit months for one employee, ascending, each with the sheet it comes
 * from. One source of truth for every screen that draws a month row.
 */
export function buildLitMonths(
  payrollKeys: Iterable<string>,
  insuranceKeys: Iterable<string>
): { key: string; source: MonthSource }[] {
  const p = new Set(payrollKeys);
  const i = new Set(insuranceKeys);
  const keys = Array.from(new Set([...p, ...i])).sort(monthSortKey);
  return keys.map((key) => ({ key, source: monthSource(p.has(key), i.has(key)) as MonthSource }));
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
