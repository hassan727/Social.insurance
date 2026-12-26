/**
 * One place that understands sheet headers. Sheet rows are stored with the headers the
 * user's file had (Arabic, with spelling variants such as الرقم القومى / القومي, الوظيفه /
 * الوظيفة, جيش / الجيش). The profile code reads fixed field names. canonicalizeRow connects
 * the two: it keeps every original header and ALSO adds the field name the profile expects,
 * by comparing normalized header text. A new header spelling is one line in HEADER_ALIASES,
 * not new code in each reader. Nothing is ever guessed from values: a header that matches
 * no alias stays as it is and is still shown in the all-sheets view.
 */

/** Arabic text normalization used for header and sheet-name comparison. */
export function normHeader(s: unknown): string {
  return String(s ?? '')
    .normalize('NFKC')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)) // Arabic-Indic digits
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0)) // Persian digits
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // tashkeel, tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\s_\-.:/\\()]+/g, '')
    .toLowerCase();
}

/** Profile field name -> header spellings (normalization makes ى/ي, ة/ه, أ/ا, spaces equal). */
export const HEADER_ALIASES: Record<string, string[]> = {
  employee_code: ['code', 'emp code', 'employee code', 'emp id', 'emp no', 'emp number', 'employee id', 'employee no', 'employee number', 'staff id', 'staff no', 'performance no', 'performance number', 'performance code', 'perf no', 'perf code', 'الكود', 'كود الحساب', 'كود', 'كود الاداء', 'رقم اداء', 'رقم الاداء', 'employee_code', 'code'],
  employee_name: ['name', 'full name', 'fullname', 'employee', 'emp name', 'staff name', 'insured name', 'الاسم', 'اسم الموظف', 'اسم المؤمن عليه', 'employee_name', 'name'],
  national_id: ['national id', 'nationalid', 'national no', 'national number', 'nid', 'nat id', 'id number', 'id no', 'id num', 'identity number', 'identity no', 'civil id', 'القومي', 'الرقم القومي', 'الرقم القومى', 'الرقم القومي ', 'رقم قومي', 'national_id', 'nid'],
  job_title: ['job', 'job title', 'position', 'title', 'designation', 'occupation', 'role', 'profession', 'الوظيفة', 'الوظيفه', 'المهنة', 'job_title'],
  region: ['region', 'area', 'zone', 'location', 'site', 'المنطقة', 'المنطقه', 'الموقع', 'region'],
  department: ['department', 'dept', 'division', 'section', 'الادارة', 'الاداره', 'القسم', 'department'],
  address: ['address', 'home address', 'العنوان', 'address'],
  phone_number: ['phone', 'phone no', 'phone number', 'phone num', 'mobile', 'mobile no', 'mobile number', 'mobile num', 'cell', 'cell phone', 'tel', 'tel no', 'telephone', 'telephone number', 'contact number', 'contact no', 'whatsapp', 'رقم الهاتف', 'الهاتف', 'التليفون', 'رقم التليفون', 'الموبايل', 'رقم الموبايل', 'phone_number', 'phone'],
  status: ['status', 'employee status', 'work status', 'الحالة', 'الحاله', 'status'],
  note: ['notes', 'remarks', 'remark', 'comment', 'comments', 'NOTE', 'note', 'ملاحظات', 'ملاحضات', 'ملاحظة'],
  hire_date: ['hire date', 'hiring date', 'join date', 'joining date', 'start date', 'date of hire', 'تاريخ استلام العمل', 'تاريخ التعيين', 'hire_date'],
  actual_site: ['الموقع الفعلى', 'الموقع الفعلي', 'actual_site'],
  // insurance
  insurance_number: ['insurance no', 'insurance number', 'insurance num', 'insurance id', 'ins no', 'ins number', 'ins num', 'social insurance number', 'social insurance no', 'social insurance id', 'social security number', 'social security no', 'si number', 'si no', 'si num', 'si id', 'ssn', 'الرقم التأميني للمؤمن علية', 'الرقم التأميني للمؤمن عليه', 'الرقم التأميني', 'الرقم التامينى', 'الرقم التاميني', 'رقم التأمين', 'insurance_number'],
  insurance_status: ['insurance status', 'ins status', 'si status', 'الحالة التأمينية', 'الحاله التامينيه', 'الحاله التامينية', 'insurance_status'],
  insurance_salary: ['insurance salary', 'insured salary', 'insurance wage', 'ins salary', 'si salary', 'الاجر التأميني', 'الاجر التامينى', 'insurance_salary'],
  insurance_job_title: ['insurance job', 'insurance job title', 'insurance position', 'insurance profession', 'ins job', 'si job', 'الوظيفة في التأمينات', 'الوظيفه في التامينات', 'الوظيفه فى التامينات', 'insurance_job_title'],
  subscription_start_date: ['subscription start date', 'insurance start date', 'si start date', 'تاريخ بداية الاشتراك', 'تاريخ بدايه الاشتراك', 'subscription_start_date'],
  supply_method: ['طريقة التوريد', 'طريقه التوريد', 'supply_method'],
  crm_number: ['رقم ال CRM', 'رقم CRM', 'crm_number'],
  // archives
  contract: ['العقد', 'contract'],
  id_card: ['صورة بطاقة', 'صوره بطاقه', 'صوره البطاقه', 'صورة البطاقة', 'id_card'],
  qualification: ['المؤهل', 'مؤهل', 'qualification'],
  military: ['الجيش', 'جيش', 'military'],
  birth_certificate: ['شهادة ميلاد', 'شهاده ميلاد', 'birth_certificate'],
  work_permit: ['كعب عمل', 'work_permit'],
  criminal_record: ['فيش جنائي', 'فيش جنائى', 'criminal_record'],
  photos: ['صور شخصية', 'صور شخصيه', 'photos'],
  skill_test: ['قياس مهارة', 'قياس مهاره', 'skill_test'],
  // medical
  exam_111: ['111', 'نموذج 111', 'exam_111'],
  medical_card: ['بطاقة علاجية', 'بطاقه علاجيه', 'medical_card'],
  receive_date: ['تاريخ الاستلام', 'receive_date'],
  issue_date: ['تاريخ الاصدار', 'تاريخ الإصدار', 'issue_date'],
  send_date: ['تاريخ الارسال', 'send_date'],
  batch: ['الدفعة', 'الدفعه', 'batch'],
  private_medical: ['برايفت ميديكال', 'private_medical'],
  // incoming insurance / resignation / work-insurance / HR letter / bank / misc, from the real headers in use
  company_account: ['account', 'company', 'company account', 'client', 'الحساب', 'الشركة', 'الشركه', 'company_account'],
  form_type: ['نوع الاستمارة', 'نوع الاستماره', 'form_type'],
  subscription_end_date: ['تاريخ نهاية الاشتراك', 'تاريخ نهايه الاشتراك', 'subscription_end_date'],
  termination_reason: ['سبب الانتهاء', 'سبب الانتهاء', 'termination_reason'],
  supply_date: ['تاريخ التوريد', 'supply_date'],
  resignation_date: ['resignation date', 'termination date', 'تاريخ الاستقالة', 'تاريخ الاستقاله', 'resignation_date'],
  resignation_type: ['نوع الاستقالة', 'نوع الاستقاله', 'resignation_type'],
  last_working_day: ['last working day', 'last day', 'lwd', 'اخر يوم عمل', 'آخر يوم عمل', 'last_working_day'],
  work_months: ['عدد اشهر العمل', 'عدد أشهر العمل', 'work_months'],
  gross_salary: ['الاجر الشامل', 'الأجر الشامل', 'gross_salary'],
  last_month_wage: ['اجر اخر شهر', 'أجر آخر شهر', 'last_month_wage'],
  avg_q1: ['متوسط Q1', 'avg_q1'],
  avg_q2: ['متوسط Q2', 'avg_q2'],
  signature_date: ['تاريخ الامضاء', 'تاريخ الإمضاء', 'signature_date'],
  delivery_date: ['تاريخ التسليم', 'delivery_date'],
  exam_date: ['ميعاد الكشف', 'exam_date'],
  renewal_1: ['التجديد الاول', 'التجديد الأول', 'renewal_1'],
  renewal_2: ['التجديد التاني', 'التجديد التانى', 'renewal_2'],
  saib: ['SAIB'], cib: ['CIB'], adib: ['ADIB'], dopay: ['DOPAY'], bank_transfer: ['Bank Transfer'],
  attendance_days: ['attendance days', 'days attended', 'working days', 'ايام الحضور', 'عدد ايام الحضور', 'عدد أيام الحضور', 'attendance_days'],
  net_transfer: ['net transfer', 'net salary', 'net pay', 'transfer amount', 'صافى التحويل', 'صافي التحويل', 'net_transfer'],
  work_site: ['موقع العمل', 'work_site'],
  // "final" columns of the payroll/insurance files are their own fields, never mixed into the plain ones
  job_title_final: ['الوظيفة نهائي', 'الوظيفه نهائي'],
  region_final: ['المنطقة نهائي', 'المنطقه نهائي'],
  department_final: ['الادارة نهائي', 'الاداره نهائي'],
  facility_name: ['اسم المنشأة', 'اسم المنشاه'],
  facility_number: ['رقم المنشأة', 'رقم المنشاه'],
  wage_start_date: ['تاريخ بداية الاجر', 'تاريخ بدايه الاجر'],
  wage_value: ['قيمة الاجر', 'قيمه الاجر'],
  period_start_date: ['تاريخ بداية المدة', 'تاريخ بداية المده'],
  // requests / deductions
  request: ['الطلب', 'request'],
  recipient: ['المستلم', 'recipient'],
  date: ['التاريخ', 'date'],
  deduction_type: ['نوع الاستقطاع', 'deduction_type'],
  amount: ['المبلغ', 'amount'],
  beneficiary: ['المستفيد', 'beneficiary'],
};

const ALIAS_INDEX: Map<string, string> = (() => {
  const m = new Map<string, string>();
  for (const [field, list] of Object.entries(HEADER_ALIASES)) {
    for (const a of [field, ...list]) {
      const k = normHeader(a);
      if (k && !m.has(k)) m.set(k, field);
    }
  }
  return m;
})();

export function fieldForHeader(header: string): string | null {
  const direct = ALIAS_INDEX.get(normHeader(header));
  if (direct) return direct;
  // Mixed Arabic/English headers such as "رقم الهاتف / Phone" or "Mobile (الموبايل)": try each part;
  // accepted only when every recognised part points to the SAME field (otherwise it stays unmapped).
  const parts = String(header ?? '').split(/[\/|()\[\]،,؛;]+|\s[-–—]\s/).map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const fields = new Set<string>();
  for (const part of parts) { const f = ALIAS_INDEX.get(normHeader(part)); if (f) fields.add(f); }
  return fields.size === 1 ? [...fields][0] : null;
}

/**
 * Original row + canonical field names. Original headers always win and are never removed;
 * a canonical name is added only when the row does not already have it AND only from a
 * non-empty value (an empty duplicate header like a second blank column cannot hide a value).
 */
export function canonicalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  for (const [h, v] of Object.entries(row)) {
    const f = fieldForHeader(h);
    if (!f) continue;
    const empty = v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
    if (empty) continue;
    const cur = out[f];
    const curEmpty = cur === undefined || cur === null || (typeof cur === 'string' && cur.trim() === '');
    if (curEmpty) out[f] = v;
  }
  return out;
}

/** "ارقام وارد التامين (من EGYPT GAS)" -> "ارقام وارد التامين": one sheet, per-account copies. */
export function baseSheetName(name: string): string {
  return String(name || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
}

/** Sheet-name equality that survives spelling variants and trailing spaces. */
export function sameSheet(a: string, b: string): boolean {
  return normHeader(baseSheetName(a)) === normHeader(baseSheetName(b));
}

/**
 * One Egyptian mobile number on screen, eleven digits starting 01 (Hassan, 2026-12-16).
 *
 * The stored value is never changed — the sheet keeps whatever it wrote. This is the
 * display shape only:
 *   • 10 digits starting with 1        → a 0 in front        1277174015 → 01277174015
 *   • +20 / 0020 in front              → drop it, put the 0  +201277174015 → 01277174015
 *   • 11 digits starting with 01       → as it is
 *   • anything else (fewer than 10 digits, letters, a landline, a value with a
 *     separator) → shown exactly as stored. No guessing, and no number invented
 *     for a cell that does not hold one.
 */
export function displayPhone(v: unknown): string {
  const s = String(v ?? '').trim();
  // A zero a sheet wrote is shown as it is (ChatGPT/Hassan, 2026-12-26): hiding it
  // made a real cell disappear from the card. Only a dash or an em dash is empty.
  if (!s || ['-', '—'].includes(s)) return '';
  // A country code is dropped only when the rest is a full 10-digit number.
  const local = s.replace(/^(\+20|0020)/, '').replace(/[\s-]/g, '');
  if (local !== s && /^1\d{9}$/.test(local)) return '0' + local;
  if (/^01\d{9}$/.test(s)) return s;
  if (/^1\d{9}$/.test(s)) return '0' + s;
  return s;
}

/** The stored shapes a phone can be searched by: what the sheet wrote and what is shown. */
export function phoneSearchForms(v: unknown): string[] {
  const raw = String(v ?? '').trim();
  const shown = displayPhone(raw);
  const digits = raw.replace(/\D/g, '');
  const out = new Set<string>([raw, shown, digits]);
  if (digits.startsWith('20') && digits.length === 12) out.add(digits.slice(2));
  if (shown.startsWith('0')) out.add(shown.slice(1));
  return [...out].filter(Boolean);
}

const HIDDEN_HEADERS = new Set(['nid_match_basis', 'nid_as_written']);

export interface EmployeeSheetView {
  sheet_name: string;
  display_name: string;
  account_id: number | null;
  /** original headers present in at least one row, in first-seen order, helper columns removed */
  headers: string[];
  rows: Record<string, unknown>[];
}

/** Every sheet the employee appears in, every row, original headers. Nothing is dropped or renamed. */
export function buildEmployeeSheetViews(
  recs: Array<{ row_data: Record<string, unknown>; dynamic_sheets?: { sheet_name?: string; display_name?: string; account_id?: number | null } | null }>,
): EmployeeSheetView[] {
  const byKey = new Map<string, EmployeeSheetView>();
  for (const r of recs) {
    const ds = r.dynamic_sheets;
    const name = baseSheetName(ds?.sheet_name || 'unknown');
    const acc = ds?.account_id ?? null;
    const key = `${normHeader(name)}|${acc ?? ''}`;
    let v = byKey.get(key);
    if (!v) {
      v = { sheet_name: name, display_name: ds?.display_name || name, account_id: acc, headers: [], rows: [] };
      byKey.set(key, v);
    }
    const row: Record<string, unknown> = {};
    for (const [h, val] of Object.entries(r.row_data || {})) {
      if (HIDDEN_HEADERS.has(h)) continue;
      row[h] = val;
      if (!v.headers.includes(h)) v.headers.push(h);
    }
    v.rows.push(row);
  }
  return [...byKey.values()];
}

export type HeaderStatus = 'mapped' | 'unmapped' | 'similar' | 'duplicate';
export interface HeaderCoverageItem {
  header: string;
  field: string | null;
  status: HeaderStatus;
  /** for "similar": the field whose alias differs by one character (a human decides, never auto-mapped) */
  suggestion?: string;
  count?: number;
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Coverage of the real headers of ONE sheet: mapped (an alias matches), duplicate (two headers of
 * this sheet map to the same field, so one of them is a second/shifted copy), similar (one
 * character away from a known alias: shown for review, never mapped by itself) and unmapped
 * (kept as they are; still displayed in the all-sheets view and never dropped).
 */
export function classifyHeaders(headers: Array<{ header: string; count?: number }>): HeaderCoverageItem[] {
  const out: HeaderCoverageItem[] = [];
  const seen = new Map<string, string>();
  for (const { header, count } of headers) {
    const field = fieldForHeader(header);
    if (field) {
      const dupOf = seen.get(field);
      if (!dupOf) seen.set(field, header);
      out.push({ header, field, status: dupOf && dupOf !== header ? 'duplicate' : 'mapped', count });
      continue;
    }
    const n = normHeader(header);
    let suggestion: string | undefined;
    if (n.length >= 5) {
      for (const [k, f] of ALIAS_INDEX) { if (k.length >= 5 && editDistanceAtMostOne(n, k)) { suggestion = f; break; } }
    }
    out.push({ header, field: null, status: suggestion ? 'similar' : 'unmapped', suggestion, count });
  }
  return out;
}


/** One number on a card: the value as shown, and the sheets that carried it. */
export type PhoneValue = {
  /** the number in display shape: eleven digits starting 01 when the stored value allows it */
  value: string;
  /** the sheets that carried this number, in the order they were read */
  sources: string[];
};

/**
 * Group phone rows into distinct numbers (Hassan, 2026-12-16). Values that are the
 * same number after displayPhone appear once, carrying every sheet that had them;
 * different numbers all appear; nothing is picked and nothing is dropped.
 */
export function mergePhones(
  rows: Array<{ value?: string | null; source_sheet?: string | null }>
): PhoneValue[] {
  const out: PhoneValue[] = [];
  const index = new Map<string, number>();
  for (const r of rows) {
    const shown = displayPhone(r.value);
    if (!shown) continue;
    const at = index.get(shown);
    const source = String(r.source_sheet ?? '').trim();
    if (at === undefined) {
      index.set(shown, out.length);
      out.push({ value: shown, sources: source ? [source] : [] });
    } else if (source && !out[at].sources.includes(source)) {
      out[at].sources.push(source);
    }
  }
  return out;
}

/** All numbers on one line, separated by «، » — the list and the export. */
export function phonesAsText(list: PhoneValue[] | undefined | null, fallback?: string | null): string {
  const values = (list ?? []).map((p) => p.value).filter(Boolean);
  if (values.length) return values.join('، ');
  return displayPhone(fallback) || '';
}
