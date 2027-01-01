/**
 * Canonical, read-only source catalogue for the rebuild.
 * This file describes known source locations and their authority; it does not
 * connect to Google Sheets, read files, or write to Supabase.
 */

export type SourceCompany = 'EG' | 'MG' | 'BANK';
export type SourceKind =
  | 'employee_master' | 'documents' | 'new_hires' | 'resignations'
  | 'requests' | 'hr_letter' | 'insurance_current' | 'medical'
  | 'bank_accounts' | 'deductions' | 'insurance_work' | 'contradictions'
  | 'payroll' | 'insurance_invoice' | 'bank_master';

export interface SourceField {
  key: string;
  label: string;
  aliases: string[];
  required?: boolean;
}

/** Stable JSON representation used to synchronize the typed field catalogue to source_definitions.field_schema. */
export function serializeSourceFieldSchema(source: Pick<SourceDefinition, 'fields'>): Array<{ key: string; label: string; aliases: string[]; required?: boolean }> {
  return source.fields.map((field) => ({
    key: field.key,
    label: field.label,
    aliases: [...field.aliases],
    ...(field.required === undefined ? {} : { required: field.required }),
  }));
}

export interface SourceDefinition {
  id: string;
  company: SourceCompany;
  spreadsheet: 'egypt_gas' | 'modern_gas' | 'bank' | 'uploaded_files';
  tab: string;
  kind: SourceKind;
  enabled: boolean;
  authority: 'primary' | 'supporting' | 'incomplete' | 'excluded';
  description: string;
  fields: SourceField[];
}

const f = (key: string, label: string, aliases: string[] = [], required = false): SourceField =>
  ({ key, label, aliases: [label, ...aliases], required });

const commonEmployee = [
  f('employee_code', 'الكود', ['كود', 'كود الموظف', 'كود الأداء', 'رقم الأداء', 'رقم اداء', 'رقم العامل']),
  f('employee_name', 'الاسم', ['اسم الموظف', 'اسم العامل', 'اسم']),
  f('national_id', 'الرقم القومي', ['القومي', 'رقم قومي', 'بطاقة الرقم القومي', 'id', 'national id']),
];

const employeeDatabaseFields = [
  ...commonEmployee,
  f('actual_job', 'الوظيفة', ['المهنة', 'الوظيفة الفعلية']),
  f('region', 'المنطقة', ['القطاع']),
  f('department', 'الإدارة', ['الادارة']),
  f('work_start_date', 'تاريخ استلام العمل', ['تاريخ التعيين', 'تاريخ بدء العمل']),
  f('address', 'العنوان', ['محل الإقامة']),
  f('phone', 'الهاتف', ['رقم الهاتف', 'الموبايل', 'تليفون']),
  f('work_status_raw', 'الحالة', ['حالة الموظف']),
  f('notes', 'NOTE', ['ملاحظات', 'ملحوظة']),
];

const archiveFields = [
  ...commonEmployee,
  f('contract', 'العقد', ['صورة العقد']),
  f('national_id_document', 'صورة بطاقة', ['البطاقة', 'صورة الرقم القومي']),
  f('qualification', 'المؤهل', ['المؤهل الدراسي']),
  f('military_status', 'الجيش', ['الموقف من التجنيد']),
  f('birth_certificate', 'شهادة ميلاد', ['شهادة الميلاد']),
  f('work_clearing', 'كعب عمل', ['كعب العمل']),
  f('supply_status', 'حالة التوريد', ['حالة توريد الأوراق']),
  f('supply_date', 'تاريخ التوريد', ['تاريخ تسليم الأوراق']),
  f('criminal_record', 'فيش', ['الفيش']),
  f('personal_photos', 'صور شخصية', ['صور']),
  f('skill_measurement', 'قياس مهارة', ['قياس المهارة']),
  f('scan', 'scan', ['سكان', 'مسح ضوئي']),
];

const resignationFields = [
  ...commonEmployee,
  f('resignation_date', 'تاريخ الاستقالة', ['تاريخ الخروج']),
  f('last_work_day', 'آخر يوم عمل', ['اخر يوم عمل', 'تاريخ آخر يوم عمل']),
  f('resignation_type', 'نوع الاستقالة', ['سبب الاستقالة']),
  f('insurance_supply_type', 'نوع توريد التأمينات', ['نوع التوريد']),
  f('insurance_supply_date', 'تاريخ التوريد'),
  f('insurance_status_raw', 'الحالة التأمينية', ['حالة التأمين']),
];

const requestFields = [
  ...commonEmployee,
  f('request_type', 'الطلب', ['نوع الطلب']),
  f('request_status', 'الحالة', ['حالة الطلب']),
  f('request_date', 'التاريخ', ['تاريخ الطلب']),
  f('received_by', 'المستلم', ['استلم بواسطة']),
  f('notes', 'ملاحظات', ['NOTE', 'ملحوظات']),
];

const socialInsuranceFields = [
  ...commonEmployee,
  f('insurance_status', 'الحالة التأمينية', ['حالة تأمينية']),
  f('insurance_number', 'الرقم التأميني', ['رقم التأمين', 'التأميني']),
  f('insured_wage', 'الأجر التأميني', ['اجر تأميني']),
  f('insured_job', 'الوظيفة في التأمينات', ['الوظيفة التأمينية', 'المهنة في التأمينات']),
  f('insurance_start_date', 'تاريخ بداية الاشتراك', ['بداية الاشتراك', 'تاريخ الاشتراك']),
  f('supply_method', 'طريقة التوريد', ['طريقة توريد التأمينات']),
  f('crm', 'CRM'),
  f('record_date', 'التاريخ', ['تاريخ التسجيل']),
  f('notes', 'note', ['ملاحظات', 'NOTE']),
];

const medicalFields = [
  f('employee_name', 'الاسم', ['اسم الموظف']),
  f('national_id', 'القومي', ['الرقم القومي', 'رقم قومي']),
  f('actual_job', 'الوظيفة', ['المهنة']),
  f('department', 'الإدارة', ['الادارة']),
  f('form_111', '111', ['نموذج 111', 'نموذج111']),
  f('medical_card', 'بطاقة علاجية', ['الكارت العلاجي', 'كارت علاجي']),
  f('received_date', 'تاريخ الاستلام'),
  f('issue_date', 'تاريخ الإصدار', ['تاريخ الاصدار']),
  f('renewal_1', 'التجديد الأول', ['التجديد الاول']),
  f('renewal_2', 'التجديد التانى', ['التجديد الثاني', 'التجديد التاني']),
  f('private_medical', 'برايفت ميديكال', ['private medical', 'ميديكال خاص']),
  f('batch', 'الدفعه', ['الدفعة']),
  f('sent_date', 'تاريخ الارسال', ['تاريخ الإرسال']),
];

const deductionFields = [
  ...commonEmployee,
  f('actual_job', 'الوظيفة', ['المهنة']),
  f('department', 'الإدارة', ['الادارة']),
  f('deduction_type', 'نوع الاستقطاع', ['الاستقطاع']),
  f('amount', 'المبلغ', ['قيمة الاستقطاع']),
  f('beneficiary', 'المستفيد'),
];

const payrollFields = [
  ...commonEmployee,
  f('actual_job', 'الوظيفة', ['الوظيفة نهائي', 'المهنة']),
  f('actual_site', 'موقع العمل', ['الموقع']),
  f('department', 'الادارة نهائي', ['الإدارة نهائي', 'الإدارة', 'الادارة']),
  f('region', 'المنطقة نهائي', ['المنطقة']),
  f('attendance_days', 'عدد ايام الحضور', ['عدد أيام الحضور']),
  f('gross_pay', 'اجمالي المستحق', ['الاجمالي', 'الإجمالي', 'اجمالي الراتب', 'الراتب', 'صافي الراتب']),
  f('net_transfer', 'صافى التحويل', ['صافي التحويل'], true),
  f('sap_code', 'كود الساب'),
  f('expense', 'النفقه', ['النفقة', 'نفقه']),
  f('medical_deduction', 'الميديكال', ['مديكال', 'الميدكال']),
  f('review', 'مراجعة'),
  f('notes', 'NOTE', ['note', 'ملاحظات', "NOTE'", 'Note']),
  f('notes_p', 'Note-P'),
  f('advances', 'سلف'),
  f('cib', 'CIB', ['cib']),
  f('cib_p', 'CIB-P'),
  f('saib', 'SAIB', ['saib']),
  f('saib_p', 'Saib-P'),
  f('adib', 'ADIB', ['adib']),
  f('adib_p', 'ADIB-P'),
  f('dopay', 'DOPAY', ['dopay', 'Dopay']),
  f('bank_transfer', 'Bank Transfer'),
];

const insuranceInvoiceFields = [
  ...commonEmployee,
  f('actual_job', 'الوظيفة نهائي', ['الوظيفة']),
  f('department', 'الادارة نهائي', ['الإدارة', 'الادارة']),
  f('region', 'المنطقة نهائي', ['المنطقة']),
  f('gross_pay', 'اجمالي المستحق', ['الاجمالي', 'الإجمالي', 'اجمالي الاجر', 'إجمالي الأجر']),
  f('employee_contribution', 'حصة العامل', ['اشتراك العامل', 'حصة المؤمن عليه']),
  f('employer_contribution', 'حصة صاحب العمل', ['اشتراك الشركة', 'حصة الشركة']),
  f('insured_wage', 'الأجر التأميني', ['الاجر التاميني']),
  f('insurance_number', 'الرقم التأميني', ['رقم التأمين']),
  f('sap_code', 'كود الساب'),
  f('salary_month', 'شهر المرتب', ['شهر الراتب']),
  f('attendance_days', 'عدد ايام الحضور', ['عدد أيام الحضور']),
];

const hrLetterFields = [
  ...commonEmployee,
  f('actual_job', 'الوظيفة', ['المهنة']),
  f('insured_job', 'الوظيفة في التأمينات', ['الوظيفة التأمينية']),
  f('insurance_start_date', 'تاريخ بداية الاشتراك', ['بداية الاشتراك']),
  f('insured_wage', 'الأجر التأميني', ['اجر تأميني']),
  f('last_month_wage', 'أجر آخر شهر', ['اجر اخر شهر']),
  f('q1_q4_average', 'متوسط Q1-Q4', ['متوسط Q1 - Q4', 'Q1-Q4']),
];

const bankFields = [
  f('account_opening_date', 'account opening date', ['تاريخ فتح الحساب']),
  f('customer_name_en', 'Customer name EN', ['customer name en']),
  f('customer_name_ar', 'Customer name AR', ['customer name ar']),
  f('iban', 'IBAN'),
  f('rim', 'RIM'),
  f('bank_account_number', 'Account number', ['رقم الحساب']),
  f('national_id', 'id', ['الرقم القومي', 'national id'], true),
  f('mobile', 'Mobile no', ['mobile number', 'رقم الهاتف']),
  f('company_name', 'Company name', ['الشركة']),
];

const source = (
  id: string, company: SourceCompany, spreadsheet: SourceDefinition['spreadsheet'],
  tab: string, kind: SourceKind, authority: SourceDefinition['authority'],
  description: string, fields: SourceField[], enabled = true,
): SourceDefinition => ({ id, company, spreadsheet, tab, kind, authority, description, fields, enabled });

export const SOURCE_REGISTRY: readonly SourceDefinition[] = [
  source('eg.database', 'EG', 'egypt_gas', 'Database', 'employee_master', 'primary', 'السجل الأساسي لموظفي غاز مصر؛ مصدر بيانات الموظف التشغيلية.', employeeDatabaseFields),
  source('eg.archives', 'EG', 'egypt_gas', 'Archives', 'documents', 'supporting', 'جرد مستندات؛ ليس قائمة موظفين مستقلة.', archiveFields),
  source('eg.new', 'EG', 'egypt_gas', 'New', 'new_hires', 'supporting', 'بيانات الموظفين الجدد.', [...commonEmployee, f('insurance_number', 'التأميني', ['رقم التأمين']), f('phone', 'الهاتف'), f('actual_job', 'الوظيفة'), f('signature_date', 'تاريخ الإمضاء'), f('address', 'العنوان')]),
  source('eg.res', 'EG', 'egypt_gas', 'RES.', 'resignations', 'supporting', 'سجلات الاستقالة وآخر يوم عمل؛ لا تحذف الموظف.', resignationFields),
  source('eg.requests', 'EG', 'egypt_gas', 'Requests', 'requests', 'supporting', 'طلبات الموظفين وحالتها.', requestFields),
  source('eg.hr-letter', 'EG', 'egypt_gas', 'HR Letter', 'hr_letter', 'supporting', 'بيانات خطاب الموارد البشرية؛ الوظيفة التأمينية منفصلة عن الفعلية.', hrLetterFields),
  source('eg.social-insurance', 'EG', 'egypt_gas', 'Social.insurance', 'insurance_current', 'primary', 'المصدر المعتمد للحالة والوظيفة التأمينية والرقم التأميني.', socialInsuranceFields),
  source('eg.medical', 'EG', 'egypt_gas', 'Medical', 'medical', 'supporting', 'بيانات 111 والبطاقة العلاجية والتغطية الطبية.', medicalFields),
  source('eg.bank-accounts', 'EG', 'egypt_gas', 'Bank ACC.', 'bank_accounts', 'supporting', 'وسائل تحويل المرتب المسجلة للموظف.', [...commonEmployee, f('saib', 'SAIB'), f('cib', 'CIB'), f('adib', 'ADIB'), f('dopay', 'DOPAY'), f('bank_transfer', 'Bank Transfer')]),
  source('eg.deductions', 'EG', 'egypt_gas', 'Deductions', 'deductions', 'supporting', 'الاستقطاعات والمستفيدون.', deductionFields),
  source('eg.insurance-work', 'EG', 'egypt_gas', 'شغل تامينات', 'insurance_work', 'supporting', 'تفاصيل متابعة شغل التأمينات؛ لا تستبدل Social.insurance.', [...commonEmployee, f('insurance_status', 'الحالة التأمينية'), f('insurance_number', 'الرقم التأميني'), f('actual_job', 'الوظيفة'), f('insured_job', 'الوظيفة في التأمينات'), f('month_5', 'شهر5'), f('month_6', 'شهر6'), f('month_7', 'شهر7'), f('worked_months', 'عدد أشهر العمل'), f('gross_wage', 'الأجر الشامل'), f('insured_wage', 'الأجر التأميني'), f('notes', 'note', ['ملاحظات'])]),
  source('eg.contradictions', 'EG', 'egypt_gas', 'شيت المنقاضات', 'contradictions', 'supporting', 'قائمة المناقضات والنواقص المطلوب استيفاؤها.', [...commonEmployee, f('actual_job', 'الوظيفة'), f('region', 'المنطقة'), f('actual_site', 'الموقع الفعلي'), f('work_start_date', 'تاريخ استلام العمل'), f('phone', 'الهاتف'), f('work_status_raw', 'الحالة'), f('notes', 'NOTE', ['ملاحظات'])]),
  source('eg.incoming-insurance-excluded', 'EG', 'egypt_gas', 'ارقام وارد التامين', 'insurance_invoice', 'excluded', 'مستبعد بقرار 30-12-2026؛ لا يستخدم لأي حقل أو مطابقة.', [], false),

  source('mg.database', 'MG', 'modern_gas', 'Database', 'employee_master', 'primary', 'السجل الأساسي لموظفي مودرن جاس؛ يتضمن الموقع وتاريخ الانقطاع.', [...commonEmployee, f('actual_job', 'الوظيفة'), f('region', 'المنطقة'), f('actual_site', 'الموقع الفعلي'), f('work_start_date', 'تاريخ استلام العمل'), f('interruption_date', 'تاريخ انقطاع'), f('phone', 'الهاتف'), f('work_status_raw', 'الحالة'), f('notes', 'NOTE', ['ملاحظات'])]),
  source('mg.new', 'MG', 'modern_gas', 'New', 'new_hires', 'supporting', 'بيانات الموظفين الجدد في ملف مودرن جاس؛ الحساب يحدد من اختيار المستخدم قبل الاستيراد.', [...commonEmployee, f('insurance_number', 'التأميني', ['رقم التأمين']), f('phone', 'الهاتف'), f('actual_job', 'الوظيفة'), f('signature_date', 'تاريخ الإمضاء'), f('address', 'العنوان')]),
  source('mg.archives', 'MG', 'modern_gas', 'Archives', 'documents', 'supporting', 'جرد مستندات مودرن جاس، ويشمل بيانات النقابة والرخصة والحالة ونموذج 111.', [...archiveFields, f('union_card_license', 'كارنيه النقابه - الرخصه', ['كارنيه النقابة - الرخصة']), f('union_card', 'كارنيه النقابة', ['النقابة']), f('license', 'الرخصة'), f('archive_status', 'الحالة'), f('form_111_notes', 'نموذج 111 / ملاحظات'), f('box_number', 'رقم البوكس'), f('form_111', 'نموذح 111', ['نموذج 111'])]),
  source('mg.res', 'MG', 'modern_gas', 'RES.', 'resignations', 'supporting', 'سجلات الخروج والاستقالة؛ الوفاة تعامل كخروج في منطق س6.', resignationFields),
  source('mg.social-insurance', 'MG', 'modern_gas', 'Social.insurance', 'insurance_current', 'incomplete', 'تاب غير مكتمل (صف بيانات واحد)؛ لا يعتمد كمصدر تأميني فعلي مكتمل.', [...socialInsuranceFields, f('form_job_title', 'الوظيفة في الاستمارة')], false),
  source('mg.requests', 'MG', 'modern_gas', 'Requests', 'requests', 'supporting', 'طلبات الموظفين وحالتها.', requestFields),
  source('mg.medical', 'MG', 'modern_gas', 'Medical', 'medical', 'supporting', 'بيانات طبية إضافية تشمل التسليم وميعاد الكشف والموقع وكارنيه الزوجة؛ تواريخ الإصدار المتكررة تحتاج تعيينًا يدويًا.', [
    f('employee_name', 'اسم الموظف', ['الاسم']),
    f('actual_job', 'الوظيفة', ['المهنة']),
    f('national_id', 'الرقم القومي', ['القومي']),
    f('form_111', 'نموذج 111', ['111']),
    f('delivery_date', 'تاريخ التسليم'),
    f('appointment_date', 'ميعاد الكشف'),
    f('received_date', 'تاريخ الاستلام'),
    f('notes', 'ملاحظات'),
    f('actual_site', 'الموقع', ['الموقع الفعلي']),
    f('medical_card', 'بطاقة علاجية'),
    f('medical_issue_date', 'الريخ الاصدار'),
    f('private_medical', 'برايفيت ميديكال', ['برايفت ميديكال']),
    f('private_medical_issue_date', 'تاريخ الاصدار'),
    f('wife_card', 'كارنية الزوجة'),
    f('wife_card_issue_date', 'تاريخ الاصدار'),
  ]),
  source('mg.deductions', 'MG', 'modern_gas', 'Deductions', 'deductions', 'supporting', 'الاستقطاعات والمستفيدون.', deductionFields),
  source('mg.hr-letter', 'MG', 'modern_gas', 'HR Letter', 'hr_letter', 'supporting', 'خطاب الموارد البشرية ومؤشرات الأجر.', hrLetterFields),
  source('mg.received', 'MG', 'modern_gas', 'Received', 'documents', 'incomplete', 'هيدر فقط بلا بيانات؛ محفوظ في الكتالوج دون اعتباره مصدرًا محملًا.', [], false),

  source('eg.monthly-payroll', 'EG', 'uploaded_files', 'Payroll files', 'payroll', 'primary', 'ملفات المرتبات الشهرية؛ صافي التحويل هو مصدر صافي المرتب، ورؤوس الأعمدة تختلف بين الشهور.', payrollFields),
  source('mg.monthly-payroll', 'MG', 'uploaded_files', 'Payroll files', 'payroll', 'primary', 'ملفات مرتبات مودرن جاس الشهرية؛ قد تختلف أسماء الأعمدة وترتيبها عن غاز مصر.', payrollFields),
  source('eg.monthly-insurance-invoices', 'EG', 'uploaded_files', 'Insurance invoices', 'insurance_invoice', 'supporting', 'فواتير التأمينات الشهرية التاريخية؛ لا تستخدم كمصدر للحالة التأمينية الحالية قبل اعتماد دورها النهائي.', insuranceInvoiceFields),
  source('bank.adib', 'BANK', 'bank', 'adib', 'bank_master', 'supporting', 'بيانات الحساب البنكي؛ الرقم القومي مفتاح الربط عند توفره.', bankFields),
] as const;

/**
 * Database/New sheets can introduce normal employee identities.
 * RES may introduce a minimal, pending identity when a valid national ID exists,
 * so resignation-only people remain searchable; approval is still manual.
 */
export function canCreateEmployeeFromSource(source: Pick<SourceDefinition, 'kind'>): boolean {
  return source.kind === 'employee_master' ||
    source.kind === 'new_hires' ||
    source.kind === 'resignations';
}

export function getSourceDefinition(sourceId: string): SourceDefinition | undefined {
  return SOURCE_REGISTRY.find((item) => item.id === sourceId);
}

export function listEnabledSources(): SourceDefinition[] {
  return SOURCE_REGISTRY.filter((item) => item.enabled && item.authority !== 'excluded');
}

/** Returns only importable sources belonging to the account selected by the operator. */
export function listEnabledSourcesForCompany(companyCode: string): SourceDefinition[] {
  return listEnabledSources().filter((item) => item.company === companyCode);
}

/** Fixed Google workbook tabs must match their registered source; uploaded monthly files may use any tab name. */
export function isSourceSheetCompatible(source: Pick<SourceDefinition, 'spreadsheet' | 'tab'>, sheetName: string): boolean {
  return source.spreadsheet === 'uploaded_files' || source.tab === sheetName;
}

/** Validates the selected account and worksheet against the registered source. */
export function isSourceAssignmentCompatible(
  source: { company: string; spreadsheet: string; tab: string },
  selectedCompanyCode: string,
  selectedSheetName: string,
): boolean {
  return Boolean(selectedSheetName.trim()) &&
    source.company === selectedCompanyCode &&
    (source.spreadsheet === 'uploaded_files' || source.tab === selectedSheetName);
}


export interface PersistedSourceDefinition {
  id: string;
  company_code: string;
  spreadsheet_key: string;
  tab_name: string;
  source_kind: string;
  authority: string;
  is_enabled: boolean;
}

/** Validates persisted source identity and the operator's account/tab assignment. */
export function validateSourceAssignment(
  registered: SourceDefinition,
  persisted: PersistedSourceDefinition,
  selectedCompanyCode: string,
  selectedSheetName: string,
): 'SOURCE_REGISTRY_DATABASE_DRIFT' | 'SOURCE_ACCOUNT_MISMATCH' | 'SOURCE_TAB_MISMATCH' | null {
  if (
    persisted.id !== registered.id ||
    persisted.company_code !== registered.company ||
    persisted.spreadsheet_key !== registered.spreadsheet ||
    persisted.tab_name !== registered.tab ||
    persisted.source_kind !== registered.kind ||
    persisted.authority !== registered.authority ||
    persisted.is_enabled !== registered.enabled
  ) return 'SOURCE_REGISTRY_DATABASE_DRIFT';

  if (registered.company !== selectedCompanyCode) return 'SOURCE_ACCOUNT_MISMATCH';
  if (!isSourceAssignmentCompatible(registered, selectedCompanyCode, selectedSheetName)) {
    return 'SOURCE_TAB_MISMATCH';
  }
  return null;
}

/** Detects metadata drift between the typed registry and persisted source catalogue. */
export function getSourceRegistryDrift(
  persisted: readonly PersistedSourceDefinition[],
): string[] {
  const issues: string[] = [];
  const persistedById = new Map(persisted.map((item) => [item.id, item]));
  const registryIds = new Set(SOURCE_REGISTRY.map((item) => item.id));

  for (const definition of SOURCE_REGISTRY) {
    const row = persistedById.get(definition.id);
    if (!row) {
      issues.push(`missing_database_source:${definition.id}`);
      continue;
    }
    const expected = {
      company_code: definition.company,
      spreadsheet_key: definition.spreadsheet,
      tab_name: definition.tab,
      source_kind: definition.kind,
      authority: definition.authority,
      is_enabled: definition.enabled,
    };
    for (const [field, value] of Object.entries(expected)) {
      if (row[field as keyof PersistedSourceDefinition] !== value) {
        issues.push(`source_metadata_mismatch:${definition.id}:${field}`);
      }
    }
  }

  for (const row of persisted) {
    if (!registryIds.has(row.id)) issues.push(`unregistered_database_source:${row.id}`);
  }
  return issues;
}
