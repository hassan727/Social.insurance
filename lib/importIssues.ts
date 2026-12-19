/**
 * The import report, grouped (Hassan, 2026-12-19).
 *
 * The dry run used to print one line per row: twelve identical «no attendance
 * days» lines for rows 4240–4252, and a long tail of name-spelling differences
 * (ي/ى, عبد الحميد/عبدالحميد) that read as problems when they are not. Hassan:
 * «ماهذا المنظر العبثي» — the same fact repeated is noise, and a spelling
 * difference is not a defect.
 *
 * This module turns the raw per-row strings into groups: one line per kind of
 * problem, with how many rows, which rows, and a few examples. It is pure — no
 * database, no React — so the same grouping can be checked in a plain test.
 */

export type IssueSeverity = 'blocking' | 'review' | 'cosmetic';

export interface IssueGroup {
  kind: string;
  label: string;
  severity: IssueSeverity;
  count: number;
  /** the row numbers the messages named, sorted, unique */
  rows: number[];
  firstRow: number | null;
  lastRow: number | null;
  /** up to five original messages, so the screen can show the detail on demand */
  samples: string[];
}

const ROW_RE = /(?:^|\s)(?:الصف|صف)\s*(\d+)/;

type Rule = { kind: string; label: string; severity: IssueSeverity; test: (m: string) => boolean };

/* Order matters: the first rule that matches names the group. */
const RULES: Rule[] = [
  { kind: 'name_spelling', label: 'اختلاف كتابة في الاسم (غير مؤثر)', severity: 'cosmetic',
    test: (m) => m.includes('يختلف عن الاسم في السجل الأساسي') },
  { kind: 'no_attendance', label: 'صفوف بدون أيام حضور للشهر', severity: 'review',
    test: (m) => m.includes('لا توجد أيام حضور') },
  { kind: 'nid_invalid', label: 'أرقام قومية لا تجتاز الفحص', severity: 'review',
    test: (m) => m.includes('لا يجتاز الفحص') || m.includes('الرقم القومي المقروء') },
  { kind: 'code_differs', label: 'كود في الورقة مختلف عن السجل الأساسي', severity: 'cosmetic',
    test: (m) => m.includes('الكود في الورقة') },
  { kind: 'code_in_use', label: 'كود مستخدم بالفعل لموظف آخر', severity: 'blocking',
    test: (m) => m.includes('مستخدم بالفعل') },
  { kind: 'nid_unknown_code_held', label: 'رقم قومي غير موجود في السجل، والكود مسجّل لشخص آخر في نفس الحساب', severity: 'blocking',
    test: (m) => m.includes('مسجّل في نفس الحساب') },
  { kind: 'person_mismatch', label: 'الرقم القومي والرقم الموحد يخصان شخصين', severity: 'blocking',
    test: (m) => m.includes('يخص موظفًا') },
  { kind: 'unified_missing', label: 'رقم موحد غير موجود في النظام', severity: 'blocking',
    test: (m) => m.includes('غير موجود في النظام') },
  { kind: 'duplicate_row', label: 'صفوف مكررة لنفس الموظف داخل الملف', severity: 'review',
    test: (m) => m.includes('صف مكرر لنفس الموظف') },
  { kind: 'company_unknown', label: 'شركة الصف غير معروفة', severity: 'blocking',
    test: (m) => m.includes('شركة الصف غير معروفة') },
  { kind: 'company_empty', label: 'شركة الصف فارغة', severity: 'blocking',
    test: (m) => m.includes('شركة الصف فارغة') },
  { kind: 'no_year', label: 'صفوف بلا سنة للملف', severity: 'blocking',
    test: (m) => m.includes('لا توجد سنة للملف') },
  { kind: 'insert_failed', label: 'صفوف تعذّر إدراجها', severity: 'blocking',
    test: (m) => m.includes('تعذّر إدراج') },
  { kind: 'update_failed', label: 'صفوف تعذّر تحديثها', severity: 'blocking',
    test: (m) => m.includes('تعذّر تحديث') },
  { kind: 'missing_columns', label: 'أعمدة غير مسجلة فيها بيانات', severity: 'review',
    test: (m) => m.includes('أعمدة غير مسجلة') },
  { kind: 'shared_source', label: 'مصدر مشترك قديم بين الشركات', severity: 'review',
    test: (m) => m.includes('مصدر مشترك') },
];

/** Numbers, quoted values and row numbers out — so two messages of the same
 *  shape share a template. */
function templateOf(message: string): string {
  return message
    .replace(/\([^)]*\)/g, '(…)')
    .replace(/"[^"]*"/g, '"…"')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

export function groupImportIssues(messages: string[]): IssueGroup[] {
  const byKey = new Map<string, IssueGroup & { templates: Set<string> }>();
  for (const raw of messages) {
    const message = String(raw ?? '').trim();
    if (!message) continue;
    const rule = RULES.find((r) => r.test(message));
    const kind = rule?.kind ?? 'other';
    const key = kind === 'other' ? `other:${templateOf(message)}` : kind;
    let g = byKey.get(key);
    if (!g) {
      g = {
        kind,
        label: rule?.label ?? 'ملاحظات أخرى',
        severity: rule?.severity ?? 'review',
        count: 0, rows: [], firstRow: null, lastRow: null, samples: [],
        templates: new Set<string>(),
      };
      byKey.set(key, g);
    }
    g.count += 1;
    const m = ROW_RE.exec(message);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n)) g.rows.push(n);
    }
    if (g.samples.length < 5 && !g.samples.includes(message)) g.samples.push(message);
    if (kind === 'other') g.templates.add(templateOf(message));
  }
  const out: IssueGroup[] = [];
  for (const g of byKey.values()) {
    const rows = [...new Set(g.rows)].sort((a, b) => a - b);
    out.push({
      kind: g.kind, label: g.label, severity: g.severity, count: g.count,
      rows, firstRow: rows[0] ?? null, lastRow: rows[rows.length - 1] ?? null,
      samples: g.samples,
    });
  }
  const rank: Record<IssueSeverity, number> = { blocking: 0, review: 1, cosmetic: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || b.count - a.count);
}

/** "١٢ صف (4240–4252)" — the count and the span, in one readable phrase. */
export function groupHeadline(g: IssueGroup): string {
  const rows = g.rows.length;
  if (rows > 1 && g.firstRow !== null && g.lastRow !== null) {
    return `${g.count} صف (${g.firstRow}–${g.lastRow})`;
  }
  if (rows === 1) return `${g.count} صف (${g.firstRow})`;
  return `${g.count} ${g.count === 1 ? 'حالة' : 'حالة'}`;
}
