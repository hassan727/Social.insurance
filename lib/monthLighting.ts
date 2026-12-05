// Month lighting rule (owner decision, 2026-12-01).
// A month lights up in the employee search when:
//  - the account is one that needs BOTH sources (Gas Misr, code EG):
//    the employee is in the payroll sheet AND the insurance sheet that month;
//  - any other account (Modern, 5%, GASCO, DMC, Intern, ...): the employee is
//    in that month's payroll, even with no insurance record.
// An unknown account falls back to the stricter rule (both sources).

export const ACCOUNT_CODES_NEEDING_BOTH: readonly string[] = ['EG'];

export function accountNeedsBoth(accountCode: string | null | undefined): boolean {
  if (!accountCode) return true;
  return ACCOUNT_CODES_NEEDING_BOTH.includes(String(accountCode).trim().toUpperCase());
}

// Modern Gas (MG): owner decision 2026-12-05. A month lights when the employee
// is in payroll only, insurance only, or both. The label says which.
export const ACCOUNT_CODES_EITHER_SOURCE: readonly string[] = ['MG'];

export function accountLightsOnEither(accountCode: string | null | undefined): boolean {
  if (!accountCode) return false;
  return ACCOUNT_CODES_EITHER_SOURCE.includes(String(accountCode).trim().toUpperCase());
}

export function monthSourceLabel(inPayroll: boolean, inInsurance: boolean): string {
  if (inPayroll && inInsurance) return 'الاثنين';
  if (inPayroll) return 'مرتبات فقط';
  if (inInsurance) return 'تأمينات فقط';
  return '';
}

export function monthLightsUp(
  accountCode: string | null | undefined,
  inPayroll: boolean,
  inInsurance: boolean
): boolean {
  if (accountLightsOnEither(accountCode)) return inPayroll || inInsurance;
  if (accountNeedsBoth(accountCode)) return inPayroll && inInsurance;
  return inPayroll;
}
