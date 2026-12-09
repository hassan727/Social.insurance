/**
 * The monthly statement, built from what is in the database.
 *
 * One row per person inside one account and one month: the payroll figure, the
 * insurable wage, the two shares and the total, plus what is wrong with the row
 * (no payroll this month, no insurance this month, not linked to a person, wage
 * outside the accepted range ...).
 *
 * Everything here is computed from the rows and the rules that are passed in.
 * No figure is typed into this file, and the same person is joined on the
 * account plus the person id, never on a name or a code alone.
 *
 * Pure: no database, no clock, so it can be tested with plain data.
 */
import type { ReportRules } from '../reportRules';
import { readNumberField, readFieldValue } from '../importMapping';

export interface MonthRecord {
  id: string;
  personId: string | null;
  nationalId: string | null;
  employeeCode: string | null;
  employeeName: string | null;
  jobTitle: string | null;
  region: string | null;
  department: string | null;
  insuranceNumber: string | null;
  raw: Record<string, unknown>;
}

export interface StatementRow {
  /** account + person when the row is linked, otherwise the row id so it stays visible */
  key: string;
  linked: boolean;
  operatingNo: string | null;
  employeeCode: string | null;
  nationalId: string | null;
  name: string;
  jobTitle: string;
  region: string;
  department: string;
  insuranceNumber: string | null;
  salary: number | null;
  insuredWage: number | null;
  employeeShare: number | null;
  employerShare: number | null;
  totalContribution: number | null;
  netPay: number | null;
  deductions: number | null;
  hasPayroll: boolean;
  hasInsurance: boolean;
  /** true when the shares were not in the file and were computed from the rules */
  sharesComputed: boolean;
  minWageOk: boolean | null;
  insWageInBounds: boolean | null;
  issues: string[];
}

export interface StatementSummary {
  people: number;
  linked: number;
  unlinked: number;
  withPayroll: number;
  withInsurance: number;
  both: number;
  payrollOnly: number;
  insuranceOnly: number;
  belowFloor: number;
  outOfBounds: number;
  noInsuranceNumber: number;
  totalSalary: number;
  totalInsuredWage: number;
  totalEmployeeShare: number;
  totalEmployerShare: number;
  totalContribution: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

function rowKey(accountId: number, rec: MonthRecord): string {
  if (rec.personId) return `${accountId}:${rec.personId}`;
  return `unlinked:${rec.id}`;
}

function baseFrom(accountId: number, rec: MonthRecord, numbers: Map<string, string>) {
  return {
    key: rowKey(accountId, rec),
    linked: !!rec.personId,
    operatingNo: rec.personId ? numbers.get(`${accountId}:${rec.personId}`) ?? null : null,
    employeeCode: text(rec.employeeCode) || text(readFieldValue(rec.raw, 'employee_code')) || null,
    nationalId: text(rec.nationalId) || text(readFieldValue(rec.raw, 'national_id')) || null,
    name: text(rec.employeeName) || text(readFieldValue(rec.raw, 'employee_name')),
    jobTitle: text(rec.jobTitle) || text(readFieldValue(rec.raw, 'job_title')),
    region: text(rec.region) || text(readFieldValue(rec.raw, 'region')),
    department: text(rec.department) || text(readFieldValue(rec.raw, 'department')),
  };
}

export interface BuildInput {
  accountId: number;
  payroll: MonthRecord[];
  insurance: MonthRecord[];
  /** `${accountId}:${personId}` -> operating number, the system number people know */
  operatingNumbers: Map<string, string>;
  rules: ReportRules;
}

export function buildStatement(input: BuildInput): { rows: StatementRow[]; summary: StatementSummary } {
  const { accountId, payroll, insurance, operatingNumbers, rules } = input;
  const rows = new Map<string, StatementRow>();

  const blank = (key: string, base: ReturnType<typeof baseFrom>): StatementRow => ({
    key,
    linked: base.linked,
    operatingNo: base.operatingNo,
    employeeCode: base.employeeCode,
    nationalId: base.nationalId,
    name: base.name,
    jobTitle: base.jobTitle,
    region: base.region,
    department: base.department,
    insuranceNumber: null,
    salary: null,
    insuredWage: null,
    employeeShare: null,
    employerShare: null,
    totalContribution: null,
    netPay: null,
    deductions: null,
    hasPayroll: false,
    hasInsurance: false,
    sharesComputed: false,
    minWageOk: null,
    insWageInBounds: null,
    issues: [],
  });

  for (const rec of payroll) {
    const base = baseFrom(accountId, rec, operatingNumbers);
    const row = rows.get(base.key) ?? blank(base.key, base);
    row.hasPayroll = true;
    row.salary = readNumberField(rec.raw, 'salary') ?? readNumberField(rec.raw, 'gross_total');
    row.netPay = readNumberField(rec.raw, 'net_pay');
    row.deductions = readNumberField(rec.raw, 'deductions');
    row.insuranceNumber = row.insuranceNumber ?? (text(readFieldValue(rec.raw, 'insurance_number')) || null);
    if (!row.linked) row.issues.push('صف المرتب غير مربوط بشخص');
    rows.set(base.key, row);
  }

  for (const rec of insurance) {
    const base = baseFrom(accountId, rec, operatingNumbers);
    const row = rows.get(base.key) ?? blank(base.key, base);
    row.hasInsurance = true;
    row.insuredWage = readNumberField(rec.raw, 'insured_wage');
    row.insuranceNumber = text(rec.insuranceNumber) || text(readFieldValue(rec.raw, 'insurance_number')) || row.insuranceNumber;
    const fileEmployee = readNumberField(rec.raw, 'employee_share');
    const fileEmployer = readNumberField(rec.raw, 'employer_share');
    const fileTotal = readNumberField(rec.raw, 'total_contribution');
    if (row.insuredWage !== null) {
      if (fileEmployee !== null && fileEmployer !== null) {
        row.employeeShare = fileEmployee;
        row.employerShare = fileEmployer;
        row.totalContribution = fileTotal ?? round2(fileEmployee + fileEmployer);
      } else {
        row.employeeShare = round2(row.insuredWage * rules.employeeShare);
        row.employerShare = round2(row.insuredWage * rules.employerShare);
        row.totalContribution = round2(row.employeeShare + row.employerShare);
        row.sharesComputed = true;
        row.issues.push('الحصص محسوبة من الإعدادات لأن الملف مفيهوش الحصص');
      }
    }
    if (!row.linked) row.issues.push('صف التأمينات غير مربوط بشخص');
    rows.set(base.key, row);
  }

  const out: StatementRow[] = [];
  for (const row of rows.values()) {
    if (!row.hasPayroll) row.issues.push('لا يوجد مرتب لهذا الشهر');
    if (!row.hasInsurance) row.issues.push('لا توجد تأمينات لهذا الشهر');
    if (row.hasInsurance && row.insuredWage === null) row.issues.push('الأجر التأميني غير مقروء');
    if (row.hasInsurance && !row.insuranceNumber) row.issues.push('لا يوجد رقم تأميني');
    row.minWageOk = row.salary === null ? null : row.salary >= rules.minWage;
    if (row.minWageOk === false) row.issues.push(`المرتب أقل من الحد الأدنى ${rules.minWage}`);
    row.insWageInBounds =
      row.insuredWage === null ? null : row.insuredWage >= rules.insuranceWageMin && row.insuredWage <= rules.insuranceWageMax;
    if (row.insWageInBounds === false) {
      row.issues.push(`الأجر التأميني خارج النطاق ${rules.insuranceWageMin}-${rules.insuranceWageMax}`);
    }
    out.push(row);
  }

  out.sort((a, b) => {
    if (a.linked !== b.linked) return a.linked ? -1 : 1;
    return (a.operatingNo ?? a.employeeCode ?? a.name).localeCompare(b.operatingNo ?? b.employeeCode ?? b.name, 'ar');
  });

  const summary: StatementSummary = {
    people: out.length,
    linked: out.filter((r) => r.linked).length,
    unlinked: out.filter((r) => !r.linked).length,
    withPayroll: out.filter((r) => r.hasPayroll).length,
    withInsurance: out.filter((r) => r.hasInsurance).length,
    both: out.filter((r) => r.hasPayroll && r.hasInsurance).length,
    payrollOnly: out.filter((r) => r.hasPayroll && !r.hasInsurance).length,
    insuranceOnly: out.filter((r) => r.hasInsurance && !r.hasPayroll).length,
    belowFloor: out.filter((r) => r.minWageOk === false).length,
    outOfBounds: out.filter((r) => r.insWageInBounds === false).length,
    noInsuranceNumber: out.filter((r) => r.hasInsurance && !r.insuranceNumber).length,
    totalSalary: round2(out.reduce((s, r) => s + (r.salary ?? 0), 0)),
    totalInsuredWage: round2(out.reduce((s, r) => s + (r.insuredWage ?? 0), 0)),
    totalEmployeeShare: round2(out.reduce((s, r) => s + (r.employeeShare ?? 0), 0)),
    totalEmployerShare: round2(out.reduce((s, r) => s + (r.employerShare ?? 0), 0)),
    totalContribution: round2(out.reduce((s, r) => s + (r.totalContribution ?? 0), 0)),
  };

  return { rows: out, summary };
}

/** The columns of the statement, in the order they are shown and exported. */
export const STATEMENT_COLUMNS: { key: keyof StatementRow; label: string; width?: number }[] = [
  { key: 'operatingNo', label: 'رقم النظام', width: 14 },
  { key: 'employeeCode', label: 'رقم الأداء', width: 12 },
  { key: 'name', label: 'الاسم', width: 26 },
  { key: 'nationalId', label: 'الرقم القومي', width: 18 },
  { key: 'insuranceNumber', label: 'الرقم التأميني', width: 14 },
  { key: 'jobTitle', label: 'الوظيفة', width: 18 },
  { key: 'region', label: 'الموقع', width: 16 },
  { key: 'department', label: 'الإدارة', width: 16 },
  { key: 'salary', label: 'المرتب', width: 12 },
  { key: 'netPay', label: 'صافي التحويل', width: 12 },
  { key: 'deductions', label: 'خصم سلفة / نفقة', width: 12 },
  { key: 'insuredWage', label: 'الأجر التأميني', width: 12 },
  { key: 'employeeShare', label: 'حصة العامل', width: 12 },
  { key: 'employerShare', label: 'حصة صاحب العمل', width: 12 },
  { key: 'totalContribution', label: 'إجمالي الاشتراك', width: 14 },
  { key: 'issues', label: 'ملاحظات', width: 34 },
];
