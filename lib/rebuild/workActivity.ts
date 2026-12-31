export type WorkActivityStatus = 'active' | 'inactive' | 'unknown';

export interface PayrollMonthEvidence {
  accountCode: string;
  payrollMonth: string;
}

export interface AccountWorkActivity {
  accountCode: string;
  status: WorkActivityStatus;
  latestAvailableMonth: string | null;
  employeePayrollMonth: string | null;
  reason: 'payroll_in_latest_month' | 'payroll_in_previous_month' | 'no_recent_payroll' | 'no_payroll_period_loaded';
}

function monthIndex(value: string): number | null {
  const match = /^(\d{4})-(\d{2})/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return year * 12 + month - 1;
}

/**
 * Derives work activity only from the most recent payroll period actually loaded
 * for each company. Raw Database status and Salary 8/9 are not used.
 */
export function deriveAccountWorkActivity(
  accountCodes: readonly string[],
  employeePayroll: readonly PayrollMonthEvidence[],
  latestAvailableByAccount: Readonly<Record<string, string | null>>,
): AccountWorkActivity[] {
  return accountCodes.map((accountCode) => {
    const latestAvailableMonth = latestAvailableByAccount[accountCode] ?? null;
    const latestIndex = latestAvailableMonth ? monthIndex(latestAvailableMonth) : null;

    if (latestIndex === null) {
      return {
        accountCode,
        status: 'unknown',
        latestAvailableMonth,
        employeePayrollMonth: null,
        reason: 'no_payroll_period_loaded',
      };
    }

    const employeeMonths = employeePayroll
      .filter((item) => item.accountCode === accountCode)
      .map((item) => ({ month: item.payrollMonth, index: monthIndex(item.payrollMonth) }))
      .filter((item): item is { month: string; index: number } => item.index !== null)
      .sort((a, b) => b.index - a.index);

    const recent = employeeMonths.find((item) => {
      const difference = latestIndex - item.index;
      return difference >= 0 && difference <= 1;
    });

    if (!recent) {
      return {
        accountCode,
        status: 'inactive',
        latestAvailableMonth,
        employeePayrollMonth: employeeMonths[0]?.month ?? null,
        reason: 'no_recent_payroll',
      };
    }

    return {
      accountCode,
      status: 'active',
      latestAvailableMonth,
      employeePayrollMonth: recent.month,
      reason: recent.index === latestIndex ? 'payroll_in_latest_month' : 'payroll_in_previous_month',
    };
  });
}
