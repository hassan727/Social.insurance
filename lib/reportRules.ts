/**
 * The rules the reports run on, in one place, editable.
 *
 * Nothing here is a number buried in a report: the wage floor, the insurance
 * wage bounds, the two contribution rates and the official-print reference date
 * are settings. The values below are only the starting point used when the
 * settings table has not been filled yet, and they are the same values the
 * reports used to hard-code.
 *
 * The report period is never a default either: the year, month and quarter come
 * from what the person picked, or from today's date. There is no fixed year and
 * no fixed quarter.
 *
 * This file has no imports, so a plain node check can test it.
 */

export interface ReportRules {
  /** the lowest acceptable actual wage, used for the compliance column */
  minWage: number;
  /** the lowest insurable wage */
  insuranceWageMin: number;
  /** the highest insurable wage */
  insuranceWageMax: number;
  /** the worker's share of the insurable wage (0.11 = 11%) */
  employeeShare: number;
  /** the employer's share of the insurable wage (0.1875 = 18.75%) */
  employerShare: number;
  /** the date the official insurance print was issued, yyyy-mm-dd */
  printReferenceDate: string;
  /** the wage used when a person has no wage history at all */
  defaultInsuranceWage: number;
}

export const DEFAULT_RULES: ReportRules = {
  minWage: 7000,
  insuranceWageMin: 2700,
  insuranceWageMax: 16700,
  employeeShare: 0.11,
  employerShare: 0.1875,
  printReferenceDate: '',
  defaultInsuranceWage: 5385,
};

/** settings table key -> rule field */
export const RULE_KEYS: Record<string, keyof ReportRules> = {
  min_wage: 'minWage',
  insurance_wage_min: 'insuranceWageMin',
  insurance_wage_max: 'insuranceWageMax',
  employee_share: 'employeeShare',
  employer_share: 'employerShare',
  print_reference_date: 'printReferenceDate',
  default_insurance_wage: 'defaultInsuranceWage',
};

export interface RuleRow {
  key: string;
  value: unknown;
}

export interface ParsedRules {
  rules: ReportRules;
  /** keys that were present but unusable, with the reason, so the screen can show them */
  ignored: { key: string; value: unknown; why: string }[];
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function asDate(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

/** Merges stored settings over the defaults. A bad value never replaces a good one. */
export function parseRules(rows: RuleRow[]): ParsedRules {
  const rules: ReportRules = { ...DEFAULT_RULES };
  const ignored: ParsedRules['ignored'] = [];
  for (const row of rows) {
    const field = RULE_KEYS[row.key];
    if (!field) {
      ignored.push({ key: row.key, value: row.value, why: 'مفتاح غير معروف' });
      continue;
    }
    if (field === 'printReferenceDate') {
      const d = asDate(row.value);
      if (d) rules.printReferenceDate = d;
      else ignored.push({ key: row.key, value: row.value, why: 'ليس تاريخًا بصيغة yyyy-mm-dd' });
      continue;
    }
    const n = asNumber(row.value);
    if (n === null || n <= 0) {
      ignored.push({ key: row.key, value: row.value, why: 'ليس رقمًا موجبًا' });
      continue;
    }
    rules[field] = n;
  }
  if (rules.insuranceWageMin > rules.insuranceWageMax) {
    ignored.push({ key: 'insurance_wage_min', value: rules.insuranceWageMin, why: 'الحد الأدنى أكبر من الأقصى، رجعت للقيمة الأصلية' });
    rules.insuranceWageMin = DEFAULT_RULES.insuranceWageMin;
    rules.insuranceWageMax = DEFAULT_RULES.insuranceWageMax;
  }
  return { rules, ignored };
}

/** The rules as short Arabic lines, for the settings screen and the report header. */
export function describeRules(rules: ReportRules): string[] {
  return [
    `الحد الأدنى للأجر الفعلي: ${rules.minWage}`,
    `نطاق الأجر التأميني: ${rules.insuranceWageMin} إلى ${rules.insuranceWageMax}`,
    // the Arabic percent sign keeps the number and the sign in the right order
    // when the line is read right to left
    `حصة العامل ${Math.round(rules.employeeShare * 10000) / 100}٪ من الأجر التأميني`,
    `حصة صاحب العمل ${Math.round(rules.employerShare * 10000) / 100}٪ من الأجر التأميني`,
    ...(rules.printReferenceDate ? [`تاريخ مرجع بيان التأمينات الاجتماعية الرسمي: ${rules.printReferenceDate}`] : []),
    `الأجر الافتراضي لمن ملهوش سجل: ${rules.defaultInsuranceWage}`,
  ];
}

export type Quarter = 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'ANNUAL';

export function quarterOfMonth(month: number): Quarter {
  if (month >= 1 && month <= 3) return 'Q1';
  if (month >= 4 && month <= 6) return 'Q2';
  if (month >= 7 && month <= 9) return 'Q3';
  if (month >= 10 && month <= 12) return 'Q4';
  return 'ANNUAL';
}

export function monthsOfQuarter(quarter: Quarter): number[] {
  if (quarter === 'Q1') return [1, 2, 3];
  if (quarter === 'Q2') return [4, 5, 6];
  if (quarter === 'Q3') return [7, 8, 9];
  if (quarter === 'Q4') return [10, 11, 12];
  return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
}

export interface PeriodInput {
  year?: number | null;
  month?: number | null;
  quarter?: Quarter | null;
}

export interface ResolvedPeriod {
  year: number;
  month: number;
  quarter: Quarter;
  /** where the answer came from, so the screen can say it */
  source: 'given' | 'quarter' | 'today';
}

/**
 * The report period. What the person picked wins. A quarter alone means the
 * last month of that quarter. Nothing at all means today. No year, quarter or
 * month is ever assumed.
 */
export function resolvePeriod(input: PeriodInput, today: Date): ResolvedPeriod {
  const tYear = today.getFullYear();
  const tMonth = today.getMonth() + 1;
  const month = input.month && input.month >= 1 && input.month <= 12 ? Math.trunc(input.month) : null;
  const year = input.year && input.year >= 2000 && input.year <= 2100 ? Math.trunc(input.year) : null;
  const quarter = input.quarter ?? null;

  if (month !== null) {
    return { year: year ?? tYear, month, quarter: quarter ?? quarterOfMonth(month), source: 'given' };
  }
  if (quarter && quarter !== 'ANNUAL') {
    const months = monthsOfQuarter(quarter);
    return { year: year ?? tYear, month: months[months.length - 1], quarter, source: 'quarter' };
  }
  if (quarter === 'ANNUAL') {
    return { year: year ?? tYear, month: 12, quarter: 'ANNUAL', source: 'quarter' };
  }
  return { year: tYear, month: tMonth, quarter: quarterOfMonth(tMonth), source: 'today' };
}

/** Short Arabic label for the period, used in titles. */
export function describePeriod(period: ResolvedPeriod): string {
  const monthNames = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const q = period.quarter === 'ANNUAL' ? 'السنة كاملة' : period.quarter;
  return `${monthNames[period.month - 1] ?? period.month} ${period.year} (${q})`;
}
