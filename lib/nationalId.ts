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
  | 'not_digits'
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

/**
 * Arabic-Indic and extended Arabic-Indic digits are digits: ٢٩٠٠… is the same id as
 * 2900…. They are turned into Latin digits before anything is counted, because
 * JavaScript's \d does not match them and an id written that way used to read as empty.
 */
export function toLatinDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => {
    const code = d.charCodeAt(0);
    const base = code >= 0x06f0 ? 0x06f0 : 0x0660;
    return String(code - base);
  });
}

export function checkNationalId(raw: string | null | undefined): NationalIdCheck {
  const written = toLatinDigits(String(raw ?? '')).trim();
  const done = (issue: NationalIdIssue | null, reason: string | null, digits = written): NationalIdCheck =>
    ({ ok: issue === null, issue, reason, digits });

  if (!written) return done('empty', 'لا توجد قيمة مسجلة');
  // A letter or a symbol is not a digit. Stripping it first would accept
  // «2890820-1401353» and «2890820X1401353» and then store the id with the mark
  // still in it, so the value is refused as it stands instead of being cleaned.
  if (!/^[0-9]+$/.test(written)) {
    return done('not_digits', 'الرقم القومي يحتوي على حروف أو رموز — لازم يكون أرقام فقط');
  }
  const digits = written;
  if (digits.length !== 14) return done('not_14_digits', `عدد أرقام الرقم القومي غير صحيح (${digits.length} بدلًا من 14)`);

  const century = digits[0];
  if (century !== '2' && century !== '3') {
    return done('century_digit', 'بادئة الرقم القومي غير صحيحة');
  }
  const year = Number(`${century === '2' ? '19' : '20'}${digits.slice(1, 3)}`);
  // Only what the digits can prove: a birth date cannot lie after today. There is
  // no age limit here — whether an employee is 15 or 70 is not a fact about the
  // number (ChatGPT/Hassan, 2026-12-15). A year like 2083 fails because the date
  // it spells has not happened, not because of the person's age.
  const month = Number(digits.slice(3, 5));
  const day = Number(digits.slice(5, 7));
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return done('birth_date', 'تاريخ الميلاد المسجل داخل الرقم غير صحيح');
  }
  // The whole date is compared, not just the year: 31 December of this year has not
  // happened yet, so a number spelling it cannot be a birth date (2026-12-15).
  const now = new Date();
  const born = new Date(Date.UTC(year, month - 1, day));
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  if (born.getTime() > today.getTime()) {
    return done('birth_year', 'تاريخ الميلاد المسجل داخل الرقم غير صحيح');
  }
  const gov = digits.slice(7, 9);
  if (!GOVERNORATE_CODES.has(gov)) {
    return done('governorate_code', 'كود المحافظة المسجل داخل الرقم غير معتمد');
  }
  return done(null, null);
}
