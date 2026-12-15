import { normCode } from './monthLighting';

/**
 * Every header spelling that carries an employee code in the incoming files.
 * The warad sheet calls it «الكود», a برنت العمالة export calls it «رقم الاداء»,
 * an export from the system calls it «employee_code». One list, read in this
 * order, so a code that exists in the row is never lost to a header name.
 */
export const EMPLOYEE_CODE_HEADERS = [
  'الرقم الوظيفي',
  'الرقم الوظيفي',
  'كود',
  'employee_code',
  'رقم الاداء',
  'رقم الأداء',
] as const;

/**
 * The code in a raw row, from whichever known header carries it. Returns '' when
 * the row carries none: a placeholder («0», «00», «-», «—») is not a code, and
 * an empty answer stays empty so the app can say there is no code instead of
 * showing something that looks like one.
 */
export function codeFromRawRow(row: Record<string, unknown> | null | undefined): string {
  if (!row) return '';
  for (const header of EMPLOYEE_CODE_HEADERS) {
    const code = normCode(row[header]);
    if (code) return code;
  }
  return '';
}
