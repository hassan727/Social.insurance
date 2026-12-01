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

export function monthLightsUp(
  accountCode: string | null | undefined,
  inPayroll: boolean,
  inInsurance: boolean
): boolean {
  if (accountNeedsBoth(accountCode)) return inPayroll && inInsurance;
  return inPayroll;
}
