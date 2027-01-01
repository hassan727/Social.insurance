import type { Database } from '@/types/rebuild-supabase';
import { normalizeNationalId } from './identity.ts';
import { deriveAccountWorkActivity, type AccountWorkActivity } from './workActivity.ts';
import { getRebuildSupabaseClient } from './supabaseServer.ts';

type TableRow<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Row'];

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
  employee: TableRow<'employees'>;
  accounts: EmployeeAccountSummary[];
  insurance: TableRow<'employee_insurance_records'>[];
  payroll: Array<Pick<TableRow<'payroll_entries'>, 'id' | 'account_code' | 'payroll_month' | 'net_transfer' | 'salary_classification'>>;
  insuranceInvoices: Array<Pick<TableRow<'insurance_invoice_entries'>, 'id' | 'account_code' | 'invoice_month' | 'insurance_number' | 'insured_wage' | 'total_amount' | 'employee_contribution' | 'employer_contribution'>>;
  resignations: TableRow<'employee_resignations'>[];
  medical: TableRow<'medical_records'>[];
  documents: TableRow<'employee_documents'>[];
  bankAccounts: TableRow<'employee_bank_accounts'>[];
  requests: TableRow<'employee_requests'>[];
  deductions: TableRow<'employee_deductions'>[];
  notes: TableRow<'employee_notes'>[];
  openContradictions: TableRow<'employee_contradictions'>[];
  currentFields: TableRow<'employee_field_observations'>[];
  workActivity: AccountWorkActivity[];
}

async function buildProfile(employeeId: string): Promise<EmployeeSearchResult | null> {
  const supabase = getRebuildSupabaseClient();
  const [
    employeeResult, accountResult, insuranceResult, payrollResult, invoiceResult,
    resignationResult, medicalResult, documentResult, bankResult, requestResult,
    deductionResult, noteResult, contradictionResult, fieldsResult,
  ] = await Promise.all([
    supabase.from('employees')
      .select('id,national_id,display_name,identity_status,created_at,updated_at')
      .eq('id', employeeId)
      .maybeSingle(),
    supabase.from('employee_accounts')
      .select('id,account_code,employee_code,actual_job,region,department,actual_site,work_start_date,interruption_date,phone,raw_work_status,salary_classification')
      .eq('employee_id', employeeId)
      .order('account_code'),
    supabase.from('employee_insurance_records')
      .select('*')
      .eq('employee_id', employeeId)
      .order('record_date', { ascending: false })
      .limit(10),
    supabase.from('payroll_entries')
      .select('id,account_code,payroll_month,net_transfer,salary_classification')
      .eq('employee_id', employeeId)
      .order('payroll_month', { ascending: false })
      .limit(12),
    supabase.from('insurance_invoice_entries')
      .select('id,account_code,invoice_month,insurance_number,insured_wage,total_amount,employee_contribution,employer_contribution')
      .eq('employee_id', employeeId)
      .order('invoice_month', { ascending: false })
      .limit(12),
    supabase.from('employee_resignations')
      .select('*')
      .eq('employee_id', employeeId)
      .order('last_work_day', { ascending: false, nullsFirst: false })
      .limit(10),
    supabase.from('medical_records')
      .select('*')
      .eq('employee_id', employeeId)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase.from('employee_documents')
      .select('*')
      .eq('employee_id', employeeId)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase.from('employee_bank_accounts')
      .select('*')
      .eq('employee_id', employeeId)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase.from('employee_requests')
      .select('*')
      .eq('employee_id', employeeId)
      .order('request_date', { ascending: false })
      .limit(20),
    supabase.from('employee_deductions')
      .select('*')
      .eq('employee_id', employeeId)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase.from('employee_notes')
      .select('*')
      .eq('employee_id', employeeId)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase.from('employee_contradictions')
      .select('*')
      .eq('employee_id', employeeId)
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(50),
    supabase.from('employee_field_observations')
      .select('*')
      .eq('employee_id', employeeId)
      .eq('review_status', 'approved')
      .eq('is_current', true)
      .order('created_at', { ascending: false })
      .limit(100),
  ]);

  const results = [
    employeeResult, accountResult, insuranceResult, payrollResult, invoiceResult,
    resignationResult, medicalResult, documentResult, bankResult, requestResult,
    deductionResult, noteResult, contradictionResult, fieldsResult,
  ];
  const error = results.find((item) => item.error)?.error;
  if (error) throw error;
  if (!employeeResult.data) return null;

  // PostgREST types permit null data even for list queries; normalize lists once.
  const accounts = accountResult.data ?? [];
  const insurance = insuranceResult.data ?? [];
  const payroll = payrollResult.data ?? [];
  const insuranceInvoices = invoiceResult.data ?? [];
  const resignations = resignationResult.data ?? [];
  const medical = medicalResult.data ?? [];
  const documents = documentResult.data ?? [];
  const bankAccounts = bankResult.data ?? [];
  const requests = requestResult.data ?? [];
  const deductions = deductionResult.data ?? [];
  const notes = noteResult.data ?? [];
  const openContradictions = contradictionResult.data ?? [];
  const currentFields = fieldsResult.data ?? [];

  const codes = [...new Set([
    ...accounts.map((row) => row.account_code),
    ...payroll.map((row) => row.account_code),
  ])];
  const accountNames = new Map<string, string>();
  const latestAvailableByAccount: Record<string, string | null> = {};
  if (codes.length) {
    const latestPeriodQueries = codes.map((accountCode) => supabase.from('payroll_entries')
      .select('payroll_month')
      .eq('account_code', accountCode)
      .order('payroll_month', { ascending: false })
      .limit(1)
      .maybeSingle());
    const [namesResult, latestResults] = await Promise.all([
      supabase.from('company_accounts').select('code,name').in('code', codes),
      Promise.all(latestPeriodQueries),
    ]);
    if (namesResult.error) throw namesResult.error;
    for (const item of namesResult.data) accountNames.set(item.code, item.name);
    latestResults.forEach((result, index) => {
      if (result.error) throw result.error;
      latestAvailableByAccount[codes[index]] = result.data?.payroll_month ?? null;
    });
  }

  const workActivity = deriveAccountWorkActivity(
    codes,
    payroll.map((row) => ({
      accountCode: row.account_code,
      payrollMonth: row.payroll_month,
    })),
    latestAvailableByAccount,
  );

  return {
    employee: employeeResult.data,
    accounts: accounts.map((row) => ({
      ...row,
      account_name: accountNames.get(row.account_code) ?? null,
    })),
    insurance,
    payroll,
    insuranceInvoices,
    resignations,
    medical,
    documents,
    bankAccounts,
    requests,
    deductions,
    notes,
    openContradictions,
    currentFields,
    workActivity,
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
