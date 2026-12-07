import 'server-only';
import { supabaseService } from '../supabaseServer';
import { fetchAllRows } from '../pagedSelect';
import { requireAccountId } from '../accountScope';
import { loadReportRules } from '../reportSettings';
import { resolvePeriod, type Quarter, type ReportRules, type ResolvedPeriod } from '../reportRules';
import { buildStatement, type MonthRecord, type StatementRow, type StatementSummary } from './statement';

/**
 * Reads one month for one account and builds the statement.
 *
 * Every read is filtered on account_id, and the person is joined on the account
 * plus the person id, so the same code in two companies can never be mixed and
 * a name is never used as a key.
 */
export interface MonthlyStatementResult {
  accountId: number;
  period: ResolvedPeriod;
  rules: ReportRules;
  rows: StatementRow[];
  summary: StatementSummary;
  /** true when the month has no payroll and no insurance at all */
  empty: boolean;
}

interface PayrollRow {
  id: string;
  person_id: string | null;
  national_id: string | null;
  employee_code: string | null;
  employee_name: string | null;
  job_title: string | null;
  region: string | null;
  department: string | null;
  raw_data: Record<string, unknown> | null;
}

interface InsuranceRow extends PayrollRow {
  insurance_number: string | null;
}

function toRecord(row: PayrollRow | InsuranceRow, insuranceNumber?: string | null): MonthRecord {
  return {
    id: row.id,
    personId: row.person_id,
    nationalId: row.national_id,
    employeeCode: row.employee_code,
    employeeName: row.employee_name,
    jobTitle: row.job_title,
    region: row.region,
    department: row.department,
    insuranceNumber: insuranceNumber ?? null,
    raw: (row.raw_data as Record<string, unknown>) || {},
  };
}

/**
 * person_account_numbers is newer than the generated database types, so it is
 * read through a narrow untyped accessor. The types catch up when they are
 * regenerated; the row shape is asserted below.
 */
const numbersTable = supabaseService as unknown as {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: unknown): {
        in(column: string, values: string[]): PromiseLike<{ data: unknown; error: { message: string } | null }>;
      };
    };
  };
};

export async function loadMonthlyStatement(input: {
  accountId: unknown;
  year?: number | null;
  month?: number | null;
  quarter?: Quarter | null;
  today?: Date;
}): Promise<MonthlyStatementResult> {
  const accountId = requireAccountId(input.accountId);
  const period = resolvePeriod({ year: input.year ?? null, month: input.month ?? null, quarter: input.quarter ?? null }, input.today ?? new Date());
  const rules = await loadReportRules();

  const payrollRows = await fetchAllRows<PayrollRow>((from, to) =>
    supabaseService
      .from('monthly_payroll_records')
      .select('id, person_id, national_id, employee_code, employee_name, job_title, region, department, raw_data')
      .eq('account_id', accountId)
      .eq('period_year', period.year)
      .eq('period_month', period.month)
      .order('id')
      .range(from, to) as unknown as PromiseLike<{ data: PayrollRow[] | null; error: { message: string } | null }>,
  );

  const insuranceRows = await fetchAllRows<InsuranceRow>((from, to) =>
    supabaseService
      .from('monthly_insurance_records')
      .select('id, person_id, national_id, employee_code, employee_name, job_title, region, department, insurance_number, raw_data')
      .eq('account_id', accountId)
      .eq('period_year', period.year)
      .eq('period_month', period.month)
      .order('id')
      .range(from, to) as unknown as PromiseLike<{ data: InsuranceRow[] | null; error: { message: string } | null }>,
  );

  const personIds = [...new Set([...payrollRows, ...insuranceRows].map((r) => r.person_id).filter((p): p is string => !!p))];
  const operatingNumbers = new Map<string, string>();
  for (let i = 0; i < personIds.length; i += 200) {
    const chunk = personIds.slice(i, i + 200);
    const { data, error } = await numbersTable
      .from('person_account_numbers')
      .select('person_id, operating_no')
      .eq('account_id', accountId)
      .in('person_id', chunk);
    if (error) throw new Error(`تعذرت قراءة أرقام النظام: ${error.message}`);
    for (const row of (data || []) as { person_id: string; operating_no: string }[]) {
      operatingNumbers.set(`${accountId}:${row.person_id}`, row.operating_no);
    }
  }

  const { rows, summary } = buildStatement({
    accountId,
    payroll: payrollRows.map((r) => toRecord(r)),
    insurance: insuranceRows.map((r) => toRecord(r, r.insurance_number)),
    operatingNumbers,
    rules,
  });

  return {
    accountId,
    period,
    rules,
    rows,
    summary,
    empty: payrollRows.length === 0 && insuranceRows.length === 0,
  };
}
