/**
 * The approved UI dictionary — one place for the words the screens use.
 *
 * Hassan approved it on 2026-12-15 with three limits:
 *   1. The employee's code is named «كود الموظف» (2026-12-18, replacing
 *      «الرقم الوظيفي» of 2026-12-17 and «الكود» of 2026-12-15). The system's
 *      own unique number stays «الرقم الموحد»: the two never mix.
 *   2. The source line under a value is the sheet name only, in English exactly
 *      as the sheet spells it (Database, Social.insurance, Medical …): no column
 *      name, no translation.
 *   3. Active and Not Active stay English.
 *
 * Screens read these constants instead of repeating a literal, so a later wording
 * change happens here and nowhere else.
 */

export const TERMS = {
  /** the employee's code — «كود الموظف» (Hassan, 2026-12-18) */
  code: 'كود الموظف',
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
 * Labels that still arrive from the database and must read as the approved word.
 * employee_field_map seeds the code's label as «الرقم الوظيفي»; the screen shows
 * «كود الموظف» (Hassan, 2026-12-18) without rewriting the database.
 */
export const LABEL_ALIASES: Record<string, string> = { 'الرقم الوظيفي': 'كود الموظف' };
export const labelOf = (label: string): string => LABEL_ALIASES[String(label ?? '')] ?? label;

/** Words that must not appear in a user-facing string any more.
 * «الرقم الوظيفي» joined the list on 2026-12-18, when Hassan fixed the code's
 * name as «كود الموظف». «الكود» alone is not on the list: it is the tab's own
 * column header in «ارقام وارد التأمين», and the card shows that tab's columns
 * verbatim.
 * The old long empty placeholder is banned too: every empty value shows «--»
 * (Hassan, 2026-12-18). */
export const BANNED_TERMS = [
  'الماستر',
  'كود الأداء',
  'الرقم الوظيفي',
  'برنت',
  'مهنة التأمينات',
  'شيت',
  'لا توجد قيمة مسجلة',
] as const;
