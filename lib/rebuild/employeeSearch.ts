import { normalizeNationalId } from './identity';
import { getRebuildSupabaseClient } from './supabaseServer';

export interface EmployeeAccountSummary {
  id: string;
  account_code: string;
  employee_code: string | null;
  actual_job: string | null;
  region: string | null;
  department: string | null;
  actual_site: string | null;
  work_start_date: string | null;
  interruption_date: string | null;
  phone: string | null;
  raw_work_status: string | null;
  salary_classification: string | null;
  account_name: string | null;
}

export interface EmployeeSearchResult {
  employee: {
    id: string;
    national_id: string | null;
    display_name: string | null;
    identity_status: string;
  };
  accounts: EmployeeAccountSummary[];
}

async function buildProfile(employeeId: string): Promise<EmployeeSearchResult | null> {
  const supabase = getRebuildSupabaseClient();
  const [employeeResult, accountResult] = await Promise.all([
    supabase.from('employees')
      .select('id,national_id,display_name,identity_status')
      .eq('id', employeeId)
      .maybeSingle(),
    supabase.from('employee_accounts')
      .select('id,account_code,employee_code,actual_job,region,department,actual_site,work_start_date,interruption_date,phone,raw_work_status,salary_classification')
      .eq('employee_id', employeeId)
      .order('account_code'),
  ]);

  if (employeeResult.error) throw employeeResult.error;
  if (accountResult.error) throw accountResult.error;
  if (!employeeResult.data) return null;

  const codes = [...new Set(accountResult.data.map((row) => row.account_code))];
  const accountNames = new Map<string, string>();
  if (codes.length) {
    const namesResult = await supabase.from('company_accounts')
      .select('code,name')
      .in('code', codes);
    if (namesResult.error) throw namesResult.error;
    for (const item of namesResult.data) accountNames.set(item.code, item.name);
  }

  return {
    employee: employeeResult.data,
    accounts: accountResult.data.map((row) => ({
      ...row,
      account_name: accountNames.get(row.account_code) ?? null,
    })),
  };
}

/** Exact national-ID search only; invalid IDs are rejected, never fuzzy-matched. */
export async function searchEmployeeByNationalId(input: unknown): Promise<EmployeeSearchResult | null> {
  const nationalId = normalizeNationalId(input);
  if (!nationalId) throw new Error('INVALID_NATIONAL_ID');

  const supabase = getRebuildSupabaseClient();
  const result = await supabase.from('employees')
    .select('id')
    .eq('national_id', nationalId)
    .maybeSingle();

  if (result.error) throw result.error;
  if (!result.data) return null;
  return buildProfile(result.data.id);
}

/** Employee codes are searched only inside the explicitly selected account. */
export async function searchEmployeeByAccountCode(
  accountCode: string,
  employeeCode: string,
): Promise<EmployeeSearchResult | null> {
  const account = accountCode.trim().toUpperCase();
  const code = employeeCode.trim();
  if (!account || !code) throw new Error('ACCOUNT_AND_CODE_REQUIRED');

  const supabase = getRebuildSupabaseClient();
  const result = await supabase.from('employee_accounts')
    .select('employee_id')
    .eq('account_code', account)
    .eq('employee_code', code)
    .maybeSingle();

  if (result.error) throw result.error;
  if (!result.data) return null;
  return buildProfile(result.data.employee_id);
}
