import * as XLSX from 'xlsx';
import { dateOnly } from './dateOnly';

export type SourceType = 'incoming_insurance' | 'res' | 'monthly_payroll' | 'monthly_insurance' | 'official_insurance_print';

export const SOURCE_LABELS: Record<SourceType, string> = {
  official_insurance_print: 'برنت التأمينات الاجتماعية',
  incoming_insurance: 'أرقام وارد التأمين',
  res: 'ملف الاستقالات',
  monthly_payroll: 'مرتبات شهرية',
  monthly_insurance: 'تأمينات شهرية',
};

export function isSourceType(value: unknown): value is SourceType {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SOURCE_COLUMNS, value);
}

export interface ExpectedColumn {
  key: string;
  label: string;
  required: boolean;
  aliases: string[];
}

export const SOURCE_COLUMNS: Record<SourceType, ExpectedColumn[]> = {
  official_insurance_print: [
    { key: 'national_id', label: 'الرقم القومي', required: true, aliases: ['الرقم القومى 2', 'الرقم القومي', 'القومي', 'national_id', 'الرقم القومى'] },
    { key: 'employee_name', label: 'اسم المؤمن عليه', required: true, aliases: ['اسم المؤمن عليه', 'اسم المؤمن عليه ', 'الاسم', 'اسم الموظف', 'name'] },
    { key: 'insurance_job_title', label: 'المهنة بالتأمينات', required: true, aliases: ['المهنة', 'المهنه', 'الوظيفة في التأمينات', 'الوظيفه في التامينات', 'insurance_job_title'] },
    { key: 'insurance_number', label: 'الرقم التأميني', required: false, aliases: ['الرقم التأميني للمؤمن علية', 'الرقم التاميني للمؤمن علية', 'الرقم التأميني', 'الرقم التاميني', 'insurance_number'] },
    { key: 'insurance_salary', label: 'قيمة الأجر التأميني', required: false, aliases: ['قيمة الاجر', 'قيمة الأجر', 'الاجر التأمينى', 'الاجر التأميني', 'الاجر التاميني', 'insurance_salary'] },
    { key: 'company_account', label: 'الشركة (Account)', required: false, aliases: ['الشركه', 'الشركة', 'الشركه ', 'company', 'account'] },
    { key: 'employee_code', label: 'رقم الأداء / الكود', required: false, aliases: ['رقم الاداء', 'رقم الأداء', 'الكود', 'كود', 'code', 'emp_code'] },
    { key: 'subscription_start_date', label: 'تاريخ بداية المدة', required: false, aliases: ['تاريخ بداية المده', 'تاريخ بداية المدة', 'تاريخ بداية الاشتراك', 'subscription_start_date'] },
    { key: 'wage_start_date', label: 'تاريخ بداية الأجر', required: false, aliases: ['تاريخ بداية الاجر', 'تاريخ بداية الأجر', 'wage_start_date'] },
    { key: 'status', label: 'الحالة', required: false, aliases: ['الحاله', 'الحالة', 'الحاله ', 'status'] },
    { key: 'facility_number', label: 'رقم المنشأة', required: false, aliases: ['رقم المنشأة', 'رقم المنشأه', 'رقم المنشاه'] },
    { key: 'facility_name', label: 'اسم المنشأة', required: false, aliases: ['اسم المنشأة', 'اسم المنشأه', 'اسم المنشاه', 'اسم المنشأة '] },
  ],
  incoming_insurance: [
    { key: 'employee_code', label: 'الكود', required: false, aliases: ['الكود', 'كود', 'code', 'emp_code'] },
    { key: 'employee_name', label: 'الاسم', required: true, aliases: ['الاسم', 'اسم الموظف', 'name'] },
    { key: 'national_id', label: 'الرقم القومي', required: false, aliases: ['الرقم القومي', 'القومي', 'national_id'] },
    { key: 'company_account', label: 'الشركة (Account)', required: false, aliases: ['الشركه', 'الشركة', 'company', 'account'] },
    { key: 'job_title', label: 'الوظيفة', required: false, aliases: ['الوظيفه', 'الوظيفة', 'job'] },
    { key: 'status', label: 'الحالة', required: false, aliases: ['الحاله', 'الحالة', 'status'] },
    { key: 'insurance_number', label: 'الرقم التأميني', required: false, aliases: ['الرقم التاميني', 'الرقم التأميني', 'insurance_no'] },
    { key: 'insurance_status', label: 'الحالة التأمينية', required: false, aliases: ['الحاله التامينية', 'الحالة التأمينية', 'insurance_status'] },
    { key: 'termination_reason', label: 'سبب الانتهاء', required: false, aliases: ['سبب الانتهاء', 'سبب انتهاء الاشتراك'] },
    { key: 'form_type', label: 'نوع الاستمارة', required: false, aliases: ['نوع الاستماره', 'نوع الاستمارة'] },
    { key: 'insurance_job_title', label: 'الوظيفة في التأمينات', required: false, aliases: ['الوظيفه في التامينات', 'الوظيفة في التأمينات'] },
    { key: 'subscription_start_date', label: 'تاريخ بداية الاشتراك', required: false, aliases: ['تاريخ بدايه الاشتراك', 'تاريخ بداية الاشتراك'] },
    { key: 'subscription_end_date', label: 'تاريخ نهاية الاشتراك', required: false, aliases: ['تاريخ نهاية الاشتراك', 'تاريخ نهايه الاشتراك'] },
    { key: 'supply_method', label: 'طريقة التوريد', required: false, aliases: ['طريقه التوريد', 'طريقة التوريد'] },
    { key: 'crm_number', label: 'رقم ال CRM', required: false, aliases: ['رقم ال CRM', 'crm'] },
    { key: 'record_date', label: 'التاريخ', required: false, aliases: ['التاريخ', 'date'] },
    { key: 'note', label: 'ملاحظة', required: false, aliases: ['note', 'ملاحظات', 'ملاحظة'] },
  ],
  res: [
    { key: 'employee_code', label: 'الكود', required: false, aliases: ['الكود', 'كود', 'code'] },
    { key: 'employee_name', label: 'الاسم', required: true, aliases: ['الاسم', 'اسم الموظف', 'name'] },
    { key: 'national_id', label: 'الرقم القومي', required: false, aliases: ['الرقم القومي', 'القومي', 'national_id'] },
    { key: 'resignation_date', label: 'تاريخ الاستقالة', required: false, aliases: ['تاريخ الاستقاله', 'تاريخ الاستقالة'] },
    { key: 'last_working_day', label: 'آخر يوم عمل', required: false, aliases: ['اخر يوم عمل', 'آخر يوم عمل'] },
    { key: 'resignation_type', label: 'نوع الاستقالة', required: false, aliases: ['نوع الاستقاله', 'نوع الاستقالة'] },
    { key: 'insurance_supply_type', label: 'نوع توريد تأمينات', required: false, aliases: ['نوع توريد تامينات', 'نوع توريد تأمينات'] },
    { key: 'supply_date', label: 'تاريخ التوريد', required: false, aliases: ['تاريخ التوريد'] },
  ],
  monthly_payroll: [
    { key: 'employee_code', label: 'الكود', required: false, aliases: ['الكود', 'كود', 'code', 'رقم الاداء', 'رقم اداء'] },
    { key: 'national_id', label: 'الرقم القومي', required: false, aliases: ['الرقم القومي', 'القومي', 'national_id'] },
    { key: 'employee_name', label: 'الاسم', required: true, aliases: ['الاسم', 'اسم الموظف', 'name'] },
    { key: 'attendance_days', label: 'عدد أيام الحضور', required: false, aliases: ['عدد ايام الحضور', 'عدد أيام الحضور', 'ايام الحضور'] },
    { key: 'job_title', label: 'الوظيفة نهائي', required: false, aliases: ['الوظيفة نهائي', 'الوظيفه نهائي', 'الوظيفة'] },
    { key: 'region', label: 'المنطقة نهائي', required: false, aliases: ['المنطقة نهائي', 'المنطقه نهائي', 'المنطقة'] },
    { key: 'department', label: 'الإدارة نهائي', required: false, aliases: ['الادارة نهائي', 'الإدارة نهائي', 'الادارة'] },
    { key: 'sap_code', label: 'كود الساب', required: false, aliases: ['كود الساب', 'ساب'] },
    { key: 'review_status', label: 'مراجعة', required: false, aliases: ['مراجعة', 'مراجعه'] },
    { key: 'note', label: 'ملاحظة', required: false, aliases: ['NOTE', 'note', 'ملاحظات'] },
    // The month's salary is the net transfer. A "مرتب <month>" column is never mapped (its month name is stale).
    { key: 'salary', label: 'صافي التحويل', required: false, aliases: ['صافى التحويل', 'صافي التحويل', 'الراتب', 'اجمالي المستحق', 'net transfer'] },
  ],
  monthly_insurance: [
    { key: 'employee_code', label: 'الكود', required: false, aliases: ['الكود', 'كود', 'code'] },
    { key: 'employee_name', label: 'الاسم', required: true, aliases: ['الاسم', 'اسم الموظف', 'name'] },
    { key: 'national_id', label: 'الرقم القومي', required: false, aliases: ['الرقم القومي', 'القومي', 'national_id'] },
    { key: 'insurance_number', label: 'الرقم التأميني', required: false, aliases: ['الرقم التأميني', 'الرقم التاميني', 'insurance_no'] },
    { key: 'job_title', label: 'الوظيفة نهائي', required: false, aliases: ['الوظيفة نهائي', 'الوظيفه نهائي', 'الوظيفة'] },
    { key: 'region', label: 'المنطقة نهائي', required: false, aliases: ['المنطقة نهائي', 'المنطقه نهائي', 'المنطقة'] },
    { key: 'department', label: 'الإدارة نهائي', required: false, aliases: ['الادارة نهائي', 'الإدارة نهائي', 'الادارة'] },
    { key: 'sap_code', label: 'كود الساب', required: false, aliases: ['كود الساب', 'ساب'] },
  ],
};

function normalizeHeader(str: string): string {
  return str
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function autoMapColumns(
  actualHeaders: string[],
  sourceType: SourceType
): Record<string, string> {
  const expected = SOURCE_COLUMNS[sourceType];
  const mapping: Record<string, string> = {};

  const normalizedActual = actualHeaders.map((h) => ({
    original: h,
    normalized: normalizeHeader(h),
  }));

  for (const exp of expected) {
    const normAliases = exp.aliases.map((a) => normalizeHeader(a));
    const match = normalizedActual.find((act) => normAliases.includes(act.normalized));
    if (match) {
      mapping[exp.key] = match.original;
    }
  }

  return mapping;
}

export function formatCellValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    // Check if it's an integer
    return Number.isInteger(val) ? val.toString() : val.toString();
  }
  if (val instanceof Date) {
    // the sheet's day, never the UTC day (lib/dateOnly.ts)
    return dateOnly(val) ?? '';
  }
  return String(val).trim();
}

export function parseExcelBuffer(buffer: Buffer) {
  // Read workbook without evaluating formulas or executing scripts
  const workbook = XLSX.read(buffer, {
    type: 'buffer',
    cellDates: true,
    cellText: true,
    raw: false, // Ensures leading zeros are preserved when text formatting is present
  });

  return workbook;
}
