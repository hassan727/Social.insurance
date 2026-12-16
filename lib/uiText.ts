/**
 * The approved UI dictionary — one place for the words the screens use.
 *
 * Hassan approved it on 2026-12-15 with three limits:
 *   1. «الكود» stays as it is: there is no «الرقم الوظيفي».
 *   2. The source line under a value is the sheet name only, in English exactly
 *      as the sheet spells it (Database, Social.insurance, Medical …): no column
 *      name, no translation.
 *   3. Active and Not Active stay English.
 *
 * Screens read these constants instead of repeating a literal, so a later wording
 * change happens here and nowhere else.
 */

export const TERMS = {
  /** the employee's performance code — always «الكود» */
  code: 'الكود',
  /** employees_master, as the user sees it */
  master: 'السجل الأساسي للموظف',
  /** the insurance print */
  print: 'بيان التأمينات الاجتماعية',
  /** the job title as the insurance records it */
  insuranceJob: 'الوظيفة في التأمينات',
  /** a tab inside the workbook */
  sheet: 'ورقة',
  tab: 'تبويب',
  company: 'الشركة',
  /** stored values that stay English by decision */
  active: 'Active',
  notActive: 'Not Active',
  /** the national id field */
  nationalId: 'الرقم القومي',
} as const;

/**
 * The source line under a value: the sheet name exactly as the sheet holds it.
 * Nothing is added, nothing is translated, no column name.
 */
export function sourceLine(sheetName: string | null | undefined): string {
  return String(sheetName ?? '').trim();
}

/**
 * English words inside an Arabic sentence are not a mistake (Hassan, 2026-12-15):
 * sheet names, stored values and approved terms stay exactly as they are. They are
 * never translated and never replaced, and the terminology test does not fail on them.
 */
export const LATIN_WORDS_ARE_FINE = true;

/**
 * The placeholder for a field the sheets record nothing for (Hassan, 2026-12-16):
 * «اي معلومه عن الموظف مش مسجله في الكارت او في عامود يتكتب مكانها --».
 * One constant, so no screen writes a sentence where a value belongs.
 */
export const EMPTY_VALUE = '--';

/** What a field prints: the recorded value as it is, or the placeholder. */
export function emptyOr(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value).trim();
  if (!s || s === '—' || s === '-') return EMPTY_VALUE;
  return s;
}

/** Whether a cell holds something a person can read. */
export function hasRecordedValue(value: unknown): boolean {
  return emptyOr(value) !== EMPTY_VALUE;
}

/** Words that must not appear in a user-facing string any more. */
export const BANNED_TERMS = [
  'الماستر',
  'كود الأداء',
  'كود الموظف',
  'الرقم الوظيفي',
  'برنت',
  'مهنة التأمينات',
  'شيت',
] as const;
