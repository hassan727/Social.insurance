/**
 * The national id as a number that can be checked, not as a value to fix.
 *
 * Hassan, 2026-12-08/09: «أضف فحص رسمي لصلاحية الرقم القومي يعلّم للمراجعة،
 * وممنوع يستخدم لتخمين قيمة». So this module only ever answers one question:
 * do the 14 digits hold together on their own terms? It never rewrites an id,
 * never takes one from another sheet, and never derives a birth date, a gender
 * or a governorate name from it.
 *
 * What the digits themselves decide (Egyptian national id, 14 digits):
 *   1        century: 2 = 1900-1999, 3 = 2000-2099
 *   2-7      date of birth YYMMDD, which must be a real calendar date
 *   8-9      governorate code
 *   10-13    serial
 *   14       check digit — its algorithm is not published, so it is NOT checked
 *            here. Saying «invalid» because of a digit the program cannot verify
 *            would be a verdict the program has no basis for.
 */

export type NationalIdIssue =
  | 'empty'
  | 'not_14_digits'
  | 'century_digit'
  | 'birth_year'
  | 'birth_date'
  | 'governorate_code';

export interface NationalIdCheck {
  ok: boolean;
  issue: NationalIdIssue | null;
  /** one plain sentence naming what the digits themselves show; null when ok */
  reason: string | null;
  /** the digits exactly as they came from the sheet, never changed */
  digits: string;
}

/**
 * The governorate codes the Egyptian civil registry issues. A code outside this
 * list is flagged for review, never "corrected": the program reports the code it
 * read and lets a person decide.
 */
const GOVERNORATE_CODES = new Set([
  '01', '02', '03', '04', '11', '12', '13', '14', '15', '16', '17', '18',
  '19', '21', '22', '23', '24', '25', '26', '27', '28', '29', '31', '32',
  '33', '34', '35', '88',
]);

function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export function checkNationalId(raw: string | null | undefined): NationalIdCheck {
  const digits = String(raw ?? '').trim().replace(/\D/g, '');
  const done = (issue: NationalIdIssue | null, reason: string | null): NationalIdCheck =>
    ({ ok: issue === null, issue, reason, digits });

  if (!digits) return done('empty', 'مفيش رقم قومي في الخلية');
  if (digits.length !== 14) return done('not_14_digits', `الرقم القومي ${digits.length} رقم مش 14`);

  const century = digits[0];
  if (century !== '2' && century !== '3') {
    return done('century_digit', `أول رقم في الرقم القومي ${century} — لازم 2 (1900-1999) أو 3 (2000-2099)`);
  }
  const year = Number(`${century === '2' ? '19' : '20'}${digits.slice(1, 3)}`);
  // A working person cannot have been born in the future, and cannot be a
  // toddler: the year must sit between 1900 and (this year - 15). A century
  // digit of 3 with YY above that is not a young employee, it is a wrong digit
  // (38303218800511 reads as 2083) — reported, never rewritten.
  const oldestPlausible = 1900;
  const youngestPlausible = new Date().getFullYear() - 15;
  if (year < oldestPlausible || year > youngestPlausible) {
    return done(
      'birth_year',
      `سنة الميلاد داخل الرقم (${year}) مش سنة معقولة لعامل — لازم بين ${oldestPlausible} و${youngestPlausible}`
    );
  }
  const month = Number(digits.slice(3, 5));
  const day = Number(digits.slice(5, 7));
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return done('birth_date', `تاريخ الميلاد داخل الرقم (${digits.slice(1, 7)}) مش تاريخ موجود في التقويم`);
  }
  const gov = digits.slice(7, 9);
  if (!GOVERNORATE_CODES.has(gov)) {
    return done('governorate_code', `كود المحافظة داخل الرقم (${gov}) مش من أكواد مصلحة الأحوال المدنية`);
  }
  return done(null, null);
}
