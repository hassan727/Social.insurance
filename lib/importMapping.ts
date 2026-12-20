// Header-tolerant column mapping for monthly files.
import { dateOnly } from './dateOnly';
//
// A file is never refused or mis-read because a header is written a little
// differently. Each column is matched in this order, and the result says which
// step decided it:
//   1. exact      the header equals a known header character for character
//   2. synonym    equal after folding spaces, marks, hamza, ى/ي, ة/ه, case; or a
//                 known synonym (Arabic or English) is the start of the header
//   3. content    what the column holds: 14-digit values are a national id, dates
//                 are a date, a unique numeric short column is a performance code ...
//   4. position   last resort, only for a known template, by column index
// Pure functions: no database, no file access, so they are easy to test.

export type FieldKey =
  | 'employee_code'
  | 'national_id'
  | 'employee_name'
  | 'insurance_number'
  | 'job_title'
  | 'region'
  | 'department'
  | 'hire_date'
  | 'end_date'
  | 'insurance_status'
  | 'insured_wage'
  | 'employee_share'
  | 'employer_share'
  | 'total_contribution'
  | 'salary'
  | 'gross_total'
  | 'adjustments'
  | 'incentive'
  | 'deductions'
  | 'net_pay'
  | 'attendance_days'
  | 'sap_code'
  | 'form_type'
  | 'request_date';

export type MatchMethod = 'exact' | 'synonym' | 'content' | 'position' | 'none';

export interface MappedColumn {
  index: number;
  header: string;
  field: FieldKey | null;
  method: MatchMethod;
  confidence: number; // 0..1
  reason: string;
}

export interface MappingResult {
  columns: MappedColumn[];
  missingRequired: FieldKey[];
  /** true when the import can run with no correction */
  autoAccepted: boolean;
  warnings: string[];
  signature: string;
}

export interface PositionTemplate {
  name: string;
  /** field per column index; null leaves a column unmapped */
  fields: (FieldKey | null)[];
}

export type FileKind = 'payroll' | 'insurance' | 'incoming_insurance';

export const REQUIRED_FIELDS: Record<FileKind, FieldKey[]> = {
  payroll: ['employee_code'],
  insurance: ['employee_code'],
  incoming_insurance: ['employee_code'],
};

/** Fields a report needs to be worth anything; missing ones are warned about. */
export const EXPECTED_FIELDS: Record<FileKind, FieldKey[]> = {
  payroll: ['employee_code', 'employee_name'],
  insurance: ['employee_code', 'national_id'],
  incoming_insurance: ['employee_code', 'national_id'],
};

/** Folds a header so small spelling differences do not matter. */
export function foldHeader(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .toLowerCase()
    .replace(/[^a-z0-9\u0621-\u064A]/g, '');
}

// Known headers per field. Adding a spelling here is the only change a new file
// ever needs. Every entry is matched whole (step 1 and 2) and, when it is at
// least 4 letters, as the start of a header (step 2 as well), so
// «حصة الموظف 11%» still lands on employee_share.
const SYNONYMS: Record<FieldKey, string[]> = {
  employee_code: [
    'رقم الاداء', 'رقم الاداء الجديد', 'رقم الاداء الجدي', 'رقم اداء', 'كود الاداء', 'الكود',
    'الكود', 'رقم الموظف', 'employee code', 'emp code', 'code', 'performance code', 'performance no', 'employee id',
  ],
  national_id: [
    'الرقم القومي', 'رقم قومي', 'الرقم القومي للموظف', 'القومي', 'رقم البطاقه',
    'national id', 'nid', 'national number', 'id number',
  ],
  employee_name: ['الاسم', 'اسم الموظف', 'الموظف', 'اسم العامل', 'name', 'employee name', 'full name'],
  insurance_number: [
    'الرقم التاميني', 'رقم التامين', 'رقم تاميني', 'insurance number', 'insurance no', 'social number',
  ],
  job_title: ['الوظيفه', 'المهنه', 'المسمي الوظيفي', 'job', 'job title', 'position', 'title'],
  region: ['الموقع', 'موقع العمل', 'تحديث الموقع', 'المنطقه', 'الفرع', 'location', 'site', 'region'],
  department: ['الاداره', 'القسم', 'department', 'dept'],
  hire_date: ['تاريخ الالتحاق بالعمل', 'تاريخ الالتحاق', 'تاريخ التعيين', 'تاريخ المباشره', 'hire date', 'join date', 'start date'],
  end_date: ['تاريخ الانقطاع', 'تاريخ ترك العمل', 'تاريخ الاستقاله', 'end date', 'termination date'],
  insurance_status: ['الحاله التامينيه', 'حاله التامين', 'insurance status'],
  insured_wage: [
    'الاجر الشهري التاميني', 'الاجر التاميني', 'اجر الاشتراك', 'insured wage', 'insurance wage', 'subscription wage',
  ],
  employee_share: ['حصه الموظف', 'حصه العامل', 'employee share', 'worker share'],
  employer_share: ['حصه الشركه', 'حصه صاحب العمل', 'employer share', 'company share'],
  total_contribution: ['اجمالي مبلغ الاشتراك الشهري', 'اجمالي مبلغ الاشتراك', 'اجمالي الاشتراك', 'total contribution'],
  salary: ['المرتب', 'المرتب', 'مرتب', 'مرتب شهر', 'الاجر', 'salary', 'basic salary', 'wage'],
  gross_total: ['الاجمالي', 'اجمالي المستحق', 'الاجمالى', 'اجمالى المستحق', 'total'],
  adjustments: ['تسويات', 'اضافة تسوية / ارباح', 'تسويه', 'adjustments', 'adjustment'],
  incentive: ['حافز نص الشهر', 'حافز', 'incentive', 'bonus'],
  deductions: ['خصم سلفة / نفقة', 'خصو سلفة /نفقة', 'خصم سلفه', 'سلف', 'خصم', 'deductions', 'deduction'],
  net_pay: ['صافي التحويل', 'صافي المرتب', 'الصافي', 'net', 'net pay', 'net salary'],
  attendance_days: ['عدد ايام الحضور', 'ايام الحضور', 'ايام العمل', 'attendance days', 'days'],
  sap_code: ['كود sap', 'sap', 'sap code', 'كود الساب'],
  form_type: ['نوع الاستماره', 'form type', 'form'],
  request_date: ['تاريخ الطلب', 'request date'],
};

// Headers that are known but not imported. Showing them as "known, not needed"
// is clearer than calling them unmatched.
const IGNORED: { key: string; reason: string }[] = [
  { key: 'م', reason: 'مسلسل، غير مطلوب' },
  { key: '#', reason: 'مسلسل، غير مطلوب' },
  { key: 'note', reason: 'ملاحظة، لا تُنقل' },
  { key: 'notep', reason: 'ملاحظة، لا تُنقل' },
  { key: 'ملاحظات', reason: 'ملاحظة، لا تُنقل' },
  { key: 'accountnumber', reason: 'حساب بنكي، لا يُنقل' },
  { key: 'cibaccount', reason: 'حساب بنكي، لا يُنقل' },
  { key: 'saibaccount', reason: 'حساب بنكي، لا يُنقل' },
  { key: 'adib', reason: 'حساب بنكي، لا يُنقل' },
  { key: 'dobay', reason: 'حساب بنكي، لا يُنقل' },
  { key: 'نوعالحساب', reason: 'حساب بنكي، لا يُنقل' },
  { key: 'holdcash', reason: 'حساب بنكي، لا يُنقل' },
  { key: 'cibp', reason: 'حساب بنكي، لا يُنقل' },
  { key: 'saibp', reason: 'حساب بنكي، لا يُنقل' },
  { key: 'adibp', reason: 'حساب بنكي، لا يُنقل' },
];

const FOLDED = (() => {
  const exact = new Map<string, FieldKey>();
  const folded = new Map<string, FieldKey>();
  const ordered: { key: string; field: FieldKey }[] = [];
  (Object.keys(SYNONYMS) as FieldKey[]).forEach((field) => {
    SYNONYMS[field].forEach((s) => {
      if (!exact.has(s.trim())) exact.set(s.trim(), field);
      const f = foldHeader(s);
      if (f && !folded.has(f)) folded.set(f, field);
      if (f) ordered.push({ key: f, field });
    });
  });
  // longest first so «اجمالي مبلغ الاشتراك» wins over «اجمالي»
  ordered.sort((a, b) => b.key.length - a.key.length);
  const ignored = new Map<string, string>();
  IGNORED.forEach((i) => ignored.set(foldHeader(i.key), i.reason));
  return { exact, folded, ordered, ignored };
})();

// ---------- content detection ----------

const NID_RE = /^\d{14}$/;
const AR_LETTER = /[\u0621-\u064A]/;

function toText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return dateOnly(v) ?? '';
  return String(v).trim();
}

function looksLikeDate(t: string): boolean {
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return true;
  if (/^\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}$/.test(t)) return true;
  return false;
}

interface ColumnStats {
  filled: number;
  nid: number;
  date: number;
  shortInt: number; // 4 to 6 digit integers
  insNo: number; // digits only; length is never a criterion (owner rule, 2026-12-13)
  amount: number;
  arabicName: number; // at least 3 words with Arabic letters
  distinct: number;
  shortIntTexts: string[];
}

export function columnStats(values: unknown[]): ColumnStats {
  const s: ColumnStats = { filled: 0, nid: 0, date: 0, shortInt: 0, insNo: 0, amount: 0, arabicName: 0, distinct: 0, shortIntTexts: [] };
  const seen = new Set<string>();
  for (const raw of values) {
    const t = toText(raw);
    if (!t || t === '-' || t.toLowerCase() === 'no') continue;
    s.filled++;
    seen.add(t);
    if (NID_RE.test(t)) s.nid++;
    else if (looksLikeDate(t)) s.date++;
    else if (/^\d{4,6}$/.test(t)) {
      s.shortInt++;
      s.shortIntTexts.push(t);
    }
    else if (/^\d+$/.test(t)) s.insNo++;
    else if (/^-?\d+([.,]\d+)?$/.test(t)) s.amount++;
    else if (AR_LETTER.test(t) && t.split(/\s+/).length >= 3) s.arabicName++;
  }
  s.distinct = seen.size;
  return s;
}

function contentGuess(st: ColumnStats): { field: FieldKey; confidence: number; reason: string } | null {
  if (st.filled < 3) return null;
  const r = (n: number) => n / st.filled;
  const unique = st.distinct / st.filled >= 0.9;
  if (r(st.nid) >= 0.6) return { field: 'national_id', confidence: Math.min(0.95, r(st.nid)), reason: `${Math.round(r(st.nid) * 100)}% من القيم 14 رقم` };
  if (r(st.date) >= 0.6) return { field: 'hire_date', confidence: 0.55, reason: `${Math.round(r(st.date) * 100)}% من القيم تواريخ` };
  // a money column can also be 4 to 6 digit integers, so a code column must
  // look like an id: same digit count, and not a run of round numbers.
  const ints = st.shortIntTexts;
  const sameLength = ints.length > 0 && ints.filter((t) => t.length === ints[0].length).length / ints.length >= 0.8;
  const round = ints.length > 0 && ints.filter((t) => t.endsWith('0')).length / ints.length >= 0.3;
  if (r(st.shortInt) >= 0.8 && unique && sameLength && !round) {
    return { field: 'employee_code', confidence: 0.75, reason: 'أرقام 4 إلى 6 خانة ومختلفة وبنفس عدد الخانات' };
  }
  if (r(st.arabicName) >= 0.6) return { field: 'employee_name', confidence: 0.8, reason: 'نص عربي 3 كلمات أو أكتر' };
  if (r(st.insNo) >= 0.8 && unique) return { field: 'insurance_number', confidence: 0.6, reason: 'أرقام مختلفة بكل الخانات' };
  return null;
}

// ---------- main entry ----------

export interface MapOptions {
  kind: FileKind;
  /** a saved choice from an earlier upload: column header (folded) -> field */
  remembered?: Record<string, FieldKey | null>;
  templates?: PositionTemplate[];
  /** how many data rows to inspect for content detection (default: all given) */
  sampleSize?: number;
}

/** A short, stable id for a file layout: the folded headers in order. */
export function fileSignature(headers: unknown[]): string {
  const folded = headers.map((h) => foldHeader(h)).join('|');
  let hash = 5381;
  for (let i = 0; i < folded.length; i++) hash = ((hash << 5) + hash + folded.charCodeAt(i)) | 0;
  return `${headers.length}c-${(hash >>> 0).toString(16)}`;
}

export function mapColumns(headers: unknown[], sampleRows: unknown[][], options: MapOptions): MappingResult {
  const warnings: string[] = [];
  const rows = options.sampleSize ? sampleRows.slice(0, options.sampleSize) : sampleRows;
  const cols: MappedColumn[] = headers.map((h, index) => ({
    index,
    header: toText(h),
    field: null,
    method: 'none' as MatchMethod,
    confidence: 0,
    reason: 'غير معروف',
  }));
  const stats = headers.map((_, i) => columnStats(rows.map((r) => r[i])));

  const ignoredIdx = new Set<number>();
  const claim = (c: MappedColumn, field: FieldKey, method: MatchMethod, confidence: number, reason: string) => {
    c.field = field;
    c.method = method;
    c.confidence = confidence;
    c.reason = reason;
  };

  // a saved choice from an earlier upload of the same layout wins
  if (options.remembered) {
    for (const c of cols) {
      const key = foldHeader(c.header);
      if (key && Object.prototype.hasOwnProperty.call(options.remembered, key)) {
        const f = options.remembered[key];
        if (f) claim(c, f, 'exact', 1, 'محفوظ من رفعة سابقة');
      }
    }
  }

  // steps 1 and 2: header text
  for (const c of cols) {
    if (c.field || !c.header) continue;
    const exact = FOLDED.exact.get(c.header.trim());
    if (exact) {
      claim(c, exact, 'exact', 1, 'العنوان مطابق حرفيًا');
      continue;
    }
    const folded = foldHeader(c.header);
    if (!folded) continue;
    const eq = FOLDED.folded.get(folded);
    if (eq) {
      claim(c, eq, 'synonym', 0.95, 'العنوان مطابق لصيغة معروفة');
      continue;
    }
    const starts = FOLDED.ordered.find((o) => o.key.length >= 4 && folded.startsWith(o.key));
    if (starts) {
      claim(c, starts.field, 'synonym', 0.8, 'العنوان بيبدأ باسم معروف');
      continue;
    }
    const ignored = FOLDED.ignored.get(folded);
    if (ignored) {
      c.reason = ignored;
      ignoredIdx.add(c.index);
    }
  }

  // step 3: content, only for columns the header did not explain
  for (const c of cols) {
    if (c.field || ignoredIdx.has(c.index)) continue;
    const g = contentGuess(stats[c.index]);
    if (g) claim(c, g.field, 'content', g.confidence, g.reason);
  }

  // step 4: position, only for a known template and only on columns still open
  if (options.templates) {
    for (const t of options.templates) {
      if (t.fields.length !== cols.length) continue;
      const taken = new Set(cols.filter((c) => c.field).map((c) => c.field));
      cols.forEach((c, i) => {
        const f = t.fields[i];
        if (!c.field && !ignoredIdx.has(c.index) && f && !taken.has(f)) {
          claim(c, f, 'position', 0.4, `العمود ${i + 1} في قالب «${t.name}»`);
          taken.add(f);
        }
      });
    }
  }

  // the same field claimed twice (two national id columns): keep the fuller column
  const byField = new Map<FieldKey, MappedColumn[]>();
  for (const c of cols) if (c.field) byField.set(c.field, [...(byField.get(c.field) ?? []), c]);
  byField.forEach((list, field) => {
    if (list.length < 2) return;
    const score = (c: MappedColumn) => {
      const st = stats[c.index];
      const ok = field === 'national_id' ? st.nid : st.filled;
      return ok * 1000 + c.confidence * 100 - c.index;
    };
    const sorted = [...list].sort((a, b) => score(b) - score(a));
    const keep = sorted[0];
    sorted.slice(1).forEach((d) => {
      d.field = null;
      d.method = 'none';
      d.confidence = 0;
      d.reason = `مكرر مع العمود ${keep.index + 1} («${keep.header}»)، غير مستخدم`;
    });
    warnings.push(`«${keep.header}» اتختار لـ${field}، و${sorted.length - 1} عمود مكرر اتساب.`);
  });

  // a header name must not contradict what the column holds
  for (const c of cols) {
    if (!c.field) continue;
    const st = stats[c.index];
    if (st.filled < 10) continue;
    if (c.field === 'national_id' && st.nid / st.filled < 0.2) {
      warnings.push(`عمود «${c.header}» مسمّى رقم قومي، لكن أغلب قيمه ليست 14 رقمًا.`);
    }
    if (c.field === 'employee_code' && st.nid / st.filled > 0.6) {
      warnings.push(`عمود «${c.header}» متسمّى كود لكن قيمه أرقام قومية.`);
    }
  }

  const present = new Set(cols.map((c) => c.field));
  const missingRequired = REQUIRED_FIELDS[options.kind].filter((f) => !present.has(f));
  for (const f of EXPECTED_FIELDS[options.kind]) {
    if (!present.has(f) && !missingRequired.includes(f)) warnings.push(`لا يوجد عمود واضح لـ${f} في هذا الملف.`);
  }
  const weak = cols.filter((c) => c.field && c.confidence < 0.5).map((c) => c.field as FieldKey);
  return {
    columns: cols,
    missingRequired,
    autoAccepted: missingRequired.length === 0 && weak.length === 0,
    warnings,
    signature: fileSignature(headers),
  };
}

/**
 * Find the header row: the row among the first 15 with the most cells that look
 * like a known header, so a title line above the header does not break the file.
 */
export function findHeaderRow(rows: unknown[][]): number {
  let best = 0;
  let bestScore = -1;
  rows.slice(0, 15).forEach((row, i) => {
    let score = 0;
    row.forEach((cell) => {
      const f = foldHeader(cell);
      if (!f) return;
      if (FOLDED.folded.has(f) || FOLDED.ordered.some((o) => o.key.length >= 4 && f.startsWith(o.key))) score++;
    });
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return bestScore > 0 ? best : 0;
}

/**
 * Reads one field out of a stored row, whatever spelling its header had.
 *
 * The monthly tables keep the file's own header text as the key, and the same
 * figure arrives written several ways («الاجر التأميني», «الأجر الشهرى التأميني»,
 * «حصة الموظف 11%» ...). Resolving the key through the same synonym table that
 * maps the import means the reports stop depending on one exact spelling.
 */
export function readFieldValue(raw: Record<string, unknown> | null | undefined, field: FieldKey): unknown {
  if (!raw) return undefined;
  const folded = new Map<string, unknown>();
  for (const [k, v] of Object.entries(raw)) {
    if (v === null || v === undefined || String(v).trim() === '') continue;
    const f = foldHeader(k);
    if (f && !folded.has(f)) folded.set(f, v);
  }
  const names = SYNONYMS[field] ?? [];
  for (const name of names) {
    const f = foldHeader(name);
    if (f && folded.has(f)) return folded.get(f);
  }
  const ordered = names.map((n) => foldHeader(n)).filter((f) => f.length >= 4).sort((a, b) => b.length - a.length);
  for (const key of ordered) {
    for (const [f, v] of folded) {
      if (f.startsWith(key)) return v;
    }
  }
  return undefined;
}

/** The same read, as a number, with Arabic digits, commas and stray text removed. */
export function readNumberField(raw: Record<string, unknown> | null | undefined, field: FieldKey): number | null {
  const v = readFieldValue(raw, field);
  if (v === undefined || v === null) return null;
  const text = String(v)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/,/g, '')
    .replace(/[^0-9.\-]/g, '')
    .trim();
  if (!text || text === '-' || text === '.') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** One line per column, for the preview screen. */
export function describeMapping(result: MappingResult): string[] {
  return result.columns.map((c) => {
    const target = c.field ?? '—';
    return `${c.index + 1}. ${c.header || '(فاضي)'} إلى ${target} [${c.method}] ${c.reason}`;
  });
}
