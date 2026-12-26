import * as XLSX from 'xlsx';
import { supabaseService } from './supabaseServer';
import type { Database } from '@/types/supabase';
import { loadReportRules } from './reportSettings';
import { dmy } from './dates';
import { resolvePeriod, DEFAULT_RULES } from './reportRules';
import { readNumberField, readFieldValue } from './importMapping';
import { asAccountId, codeKey, normCode, normNid } from './personIdentity';
import { visibleAccountOf } from './visibleAccounts';

// Type-safe table name — only tables that actually exist in Supabase
type PublicTableName = keyof Database['public']['Tables'];

export type CompanyAccount = 'E.G' | 'm.g' | 'ALL';
export type ReportType =
  | 'hr_letter'
  | 'insurance_invoice'
  | 'compliance_2026'
  | 'tcoe_costs'
  | 'resignation_audit'
  | 'comprehensive_master';

export type QuarterSelection = 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'ANNUAL';
export type CalculationMethod = 'actual' | 'divided_by_3' | 'both';

export interface ReportColumn {
  key: string;
  label: string;
  width?: number;
}

export interface DepartmentSummaryItem {
  department: string;
  region: string;
  employeeCount: number;
  totalInsWage: number;
  totalWorker11: number;
  totalEmployer1875: number;
  totalInsuranceContribution: number;
  totalPayroll: number;
  avgWage: number;
  matchedCount: number;
  unmatchedCount: number;
}

export interface MonthComparisonSummary {
  currentMonth: number;
  currentMonthName: string;
  previousMonth: number;
  previousMonthName: string;
  hasPreviousData: boolean;
  currentEmployees: number;
  previousEmployees: number;
  diffEmployees: number;
  currentInsWage: number;
  previousInsWage: number;
  diffInsWage: number;
  currentEmployer1875: number;
  previousEmployer1875: number;
  diffEmployer1875: number;
  currentWorker11: number;
  previousWorker11: number;
  diffWorker11: number;
  currentTotal2975: number;
  previousTotal2975: number;
  diffTotal2975: number;
  newHiresCount: number;
  terminatedCount: number;
}

export interface ReportResult {
  summary: {
    totalEmployees: number;
    activeInPeriod: number;
    avgWage: number;
    totalPayroll: number;
    totalEmployerInsurance: number;
    minWageComplianceCount: number;
    warningsCount: number;
  };
  summaryRow: Record<string, unknown>;
  monthComparison?: MonthComparisonSummary;
  departmentSummary: DepartmentSummaryItem[];
  columns: ReportColumn[];
  rows: Record<string, unknown>[];
  reportTitle: string;
  account: CompanyAccount;
  period: QuarterSelection;
}

// Format clean date
function formatDate(val: unknown): string {
  // One date format on every screen: DD/MM/YYYY, read from any source format.
  const d = dmy(val);
  return d === '—' ? '' : d;
}

function parseAmount(val: unknown): number {
  if (val === null || val === undefined) return 0;
  const clean = String(val).replace(/[^0-9.-]/g, '');
  const num = parseFloat(clean);
  return isNaN(num) ? 0 : num;
}

// Paginated Supabase fetcher — type-safe: table must be a real Supabase table name
async function fetchAllRecords(table: PublicTableName, selectFields = '*') {
  const all: Record<string, unknown>[] = [];
  let from = 0;
  const step = 1000;
  while (true) {
    const { data, error } = await (supabaseService
      .from(table) as ReturnType<typeof supabaseService.from>)
      .select(selectFields)
      .range(from, from + step - 1);
    if (error) {
      console.error(`Error querying ${table}:`, error.message);
      break;
    }
    if (!data || data.length === 0) break;
    all.push(...(data as unknown as Record<string, unknown>[]));
    if (data.length < step) break;
    from += step;
  }
  return all;
}

// In-memory cache for fast interactive queries (5 minute TTL)
let cachedData: {
  incomingIns: Record<string, unknown>[];
  monthlyIns: Record<string, unknown>[];
  payrollRecords: Record<string, unknown>[];
  resignationRecords: Record<string, unknown>[];
  masterEmployees: Record<string, unknown>[];
  importLogs: Record<string, unknown>[];
  /** the card's own value-source layer, keyed by employee id then field */
  effectiveFields: Map<string, Record<string, { value: string | null; sheet: string | null }>>;
  timestamp: number;
} | null = null;

/**
 * The same layer the employee card reads (employee_effective_fields_bulk), one
 * call for the whole account. The report used to take the insurance number, the
 * insurance job and the subscription date from the warad row and the master,
 * while the card had already moved to the source layer — two answers for one
 * field (Hassan, 2026-12-26).
 */
async function loadEffectiveFields(): Promise<Map<string, Record<string, { value: string | null; sheet: string | null }>>> {
  const out = new Map<string, Record<string, { value: string | null; sheet: string | null }>>();
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabaseService as any).rpc('employee_effective_fields_bulk', { p_account_id: null });
    if (error) return out;
    for (const r of (data ?? []) as { employee_id: string; field_name: string; effective_value: string | null; source_sheet: string | null }[]) {
      const bucket = out.get(r.employee_id) ?? {};
      bucket[r.field_name] = { value: r.effective_value, sheet: r.source_sheet };
      out.set(r.employee_id, bucket);
    }
  } catch {
    // A missing layer is not a report failure: the report falls back to the
    // values it read before.
  }
  return out;
}

export function invalidateReportsCache() {
  cachedData = null;
}

async function getCachedRawData() {
  const now = Date.now();
  if (cachedData && now - cachedData.timestamp < 300000) {
    return cachedData;
  }

  const [incomingIns, monthlyIns, payrollRecords, resignationRecords, masterEmployees, importLogs, effectiveFields] = await Promise.all([
    // The current row of each incoming operation (one per process). Counting raw rows
    // counted a status change twice; the status now lives in incoming_status_events
    // (migration 20261215000009) and this view exposes the current one.
    fetchAllRecords('v_incoming_current' as unknown as 'incoming_insurance_records'),
    fetchAllRecords('monthly_insurance_records'),
    fetchAllRecords('monthly_payroll_records'),
    fetchAllRecords('resignation_records'),
    fetchAllRecords('employees_master', 'id, account_id, company_account, employee_code, national_id, employee_name, current_status, current_job_title, current_region, current_department, insurance_number, insurance_status, consolidated_data'),
    fetchAllRecords('import_logs', 'id, account_id'),
    loadEffectiveFields(),
  ]);

  cachedData = {
    incomingIns,
    monthlyIns,
    payrollRecords,
    resignationRecords,
    masterEmployees,
    importLogs,
    effectiveFields,
    timestamp: now,
  };

  return cachedData;
}

export async function generateReportData(
  account: CompanyAccount,
  reportType: ReportType,
  quarter?: QuarterSelection,
  method: CalculationMethod = 'actual',
  targetMonth?: number
): Promise<ReportResult> {
  // The period comes from what was picked, or from today. No fixed year, quarter
  // or month, and the rules come from the settings table, not from this file.
  const period = resolvePeriod({ month: targetMonth, quarter: quarter as never }, new Date());
  quarter = period.quarter as QuarterSelection;
  targetMonth = period.month;
  const rules = await loadReportRules();
  const insWageHeader = `الأجر التأميني (${rules.insuranceWageMin}-${rules.insuranceWageMax})`;
  const minWageHeader = `المرتب الفعلي الشامل (≥ ${rules.minWage})`;

  const { incomingIns, monthlyIns, payrollRecords, resignationRecords, masterEmployees, importLogs, effectiveFields } = await getCachedRawData();

  // A source row's account: the account of its import batch, else its own account
  // column, else the company label it carries when that label names a shown account.
  // A code is only ever looked up inside one account, so this is what makes a code
  // safe to use at all.
  const accountOfImport = new Map<string, number>();
  importLogs.forEach((l) => {
    const aid = asAccountId(l.account_id);
    if (aid !== null) accountOfImport.set(String(l.id), aid);
  });
  const accountOfRow = (r: Record<string, unknown>, label?: string): number | null => {
    const direct = asAccountId(r.account_id);
    if (direct !== null) return direct;
    const viaImport = r.import_id !== null && r.import_id !== undefined ? accountOfImport.get(String(r.import_id)) : undefined;
    if (viaImport !== undefined) return viaImport;
    const shown = visibleAccountOf(label);
    if (shown === 'EG') return 1;
    if (shown === 'MG') return 2;
    return null;
  };

  // One row per person: the national id when there is one, otherwise the code
  // inside its account. A code on its own never merges two accounts' people into
  // one row of the report.
  const personKeyOf = (accountId: number | null, nid: string, code: string, name: string): string | null => {
    if (nid) return `nid:${nid}`;
    if (accountId !== null && code) return `acc:${accountId}:${code}`;
    if (code) return `noacc:${code}:${name}`;
    return name ? `name:${name}` : null;
  };

  // 1. Build Global Reference Maps
  // The national id is the identity key, so its map is global. A code is not an
  // identity: its map is keyed by account + code, and a row with no account can
  // never pick a code entry up.
  // The card's value-source layer, by employee id: what the card shows wins over
  // what the raw row says, so the report and the card never disagree.
  const layerOf = (employeeId: string) => (field: string): string => {
    const row = effectiveFields.get(employeeId)?.[field];
    const v = row?.value == null ? '' : String(row.value).trim();
    return v;
  };
  const globalByNid = new Map<string, Record<string, unknown>>();
  const globalByCode = new Map<string, Record<string, unknown>>();

  incomingIns.forEach((r) => {
    const raw = (r.raw_data as Record<string, string>) || {};
    const nid = (
      (r.national_id as string) ||
      raw['الرقم القومى'] ||
      raw['الرقم القومي'] ||
      raw['القومي'] ||
      ''
    ).trim();
    const code = ((r.employee_code as string) || raw['الكود'] || '').trim();
    const name = ((r.employee_name as string) || raw['الاسم'] || '').trim();
    const job = ((r.job_title as string) || raw['الوظيفه'] || raw['الوظيفة'] || '').trim();
    const insJob = (
      (r.insurance_job_title as string) ||
      raw['الوظيفه في التامينات'] ||
      raw['الوظيفة في التأمينات'] ||
      ''
    ).trim();
    const subDate = formatDate(
      (r.subscription_start_date as string) ||
        raw['تاريخ بدايه الاشتراك'] ||
        raw['تاريخ بداية الاشتراك']
    );
    const insNum = (
      (r.insurance_number as string) ||
      raw['الرقم التاميني'] ||
      raw['الرقم التأميني'] ||
      ''
    ).trim();
    const companyAcc = (
      (r.company_account as string) ||
      raw['الشركه'] ||
      raw['الشركة'] ||
      ''
    ).trim();

    const info = { nid, code, name, job, insJob, subDate, insNum, companyAcc };
    if (nid) globalByNid.set(nid, info);
    const ck = codeKey(accountOfRow(r, companyAcc), code);
    if (ck && !globalByCode.has(ck)) globalByCode.set(ck, info);
  });

  // Resignation Lookup Map
  const resignationMap = new Map<string, Record<string, unknown>>();
  resignationRecords.forEach((r) => {
    const raw = (r.raw_data as Record<string, string>) || {};
    const nid = (
      (r.national_id as string) ||
      raw['الرقم القومى'] ||
      raw['الرقم القومي'] ||
      ''
    ).trim();
    const code = ((r.employee_code as string) || raw['الكود'] || '').trim();
    const resDate = formatDate((r.resignation_date as string) || raw['تاريخ الاستقاله']);
    const lastDay = formatDate((r.last_working_day as string) || raw['اخر يوم عمل']);
    const resType = ((r.resignation_type as string) || raw['نوع الاستقاله'] || '').trim();
    const supplyDate = formatDate((r.supply_date as string) || raw['تاريخ التوريد']);

    const info = { resDate, lastDay, resType, supplyDate };
    if (nid) resignationMap.set(nid, info);
    const resCodeKey = codeKey(accountOfRow(r), code);
    if (resCodeKey) resignationMap.set(resCodeKey, info);
  });

  // Insurance Wages Map: key -> { [month]: wage }
  const insWagesMap = new Map<string, Record<number, number>>();
  monthlyIns.forEach((r) => {
    const raw = (r.raw_data as Record<string, string>) || {};
    const nid = (
      (r.national_id as string) ||
      raw['القومي'] ||
      raw['الرقم القومي'] ||
      ''
    ).trim();
    const code = ((r.employee_code as string) || raw['الكود'] || '').trim();
    const month = Number(r.period_month);
    const wage = parseAmount(raw['الاجر التاميني'] || raw['الاجر التامينى'] || 0);

    const keys = [nid].filter(Boolean);
    keys.forEach((k) => {
      if (!insWagesMap.has(k)) insWagesMap.set(k, {});
      insWagesMap.get(k)![month] = wage;
    });
    // A code belongs to one account: its key says so.
    const wageCodeKey = codeKey(accountOfRow(r), code);
    if (wageCodeKey) {
      if (!insWagesMap.has(wageCodeKey)) insWagesMap.set(wageCodeKey, {});
      insWagesMap.get(wageCodeKey)![month] = wage;
    }
  });

  // Payroll Aggregation Map
  interface EmpRecord {
    code: string;
    nid: string;
    name: string;
    jobTitle: string;
    department: string;
    region: string;
    companyAcc: string;
    /** the account the person's row belongs to: what a code is scoped by */
    accountId: number | null;
    salariesByMonth: Record<number, number>;
    attendanceByMonth: Record<number, number>;
  }

  const employeesMap = new Map<string, EmpRecord>();

  // If user selected m.g or ALL, include all employees from incoming insurance
  incomingIns.forEach((r) => {
    const raw = (r.raw_data as Record<string, string>) || {};
    const nid = (
      (r.national_id as string) ||
      raw['الرقم القومى'] ||
      raw['الرقم القومي'] ||
      ''
    ).trim();
    const code = ((r.employee_code as string) || raw['الكود'] || '').trim();
    const companyAcc = (
      (r.company_account as string) ||
      raw['الشركه'] ||
      raw['الشركة'] ||
      ''
    ).trim();

    if (account !== 'ALL') {
      const matchAcc =
        account === 'E.G'
          ? companyAcc.toUpperCase() === 'E.G'
          : companyAcc.toLowerCase() === 'm.g';
      if (!matchAcc) return;
    }

    const accountId = accountOfRow(r, companyAcc);
    const key = personKeyOf(accountId, nid, code, ((r.employee_name as string) || raw['الاسم'] || '').trim());
    if (!key) return;

    if (!employeesMap.has(key)) {
      employeesMap.set(key, {
        code,
        nid,
        name: ((r.employee_name as string) || raw['الاسم'] || '').trim(),
        jobTitle: ((r.job_title as string) || raw['الوظيفه'] || '').trim(),
        department: '',
        region: '',
        companyAcc,
        accountId,
        salariesByMonth: {},
        attendanceByMonth: {},
      });
    }
  });

  // Also bridge employees from employees_master so Smart-Imported employees appear in reports
  masterEmployees.forEach((emp) => {
    const raw = (emp.consolidated_data as Record<string, string>) || {};
    const nid = ((emp.national_id as string) || raw['الرقم القومى'] || raw['الرقم القومي'] || '').trim();
    const code = ((emp.employee_code as string) || raw['الكود'] || '').trim();
    const name = ((emp.employee_name as string) || raw['الاسم'] || '').trim();
    const companyAcc = ((emp.company_account as string) || '').trim();

    if (account !== 'ALL') {
      const matchAcc =
        account === 'E.G'
          ? companyAcc.toUpperCase() === 'E.G'
          : companyAcc.toLowerCase() === 'm.g';
      if (!matchAcc) return;
    }

    const accountId = accountOfRow(emp, companyAcc);
    const key = personKeyOf(accountId, nid, code, name);
    if (!key) return;

    if (!employeesMap.has(key)) {
      employeesMap.set(key, {
        code,
        nid,
        name,
        jobTitle: (emp.current_job_title as string) || raw['الوظيفه'] || raw['الوظيفة'] || '',
        department: (emp.current_department as string) || raw['الاداره'] || raw['الإدارة'] || '',
        region: (emp.current_region as string) || raw['المنطقه'] || raw['المنطقة'] || '',
        companyAcc,
        accountId,
        salariesByMonth: {},
        attendanceByMonth: {},
      });
    }

    const empRecord = employeesMap.get(key)!;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ledger = (raw.financial_ledger as unknown as Record<string, any>) || {};
    const salLedger = ledger.salaries_by_month || {};
    const attLedger = ledger.attendance_by_month || {};
    const insLedger = ledger.ins_wages_by_month || {};

    for (let m = 1; m <= 12; m++) {
      const sVal = salLedger[String(m)] || parseAmount(raw[`مرتب شهر ${m}`] || raw[`مرتب شهر ${m}`] || raw[`شهر ${m}`]);
      if (sVal > 0 && !empRecord.salariesByMonth[m]) {
        empRecord.salariesByMonth[m] = sVal;
      }
      const aVal = attLedger[String(m)] || parseAmount(raw[`ايام شهر ${m}`] || raw[`أيام شهر ${m}`]);
      if (aVal > 0 && !empRecord.attendanceByMonth[m]) {
        empRecord.attendanceByMonth[m] = aVal;
      }
      const iVal = insLedger[String(m)] || parseAmount(raw[`تأمينات شهر ${m}`] || raw[`تامين شهر ${m}`]);
      if (iVal > 0) {
        if (nid) {
          if (!insWagesMap.has(nid)) insWagesMap.set(nid, {});
          insWagesMap.get(nid)![m] = iVal;
        }
        const ledgerCodeKey = codeKey(accountId, code);
        if (ledgerCodeKey) {
          if (!insWagesMap.has(ledgerCodeKey)) insWagesMap.set(ledgerCodeKey, {});
          insWagesMap.get(ledgerCodeKey)![m] = iVal;
        }
      }
    }

    if (nid && !globalByNid.has(nid)) {
      globalByNid.set(nid, {
        nid,
        code,
        name,
        job: (emp.current_job_title as string) || '',
        insJob: layerOf(String(emp.id))('insurance_job_title') || raw['الوظيفه في التامينات'] || '',
        subDate: layerOf(String(emp.id))('insurance_start_date') || raw['تاريخ بدايه الاشتراك'] || '',
        insNum: layerOf(String(emp.id))('insurance_number') || (emp.insurance_number as string) || raw['الرقم التاميني'] || '',
        companyAcc,
      });
    }
    const masterCodeKey = codeKey(accountId, code);
    if (masterCodeKey && !globalByCode.has(masterCodeKey)) {
      globalByCode.set(masterCodeKey, {
        nid,
        code,
        name,
        job: (emp.current_job_title as string) || '',
        insJob: layerOf(String(emp.id))('insurance_job_title') || raw['الوظيفه في التامينات'] || '',
        subDate: layerOf(String(emp.id))('insurance_start_date') || raw['تاريخ بدايه الاشتراك'] || '',
        insNum: layerOf(String(emp.id))('insurance_number') || (emp.insurance_number as string) || raw['الرقم التاميني'] || '',
        companyAcc,
      });
    }
  });

  // Helper lookups
  const getGlobal = (n?: string, c?: string, a?: number | null): Record<string, unknown> => {
    const ck = codeKey(a ?? null, c);
    return (n ? globalByNid.get(n) : undefined) || (ck ? globalByCode.get(ck) : undefined) || {};
  };

  const getInsWages = (n?: string, c?: string, a?: number | null): Record<number, number> => {
    const ck = codeKey(a ?? null, c);
    return (n ? insWagesMap.get(n) : undefined) || (ck ? insWagesMap.get(ck) : undefined) || {};
  };

  const getResignation = (n?: string, c?: string, a?: number | null): Record<string, unknown> | undefined => {
    const ck = codeKey(a ?? null, c);
    return (n ? resignationMap.get(n) : undefined) || (ck ? resignationMap.get(ck) : undefined);
  };

  // Populate payroll records
  payrollRecords.forEach((r) => {
    const raw = (r.raw_data as Record<string, string>) || {};
    let nid = (
      (r.national_id as string) ||
      raw['الرقم القومي'] ||
      raw['القومي'] ||
      ''
    ).trim();
    let code = ((r.employee_code as string) || raw['الكود'] || '').trim();
    let name = ((r.employee_name as string) || raw['الاسم'] || '').trim();

    const rowAccountId = accountOfRow(r);
    const g = getGlobal(nid, code, rowAccountId);
    if (g && Object.keys(g).length > 0) {
      if (!nid && g.nid) nid = g.nid as string;
      if (!code && g.code) code = g.code as string;
      if (!name && g.name) name = g.name as string;
    }

    const companyAcc = (g.companyAcc as string) || '';

    if (account !== 'ALL') {
      const matchAcc =
        account === 'E.G'
          ? companyAcc.toUpperCase() === 'E.G'
          : companyAcc.toLowerCase() === 'm.g';
      if (!matchAcc) return;
    }

    const accountId = rowAccountId;
    const key = personKeyOf(accountId, nid, code, name);
    if (!key) return;

    const month = Number(r.period_month);
    const salary = parseAmount(
      raw['الراتب'] || raw['اجمالي المستحق'] || raw['صافى التحويل'] || 0
    );
    const attendance = parseAmount(raw['عدد ايام الحضور'] || 0);

    if (!employeesMap.has(key)) {
      employeesMap.set(key, {
        code,
        nid,
        name,
        jobTitle: ((r.job_title as string) || raw['الوظيفة نهائي'] || '').trim(),
        department: ((r.department as string) || raw['الادارة نهائي'] || '').trim(),
        region: ((r.region as string) || raw['المنطقة نهائي'] || '').trim(),
        companyAcc,
        accountId,
        salariesByMonth: {},
        attendanceByMonth: {},
      });
    }

    const emp = employeesMap.get(key)!;
    if (!emp.code && code) emp.code = code;
    if (!emp.nid && nid) emp.nid = nid;
    if (!emp.name && name) emp.name = name;
    if (!emp.jobTitle && (r.job_title || raw['الوظيفة نهائي'])) {
      emp.jobTitle = ((r.job_title as string) || raw['الوظيفة نهائي']).trim();
    }
    if (!emp.department && (r.department || raw['الادارة نهائي'])) {
      emp.department = ((r.department as string) || raw['الادارة نهائي']).trim();
    }
    if (!emp.region && (r.region || raw['المنطقة نهائي'])) {
      emp.region = ((r.region as string) || raw['المنطقة نهائي']).trim();
    }

    if (salary > 0 || !emp.salariesByMonth[month]) {
      emp.salariesByMonth[month] = salary;
    }
    if (attendance > 0) {
      emp.attendanceByMonth[month] = attendance;
    }
  });

  // Sort employees: Active in target period first, then numeric code
  const targetMonths =
    quarter === 'Q1'
      ? [1, 2, 3]
      : quarter === 'Q2'
      ? [4, 5, 6]
      : quarter === 'Q3'
      ? [7, 8, 9]
      : quarter === 'Q4'
      ? [10, 11, 12]
      : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

  const empList = Array.from(employeesMap.values()).sort((a, b) => {
    const hasA = targetMonths.some((m) => (a.salariesByMonth[m] || 0) > 0) ? 1 : 0;
    const hasB = targetMonths.some((m) => (b.salariesByMonth[m] || 0) > 0) ? 1 : 0;
    if (hasA !== hasB) return hasB - hasA;

    const numA = parseInt(a.code, 10);
    const numB = parseInt(b.code, 10);
    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
    return (a.code || '').localeCompare(b.code || '');
  });

  // Summary Metrics Accumulator
  let totalPayroll = 0;
  let totalEmployerInsurance = 0;
  let minWageComplianceCount = 0;
  let warningsCount = 0;
  let activeInPeriodCount = 0;
  let sumAvgWages = 0;

  const rows: Record<string, unknown>[] = [];
  let columns: ReportColumn[] = [];
  let reportTitle = '';

  // Process rows according to reportType
  if (reportType === 'hr_letter') {
    reportTitle = `تقرير HR Letter ومتوسطات الأجور - ${quarter} (${account === 'ALL' ? 'جميع الشركات' : account})`;
    columns = [
      { key: 'code', label: 'الكود', width: 10 },
      { key: 'name', label: 'الاسم', width: 34 },
      { key: 'nid', label: 'الرقم القومى', width: 18 },
      { key: 'jobTitle', label: 'الوظيفه', width: 22 },
      { key: 'insJobTitle', label: 'الوظيفه في التامينات', width: 24 },
      { key: 'subStartDate', label: 'تاريخ بدايه الاشتراك', width: 18 },
      { key: 'insWage', label: 'الاجر التامينى', width: 15 },
      { key: 'avgQ1', label: 'متوسط Q1', width: 14 },
      { key: 'avgQ2', label: 'متوسط Q2', width: 14 },
      { key: 'avgQ3', label: 'متوسط Q3', width: 14 },
      { key: 'avgQ4', label: 'متوسط Q4', width: 14 },
      { key: 'targetAvg', label: `متوسط الفترة (${quarter})`, width: 18 },
      { key: 'workedMonthsInQuarter', label: 'عدد أشهر العمل (الربع المحدد)', width: 22 },
      { key: 'notes', label: 'ملاحظات الفترة', width: 22 },
    ];

    empList.forEach((emp) => {
      const g = getGlobal(emp.nid, emp.code, emp.accountId);
      const insJobTitle = (g.insJob as string) || '';
      const subStartDate = (g.subDate as string) || '';

      const insWages = getInsWages(emp.nid, emp.code, emp.accountId);
      
      // Dynamic Insurance Wage resolution for the period:
      let insWage = 0;
      for (let i = targetMonths.length - 1; i >= 0; i--) {
        const m = targetMonths[i];
        if (insWages[m]) { insWage = insWages[m]; break; }
      }
      if (!insWage) {
        for (let m = 12; m >= 1; m--) {
          if (insWages[m]) { insWage = insWages[m]; break; }
        }
      }
      if (!insWage) {
        insWage = parseAmount(g.insSalary || (g.raw as Record<string, unknown>)?.['الاجر التاميني'] || 0);
      }

      // Quarterly averages
      const calcQuarterAvg = (months: number[]) => {
        const sals = months
          .map((m) => emp.salariesByMonth[m])
          .filter((s) => s !== undefined && s > 0);
        if (sals.length === 0) return '';
        const sum = sals.reduce((acc, v) => acc + v, 0);
        return Math.round(method === 'divided_by_3' ? sum / 3 : sum / sals.length);
      };

      const q1 = calcQuarterAvg([1, 2, 3]);
      const q2 = calcQuarterAvg([4, 5, 6]);
      const q3 = calcQuarterAvg([7, 8, 9]);
      const q4 = calcQuarterAvg([10, 11, 12]);

      // Target period check
      const currentTargetSals = targetMonths
        .map((m) => emp.salariesByMonth[m])
        .filter((s) => s !== undefined && s > 0);
      const workedMonthsCount = currentTargetSals.length;
      const activeInTarget = workedMonthsCount > 0;

      // Pick the correct quarter average based on selected quarter
      const targetQuarterAvg =
        quarter === 'Q1' ? q1
        : quarter === 'Q2' ? q2
        : quarter === 'Q3' ? q3
        : quarter === 'Q4' ? q4
        : calcQuarterAvg([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

      if (activeInTarget) {
        activeInPeriodCount++;
        const numericAvg = typeof targetQuarterAvg === 'number' ? targetQuarterAvg : 0;
        sumAvgWages += numericAvg;
        totalPayroll += currentTargetSals.reduce((a, b) => a + b, 0);
        if (numericAvg >= rules.minWage) minWageComplianceCount++;
        else warningsCount++;
      }

      totalEmployerInsurance += insWage * rules.employerShare;

      // Human-readable worked months label
      const workedMonthsLabel =
        workedMonthsCount === 3
          ? `3 أشهر (${targetMonths.join('، ')})`
          : workedMonthsCount === 2
          ? `شهران (متوسط شهرين) - ${targetMonths.filter((m) => (emp.salariesByMonth[m] || 0) > 0).join('، ')}`
          : workedMonthsCount === 1
          ? `شهر واحد فقط - شهر ${targetMonths.filter((m) => (emp.salariesByMonth[m] || 0) > 0)[0]}`
          : 'غير نشط';

      let note = '';
      if (workedMonthsCount === 2) note = 'متوسط شهرين عمل';
      else if (workedMonthsCount === 1) note = 'شهر عمل واحد';
      else if (workedMonthsCount === 0) note = 'غير نشط في الفترة';

      rows.push({
        code: emp.code,
        name: emp.name,
        nid: emp.nid,
        jobTitle: emp.jobTitle || (g.job as string) || '',
        insJobTitle,
        subStartDate,
        insWage: insWage || '',
        avgQ1: q1,
        avgQ2: q2,
        avgQ3: q3,
        avgQ4: q4,
        targetAvg: targetQuarterAvg,
        workedMonthsInQuarter: workedMonthsLabel,
        notes: note,
      });
    });
  } else if (reportType === 'insurance_invoice') {
    const monthNum = targetMonth || (quarter === 'Q1' ? 3 : quarter === 'Q2' ? 6 : quarter === 'Q3' ? 9 : 10);
    const monthNames: Record<number, string> = {
      1: 'يناير', 2: 'فبراير', 3: 'مارس', 4: 'أبريل', 5: 'مايو', 6: 'يونيو',
      7: 'يوليو', 8: 'أغسطس', 9: 'سبتمبر', 10: 'أكتوبر', 11: 'نوفمبر', 12: 'ديسمبر'
    };
    const monthName = monthNames[monthNum] || `شهر ${monthNum}`;

    const currentMonthIns = monthlyIns.filter((r) => Number(r.period_month) === monthNum);
    const hasInsuranceSheet = currentMonthIns.length > 0;

    columns = [
      { key: 'code', label: 'الكود', width: 12 },
      { key: 'name', label: 'الاسم', width: 34 },
      { key: 'nid', label: 'الرقم القومي', width: 20 },
      { key: 'jobTitle', label: 'الوظيفة', width: 22 },
      { key: 'region', label: 'المنطقة', width: 18 },
      { key: 'department', label: 'الإدارة', width: 20 },
      { key: 'insNumber', label: 'الرقم التأميني', width: 16 },
      { key: 'insWage', label: 'الأجر التأميني', width: 18 },
      { key: 'employerContribution', label: 'حصة صاحب العمل', width: 18 },
      { key: 'workerContribution', label: 'حصة العامل', width: 18 },
      { key: 'totalContribution', label: 'الاجمالي', width: 18 },
    ];

    if (hasInsuranceSheet) {
      reportTitle = `الفاتورة التأمينية والمطالبة الرسمية - ${monthName} ${period.year} (${account === 'ALL' ? 'جميع الشركات' : account})`;

      const monthInsMap = new Map<string, Record<string, unknown>>();
      currentMonthIns.forEach((r) => {
        const raw = (r.raw_data as Record<string, string>) || {};
        const nid = ((r.national_id as string) || raw['القومي'] || raw['الرقم القومي'] || '').trim();
        const code = ((r.employee_code as string) || raw['الكود'] || '').trim();
        if (nid) monthInsMap.set(nid, r);
        if (code) monthInsMap.set(code, r);
      });

      empList.forEach((emp) => {
        const insRec = (emp.nid ? monthInsMap.get(emp.nid) : undefined) || (emp.code ? monthInsMap.get(emp.code) : undefined);
        const rawIns = insRec ? ((insRec.raw_data as Record<string, string>) || {}) : null;

        const g = getGlobal(emp.nid, emp.code, emp.accountId);
        // Field names come from the shared import mapping, so a sheet whose header is
        // written differently (الأجر الشهرى التأميني and the like) still reads its wage.
        const insNumber = String(readFieldValue(rawIns, 'insurance_number') ?? '') || (g.insNum as string) || '0';

        const insWage = readNumberField(rawIns, 'insured_wage') ?? 0;
        const employer1875 = readNumberField(rawIns, 'employer_share') ?? Math.round(insWage * rules.employerShare * 100) / 100;
        const worker11 = readNumberField(rawIns, 'employee_share') ?? Math.round(insWage * rules.employeeShare * 100) / 100;
        const total2975 = readNumberField(rawIns, 'total_contribution') ?? readNumberField(rawIns, 'gross_total') ?? Math.round((worker11 + employer1875) * 100) / 100;

        const salaryInMonth = emp.salariesByMonth[monthNum] || 0;

        if (rawIns && salaryInMonth > 0) {
          activeInPeriodCount++;
          minWageComplianceCount++;
        } else if (rawIns && salaryInMonth === 0) {
          warningsCount++;
        } else if (!rawIns && salaryInMonth > 0) {
          warningsCount++;
        } else {
          return;
        }

        totalPayroll += salaryInMonth;
        totalEmployerInsurance += employer1875;
        sumAvgWages += insWage;

        rows.push({
          code: emp.code,
          name: emp.name,
          nid: emp.nid,
          jobTitle: String(readFieldValue(rawIns, 'job_title') ?? '') || emp.jobTitle || (g.job as string) || '',
          region: String(readFieldValue(rawIns, 'region') ?? '') || emp.region || '',
          department: String(readFieldValue(rawIns, 'department') ?? '') || emp.department || '',
          insNumber,
          insWage: Number(insWage).toFixed(2),
          employerContribution: Number(employer1875).toFixed(2),
          workerContribution: Number(worker11).toFixed(2),
          totalContribution: Number(total2975).toFixed(2),
        });
      });
    } else {
      reportTitle = `الفاتورة التأمينية لشهر ${monthName} ${period.year} (${account}) - تنبيه: ورقة التأمينات لم يُرفع بعد`;

      empList.forEach((emp) => {
        const salaryInMonth = emp.salariesByMonth[monthNum] || 0;
        if (salaryInMonth > 0) {
          const g = getGlobal(emp.nid, emp.code, emp.accountId);
          warningsCount++;
          totalPayroll += salaryInMonth;

          const insWages = getInsWages(emp.nid, emp.code, emp.accountId);
          let insWage = insWages[monthNum] || 0;
          if (!insWage) {
            for (let m = 12; m >= 1; m--) {
              if (insWages[m]) { insWage = insWages[m]; break; }
            }
          }
          if (!insWage) {
            insWage = parseAmount(g.insSalary || (g.raw as Record<string, unknown>)?.['الاجر التاميني'] || 0);
          }
          const employer1875 = Math.round(insWage * rules.employerShare * 100) / 100;
          const worker11 = Math.round(insWage * rules.employeeShare * 100) / 100;
          const total2975 = Math.round((worker11 + employer1875) * 100) / 100;

          rows.push({
            code: emp.code,
            name: emp.name,
            nid: emp.nid,
            jobTitle: emp.jobTitle || (g.job as string) || '',
            region: emp.region || '',
            department: emp.department || '',
            insNumber: (g.insNum as string) || '0',
            insWage: Number(insWage).toFixed(2),
            employerContribution: Number(employer1875).toFixed(2),
            workerContribution: Number(worker11).toFixed(2),
            totalContribution: Number(total2975).toFixed(2),
          });
        }
      });
    }
  } else if (reportType === 'compliance_2026') {
    reportTitle = `تقرير المطابقة القانونية والتأمينية لعام ${period.year} - ${account}`;
    columns = [
      { key: 'code', label: 'الكود', width: 10 },
      { key: 'name', label: 'الاسم', width: 34 },
      { key: 'nid', label: 'الرقم القومى', width: 18 },
      { key: 'jobTitle', label: 'الوظيفة الفعلية', width: 22 },
      { key: 'insJobTitle', label: 'الوظيفة في التأمينات', width: 22 },
      { key: 'actualWage', label: 'متوسط المرتب الفعلي', width: 18 },
      { key: 'insWage', label: 'الأجر التأميني', width: 15 },
      { key: 'workerContribution', label: 'حصة العامل (11%)', width: 16 },
      { key: 'employerContribution', label: 'حصة الشركة (18.75%)', width: 18 },
      { key: 'minWageStatus', label: 'الحد الأدنى (7,000 ج.م)', width: 20 },
      { key: 'insBoundsStatus', label: 'حدود التأمينات (2,700-16,700)', width: 24 },
      { key: 'jobMatchStatus', label: 'تطابق المسمى', width: 18 },
    ];

    empList.forEach((emp) => {
      const g = getGlobal(emp.nid, emp.code, emp.accountId);
      const insWages = getInsWages(emp.nid, emp.code, emp.accountId);
      let insWage = 0;
      for (let i = targetMonths.length - 1; i >= 0; i--) {
        const m = targetMonths[i];
        if (insWages[m]) { insWage = insWages[m]; break; }
      }
      if (!insWage) {
        for (let m = 12; m >= 1; m--) {
          if (insWages[m]) { insWage = insWages[m]; break; }
        }
      }
      if (!insWage) {
        insWage = parseAmount(g.insSalary || (g.raw as Record<string, unknown>)?.['الاجر التاميني'] || 0);
      }

      const currentTargetSals = targetMonths
        .map((m) => emp.salariesByMonth[m])
        .filter((s) => s !== undefined && s > 0);
      const actualWage =
        currentTargetSals.length > 0
          ? Math.round(
              currentTargetSals.reduce((a, b) => a + b, 0) /
                currentTargetSals.length
            )
          : 0;

      if (actualWage > 0) activeInPeriodCount++;
      sumAvgWages += actualWage;
      totalPayroll += actualWage;

      const worker11 = Math.round(insWage * rules.employeeShare * 100) / 100;
      const employer1875 = Math.round(insWage * rules.employerShare * 100) / 100;
      totalEmployerInsurance += employer1875;

      const minWageCompliant = actualWage >= rules.minWage;
      if (minWageCompliant && actualWage > 0) minWageComplianceCount++;
      else if (actualWage > 0) warningsCount++;

      const insWithinBounds =
        insWage >= rules.insuranceWageMin && insWage <= rules.insuranceWageMax;
      const jobMatches =
        !g.insJob ||
        !emp.jobTitle ||
        (emp.jobTitle as string).toLowerCase().includes((g.insJob as string).toLowerCase());

      rows.push({
        code: emp.code,
        name: emp.name,
        nid: emp.nid,
        jobTitle: emp.jobTitle || (g.job as string) || '',
        insJobTitle: (g.insJob as string) || '',
        actualWage: actualWage || '',
        insWage: insWage || '',
        workerContribution: worker11 || '',
        employerContribution: employer1875 || '',
        minWageStatus:
          actualWage === 0
            ? 'غير مسجل مرتب'
            : minWageCompliant
            ? 'مطابق (≥ 7,000)'
            : 'أقل من الحد الأدنى',
        insBoundsStatus:
          insWage === 0
            ? 'غير مؤمن'
            : insWithinBounds
            ? 'ضمن الحدود القانونية'
            : `خارج حدود ${period.year}`,
        jobMatchStatus: jobMatches ? 'متطابق' : 'اختلاف مسمى',
      });
    });
  } else if (reportType === 'tcoe_costs') {
    reportTitle = `تقرير التكلفة الشاملة للعمالة (TCOE) والموازنة - ${account}`;
    columns = [
      { key: 'code', label: 'الكود', width: 10 },
      { key: 'name', label: 'الاسم', width: 34 },
      { key: 'nid', label: 'الرقم القومى', width: 18 },
      { key: 'department', label: 'الإدارة', width: 22 },
      { key: 'region', label: 'المنطقة', width: 18 },
      { key: 'jobTitle', label: 'الوظيفة', width: 20 },
      { key: 'netSalary', label: 'المرتب الفعلي', width: 16 },
      { key: 'employerIns', label: 'حصة الشركة في التأمين (18.75%)', width: 24 },
      { key: 'totalEmploymentCost', label: 'إجمالي تكلفة الموظف شهرياً', width: 24 },
    ];

    empList.forEach((emp) => {
      const g = getGlobal(emp.nid, emp.code, emp.accountId);
      const insWages = getInsWages(emp.nid, emp.code, emp.accountId);
      let insWage = 0;
      for (let i = targetMonths.length - 1; i >= 0; i--) {
        const m = targetMonths[i];
        if (insWages[m]) { insWage = insWages[m]; break; }
      }
      if (!insWage) {
        for (let m = 12; m >= 1; m--) {
          if (insWages[m]) { insWage = insWages[m]; break; }
        }
      }
      if (!insWage) {
        insWage = parseAmount(g.insSalary || (g.raw as Record<string, unknown>)?.['الاجر التاميني'] || 0);
      }

      const currentTargetSals = targetMonths
        .map((m) => emp.salariesByMonth[m])
        .filter((s) => s !== undefined && s > 0);
      const actualWage =
        currentTargetSals.length > 0
          ? Math.round(
              currentTargetSals.reduce((a, b) => a + b, 0) /
                currentTargetSals.length
            )
          : 0;

      if (actualWage > 0) activeInPeriodCount++;
      const employerIns = Math.round(insWage * rules.employerShare * 100) / 100;
      const totalCost = actualWage + employerIns;

      totalPayroll += actualWage;
      totalEmployerInsurance += employerIns;
      sumAvgWages += actualWage;

      rows.push({
        code: emp.code,
        name: emp.name,
        nid: emp.nid,
        department: emp.department,
        region: emp.region,
        jobTitle: emp.jobTitle,
        netSalary: actualWage || 0,
        employerIns,
        totalEmploymentCost: totalCost,
      });
    });
  } else if (reportType === 'resignation_audit') {
    reportTitle = `تقرير الاستقالات وحركة العمالة وتوريد التأمينات - ${account}`;
    columns = [
      { key: 'code', label: 'الكود', width: 10 },
      { key: 'name', label: 'الاسم', width: 34 },
      { key: 'nid', label: 'الرقم القومى', width: 18 },
      { key: 'resDate', label: 'تاريخ الاستقالة', width: 18 },
      { key: 'lastDay', label: 'آخر يوم عمل', width: 18 },
      { key: 'resType', label: 'نوع الاستقالة', width: 18 },
      { key: 'supplyDate', label: 'تاريخ توريد س٦', width: 20 },
      { key: 'postResignPayrollCheck', label: 'مطابقة صرف المرتب بعد الاستقالة', width: 28 },
    ];

    empList.forEach((emp) => {
      const res = getResignation(emp.nid, emp.code, emp.accountId);

      if (res || Object.keys(emp.salariesByMonth).length > 0) {
        const lastDay = res ? (res.lastDay as string) : '';
        let postPayrollCheck = 'سليم';
        if (lastDay) {
          const lastMonth = new Date(lastDay).getMonth() + 1;
          const subsequentSal = Object.entries(emp.salariesByMonth).find(
            ([m, val]) => Number(m) > lastMonth && val > 0
          );
          if (subsequentSal) {
            postPayrollCheck = `تم صرف مرتب في شهر ${subsequentSal[0]}`;
            warningsCount++;
          }
        }

        if (res) {
          rows.push({
            code: emp.code,
            name: emp.name,
            nid: emp.nid,
            resDate: res.resDate || '',
            lastDay: res.lastDay || '',
            resType: res.resType || '',
            supplyDate: res.supplyDate || '',
            postResignPayrollCheck: postPayrollCheck,
          });
        }
      }
    });
  } else {
    // comprehensive_master
    reportTitle = `كشف البيانات الشامل للموظفين والرواتب - ${quarter} (${account === 'ALL' ? 'جميع الشركات' : account})`;
    
    // Dynamic month columns matching targetMonths
    const monthCols: ReportColumn[] = targetMonths.map((m) => ({
      key: `s${m}`,
      label: `مرتب شهر ${m}`,
      width: 14,
    }));

    columns = [
      { key: 'code', label: 'الكود', width: 10 },
      { key: 'name', label: 'الاسم', width: 34 },
      { key: 'nid', label: 'الرقم القومى', width: 18 },
      { key: 'companyAcc', label: 'الشركة', width: 16 },
      { key: 'department', label: 'الإدارة', width: 20 },
      { key: 'region', label: 'المنطقة', width: 16 },
      { key: 'jobTitle', label: 'الوظيفة', width: 20 },
      { key: 'insJobTitle', label: 'الوظيفة بالتأمينات', width: 20 },
      { key: 'subStartDate', label: 'بداية الاشتراك', width: 16 },
      { key: 'insWage', label: 'الأجر التأميني', width: 14 },
      ...monthCols,
      { key: 'periodAvg', label: `متوسط الفترة (${quarter} - HR)`, width: 18 },
      { key: 'accountingAvg', label: `متوسط المحاسبة (÷${targetMonths.length})`, width: 18 },
      { key: 'status', label: 'حالة الفترة', width: 22 },
    ];

    empList.forEach((emp) => {
      const g = getGlobal(emp.nid, emp.code, emp.accountId);
      const insWages = getInsWages(emp.nid, emp.code, emp.accountId);

      let insWage = 0;
      for (let i = targetMonths.length - 1; i >= 0; i--) {
        const m = targetMonths[i];
        if (insWages[m]) { insWage = insWages[m]; break; }
      }
      if (!insWage) {
        for (let m = 12; m >= 1; m--) {
          if (insWages[m]) { insWage = insWages[m]; break; }
        }
      }
      if (!insWage) {
        insWage = parseAmount(g.insSalary || (g.raw as Record<string, unknown>)?.['الاجر التاميني'] || 0);
      }

      // Dynamic salary per target month
      const rowMonths: Record<string, unknown> = {};
      let totalPeriodSal = 0;
      let workedInPeriod = 0;

      targetMonths.forEach((m) => {
        const sal = emp.salariesByMonth[m] || 0;
        rowMonths[`s${m}`] = sal > 0 ? sal : '';
        if (sal > 0) {
          totalPeriodSal += sal;
          workedInPeriod++;
        }
      });

      const hrAvg = workedInPeriod > 0 ? Math.round(totalPeriodSal / workedInPeriod) : '';
      const accAvg = workedInPeriod > 0 ? Math.round(totalPeriodSal / targetMonths.length) : '';

      if (workedInPeriod > 0) activeInPeriodCount++;

      rows.push({
        code: emp.code,
        name: emp.name,
        nid: emp.nid,
        companyAcc: emp.companyAcc,
        department: emp.department,
        region: emp.region,
        jobTitle: emp.jobTitle || (g.job as string) || '',
        insJobTitle: (g.insJob as string) || '',
        subStartDate: (g.subDate as string) || '',
        insWage: insWage || '',
        ...rowMonths,
        periodAvg: hrAvg,
        accountingAvg: accAvg,
        status:
          workedInPeriod === targetMonths.length
            ? `كامل (${workedInPeriod} أشهر)`
            : workedInPeriod > 0
            ? `متوسط ${workedInPeriod} أشهر`
            : `غير مسجل في ${quarter}`,
      });
    });
  }

  const finalAvg =
    activeInPeriodCount > 0 ? Math.round(sumAvgWages / activeInPeriodCount) : 0;

  // 1. Build Grand Summary Row (صف مجاميع الحسابات في نهاية الشيت كالمعتمد في الشيتات القديمة)
  const summaryRow: Record<string, unknown> = {};

  if (reportType === 'insurance_invoice') {
    let sumInsWage = 0;
    let sumEmployer = 0;
    let sumWorker = 0;
    let sumTotal = 0;

    rows.forEach((r) => {
      sumInsWage += parseAmount(r.insWage);
      sumEmployer += parseAmount(r.employerContribution);
      sumWorker += parseAmount(r.workerContribution);
      sumTotal += parseAmount(r.totalContribution);
    });

    // Exact structure of previous standard sheet:
    // First 7 columns empty, then sums of wages, employer, worker, and total
    summaryRow['code'] = '';
    summaryRow['name'] = '';
    summaryRow['nid'] = '';
    summaryRow['jobTitle'] = '';
    summaryRow['region'] = '';
    summaryRow['department'] = '';
    summaryRow['insNumber'] = '';
    summaryRow['insWage'] = sumInsWage.toFixed(2);
    summaryRow['employerContribution'] = sumEmployer.toFixed(2);
    summaryRow['workerContribution'] = sumWorker.toFixed(2);
    summaryRow['totalContribution'] = sumTotal.toFixed(2);
  } else {
    columns.forEach((col) => {
      if (['code', 'name', 'nid', 'jobTitle', 'insJobTitle', 'department', 'region', 'subStartDate'].includes(col.key)) {
        summaryRow[col.key] = '';
        return;
      }
      let sum = 0;
      let hasNumeric = false;
      rows.forEach((r) => {
        const v = r[col.key];
        if (typeof v === 'number') {
          sum += v;
          hasNumeric = true;
        } else if (typeof v === 'string') {
          const parsed = parseFloat(v.replace(/[^0-9.-]/g, ''));
          if (!isNaN(parsed)) {
            sum += parsed;
            hasNumeric = true;
          }
        }
      });

      if (hasNumeric) {
        summaryRow[col.key] = col.key.toLowerCase().includes('avg') ? Math.round(finalAvg).toFixed(2) : sum.toFixed(2);
      } else {
        summaryRow[col.key] = '';
      }
    });
  }

    const departmentSummary: DepartmentSummaryItem[] = [];

  // 3. Build Previous Month Comparison (تقرير مقارنة الفاتورة التأمينية بالشهر السابق ورصد التغيرات)
  let monthComparison: MonthComparisonSummary | undefined = undefined;

  if (reportType === 'insurance_invoice') {
    const monthNum = targetMonth || (quarter === 'Q1' ? 3 : quarter === 'Q2' ? 6 : quarter === 'Q3' ? 9 : 10);
    const monthNames: Record<number, string> = {
      1: 'يناير', 2: 'فبراير', 3: 'مارس', 4: 'أبريل', 5: 'مايو', 6: 'يونيو',
      7: 'يوليو', 8: 'أغسطس', 9: 'سبتمبر', 10: 'أكتوبر', 11: 'نوفمبر', 12: 'ديسمبر'
    };
    const prevMonthNum = monthNum > 1 ? monthNum - 1 : 12;
    const currentMonthName = monthNames[monthNum] || `شهر ${monthNum}`;
    const previousMonthName = monthNames[prevMonthNum] || `شهر ${prevMonthNum}`;

    const prevMonthIns = monthlyIns.filter((r) => Number(r.period_month) === prevMonthNum);
    const hasPreviousData = prevMonthIns.length > 0;

    let prevInsWage = 0;
    let prevEmployer1875 = 0;
    let prevWorker11 = 0;
    let prevTotal2975 = 0;
    const prevNidSet = new Set<string>();
    const prevCodeSet = new Set<string>();

    prevMonthIns.forEach((r) => {
      const raw = (r.raw_data as Record<string, string>) || {};
      const nid = ((r.national_id as string) || raw['القومي'] || raw['الرقم القومي'] || '').trim();
      const code = ((r.employee_code as string) || raw['الكود'] || '').trim();
      if (nid) prevNidSet.add(nid);
      if (code) prevCodeSet.add(code);

      const wage = readNumberField(raw, 'insured_wage') ?? 0;
      const emp1875 = readNumberField(raw, 'employer_share') ?? Math.round(wage * rules.employerShare * 100) / 100;
      const wrk11 = readNumberField(raw, 'employee_share') ?? Math.round(wage * rules.employeeShare * 100) / 100;
      const tot2975 = readNumberField(raw, 'total_contribution') ?? readNumberField(raw, 'gross_total') ?? Math.round((wrk11 + emp1875) * 100) / 100;

      prevInsWage += wage;
      prevEmployer1875 += emp1875;
      prevWorker11 += wrk11;
      prevTotal2975 += tot2975;
    });

    let newHiresCount = 0;
    let terminatedCount = 0;

    if (hasPreviousData) {
      rows.forEach((r) => {
        const nid = String(r.nid || '').trim();
        const code = String(r.code || '').trim();
        const inPrev = (nid && prevNidSet.has(nid)) || (code && prevCodeSet.has(code));
        if (!inPrev) newHiresCount++;
      });

      prevMonthIns.forEach((r) => {
        const raw = (r.raw_data as Record<string, string>) || {};
        const nid = ((r.national_id as string) || raw['القومي'] || raw['الرقم القومي'] || '').trim();
        const code = ((r.employee_code as string) || raw['الكود'] || '').trim();
        const inCurr = rows.some((curr) => (nid && String(curr.nid).trim() === nid) || (code && String(curr.code).trim() === code));
        if (!inCurr) terminatedCount++;
      });
    }

    const currentEmployees = rows.length;
    const previousEmployees = prevMonthIns.length;

    const currWage = parseAmount(summaryRow['insWage']);
    const currEmployer = parseAmount(summaryRow['employerContribution']);
    const currWorker = parseAmount(summaryRow['workerContribution']);
    const currTotal = parseAmount(summaryRow['totalContribution']);

    monthComparison = {
      currentMonth: monthNum,
      currentMonthName,
      previousMonth: prevMonthNum,
      previousMonthName,
      hasPreviousData,
      currentEmployees,
      previousEmployees,
      diffEmployees: currentEmployees - previousEmployees,
      currentInsWage: Math.round(currWage * 100) / 100,
      previousInsWage: Math.round(prevInsWage * 100) / 100,
      diffInsWage: Math.round((currWage - prevInsWage) * 100) / 100,
      currentEmployer1875: Math.round(currEmployer * 100) / 100,
      previousEmployer1875: Math.round(prevEmployer1875 * 100) / 100,
      diffEmployer1875: Math.round((currEmployer - prevEmployer1875) * 100) / 100,
      currentWorker11: Math.round(currWorker * 100) / 100,
      previousWorker11: Math.round(prevWorker11 * 100) / 100,
      diffWorker11: Math.round((currWorker - prevWorker11) * 100) / 100,
      currentTotal2975: Math.round(currTotal * 100) / 100,
      previousTotal2975: Math.round(prevTotal2975 * 100) / 100,
      diffTotal2975: Math.round((currTotal - prevTotal2975) * 100) / 100,
      newHiresCount,
      terminatedCount,
    };
  }

  return {
    summary: {
      totalEmployees: empList.length,
      activeInPeriod: activeInPeriodCount,
      avgWage: finalAvg,
      totalPayroll: Math.round(totalPayroll),
      totalEmployerInsurance: Math.round(totalEmployerInsurance),
      minWageComplianceCount,
      warningsCount,
    },
    summaryRow,
    monthComparison,
    departmentSummary,
    columns,
    rows,
    reportTitle,
    account,
    period: quarter,
  };
}

// Generate Blank Template with Sample Row
export function generateBlankTemplate(reportType: ReportType, account: CompanyAccount) {
  // a blank template only needs the labels, so the defaults are enough here
  const insWageHeader = `الأجر التأميني (${DEFAULT_RULES.insuranceWageMin}-${DEFAULT_RULES.insuranceWageMax})`;
  const minWageHeader = `المرتب الفعلي الشامل (≥ ${DEFAULT_RULES.minWage})`;
  // the example row in a blank template follows the same rules
  const sampleWage = DEFAULT_RULES.defaultInsuranceWage;
  const sampleEmployer = Math.round(sampleWage * DEFAULT_RULES.employerShare * 100) / 100;
  const sampleWorker = Math.round(sampleWage * DEFAULT_RULES.employeeShare * 100) / 100;
  const wb = XLSX.utils.book_new();

  let headers: string[] = [];
  let sampleRow: Record<string, string> = {};
  let sheetName = 'نموذج إدخال البيانات';

  if (reportType === 'hr_letter') {
    sheetName = 'قالب بيانات HR Letter';
    headers = [
      'الكود',
      'الاسم',
      'الرقم القومى',
      'الوظيفه',
      'الوظيفه في التامينات',
      'تاريخ بدايه الاشتراك',
      'الاجر التامينى',
      'متوسط Q1',
      'متوسط Q2',
      'متوسط Q3',
      'متوسط Q4',
      'ملاحظات',
    ];
    sampleRow = {
      'الكود': '',
      'الاسم': '',
      'الرقم القومى': '',
      'الوظيفه': '',
      'الوظيفه في التامينات': '',
      'تاريخ بدايه الاشتراك': '',
      'الاجر التامينى': '',
      'متوسط Q1': '',
      'متوسط Q2': '',
      'متوسط Q3': '',
      'متوسط Q4': '',
      'ملاحظات': '',
    };
  } else if (reportType === 'insurance_invoice') {
    sheetName = 'ورقة التأمينات الاجتماعية';
    headers = [
      'الكود',
      'الاسم',
      'الرقم القومي',
      'الوظيفة',
      'المنطقة',
      'الإدارة',
      'الرقم التأميني',
      'الأجر التأميني',
      'حصة صاحب العمل',
      'حصة العامل',
      'الاجمالي',
    ];
    sampleRow = {
      'الكود': '',
      'الاسم': '',
      'الرقم القومي': '',
      'الوظيفة': '',
      'المنطقة': '',
      'الإدارة': '',
      'الرقم التأميني': '',
      'الأجر التأميني': '',
      'حصة صاحب العمل': '',
      'حصة العامل': '',
      'الاجمالي': '',
    };
  } else if (reportType === 'compliance_2026') {
    sheetName = `قالب التدقيق التأميني ${new Date().getFullYear()}`;
    headers = [
      'الكود',
      'الاسم',
      'الرقم القومى',
      'الشركة',
      'الوظيفة الفعلية',
      'الوظيفة في التأمينات',
      insWageHeader,
      minWageHeader,
      'أيام الحضور',
      'ملاحظات المراجعة',
    ];
    sampleRow = {
      'الكود': '',
      'الاسم': '',
      'الرقم القومى': '',
      'الشركة': '',
      'الوظيفة الفعلية': '',
      'الوظيفة في التأمينات': '',
      [insWageHeader]: '7500',
      [minWageHeader]: '11200',
      'أيام الحضور': '',
      'ملاحظات المراجعة': '',
    };
  } else if (reportType === 'tcoe_costs') {
    sheetName = 'قالب تكاليف العمالة TCOE';
    headers = [
      'الكود',
      'الاسم',
      'الرقم القومى',
      'الإدارة',
      'المنطقة',
      'الوظيفة',
      'المرتب الشهري',
      'الأجر التأميني',
      'التأمين الطبي (الميديكال)',
      'البدلات الإضافية',
    ];
    sampleRow = {
      'الكود': '',
      'الاسم': '',
      'الرقم القومى': '',
      'الإدارة': '',
      'المنطقة': '',
      'الوظيفة': '',
      'المرتب الشهري': '',
      'الأجر التأميني': '',
      'التأمين الطبي (الميديكال)': '',
      'البدلات الإضافية': '',
    };
  } else if (reportType === 'resignation_audit') {
    sheetName = 'قالب الاستقالات وتوريد س٦';
    headers = [
      'الكود',
      'الاسم',
      'الرقم القومى',
      'تاريخ الاستقالة (YYYY-MM-DD)',
      'آخر يوم عمل',
      'نوع الاستقالة',
      'تاريخ توريد س6',
      'رقم س6',
      'ملاحظات الشؤون القانونية',
    ];
    sampleRow = {
      'الكود': '',
      'الاسم': '',
      'الرقم القومى': '',
      'تاريخ الاستقالة (YYYY-MM-DD)': '',
      'آخر يوم عمل': '',
      'نوع الاستقالة': '',
      'تاريخ توريد س٦': '',
      'رقم س٦': '',
      'ملاحظات الشؤون القانونية': '',
    };
  } else {
    sheetName = 'قالب إدخال الرواتب الشامل';
    headers = [
      'الكود',
      'الاسم',
      'الرقم القومى',
      'الشركة',
      'الإدارة',
      'المنطقة',
      'الوظيفة',
      'تاريخ بداية الاشتراك',
      'الأجر التأميني',
      'راتب شهر 1',
      'راتب شهر 2',
      'راتب شهر 3',
      'راتب شهر 4',
      'راتب شهر 5',
      'راتب شهر 6',
      'راتب شهر 7',
      'راتب شهر 8',
      'راتب شهر 9',
      'راتب شهر 10',
      'راتب شهر 11',
      'راتب شهر 12',
    ];
    sampleRow = {
      'الكود': '',
      'الاسم': '',
      'الرقم القومى': '',
      'الشركة': '',
      'الإدارة': '',
      'المنطقة': '',
      'الوظيفة': '',
      'تاريخ بداية الاشتراك': '',
      'الأجر التأميني': '',
      'راتب شهر 1': '',
      'راتب شهر 2': '',
      'راتب شهر 3': '',
      'راتب شهر 4': '',
      'راتب شهر 5': '',
      'راتب شهر 6': '',
      'راتب شهر 7': '',
      'راتب شهر 8': '',
      'راتب شهر 9': '',
      'راتب شهر 10': '',
      'راتب شهر 11': '',
      'راتب شهر 12': '',
    };
  }

  // Create empty template with headers and 1 sample guidance row
  const rows = [sampleRow];
  const ws = XLSX.utils.json_to_sheet(rows, { header: headers });

  // Auto-fit column widths
  ws['!cols'] = headers.map((h) => ({ wch: Math.max(h.length * 2 + 4, 15) }));

  XLSX.utils.book_append_sheet(wb, ws, sheetName);

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
