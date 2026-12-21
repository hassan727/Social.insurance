/**
 * How a national id is READ — the one normalizer in the program.
 *
 * Hassan's rule (2026-12-21): a value whose precision is already lost is never
 * turned into a national id. «2.91033E+13» holds six significant digits, so the
 * other eight do not exist anywhere; `BigInt(Math.round())` used to invent them
 * and the invented number was stored. Now it is refused with a reason and the
 * row goes to review. «2.9012345678901E+13» carries all fourteen digits and is
 * expanded exactly, digit by digit, without going through a float.
 *
 * This module only answers "what digits are written here?". Whether those digits
 * hold together (century, birth date, governorate) stays in lib/nationalId.ts —
 * one validator, one normalizer, and neither guesses.
 *
 * Nothing here rewrites the source: `raw` is the value exactly as it was read,
 * and callers keep it (national_id_raw) so the original is never lost.
 */
import { toLatinDigits, checkNationalId } from '../nationalId';

export type NidFormatIssue =
  | 'empty'
  | 'not_digits'
  | 'negative'
  | 'decimal_value'
  | 'number_precision_loss'
  | 'scientific_precision_loss'
  | 'too_short'
  | 'too_long';

export interface NidFormatRead {
  /** the value exactly as it came in, for the record; never changed */
  raw: string | null;
  /** the 14 digits, only when the written value is sound and complete */
  digits: string | null;
  issue: NidFormatIssue | null;
  /** one plain sentence for the screen and the review list; null when sound */
  reason: string | null;
  /** how many meaningful digits the written value actually carries (null: unknown) */
  significantDigits: number | null;
}

const SOUND = (digits: string, raw: string | null, significantDigits: number | null): NidFormatRead =>
  ({ raw, digits, issue: null, reason: null, significantDigits });

const BROKEN = (issue: NidFormatIssue, reason: string, raw: string | null, significantDigits: number | null = null): NidFormatRead =>
  ({ raw, digits: null, issue, reason, significantDigits });

/** Digits that may sit inside a number: spaces (any width) and hyphens only. */
const SEPARATORS = /[\s\-\u2010-\u2015\u00A0]/g;

/**
 * Expand a scientific-notation value exactly, as text. Returns null when the
 * written mantissa cannot describe an integer.
 */
function expandScientific(text: string): { digits: string; significant: number; integer: boolean } | null {
  const m = text.match(/^([+-]?)(\d+)(?:[.,](\d+))?[eE]([+-]?\d+)$/);
  if (!m) return null;
  const [, sign, intPart, fracPart = '', expText] = m;
  const mantissa = intPart + fracPart;
  // Trailing zeros in the mantissa are not information; leading zeros are not either.
  const significant = mantissa.replace(/^0+/, '').replace(/0+$/, '').length;
  const exponent = Number(expText);
  const pointAt = intPart.length + exponent;
  let digits: string;
  let integer = true;
  if (pointAt <= 0) {
    digits = '0'.repeat(-pointAt) + mantissa;
    integer = !/[1-9]/.test(mantissa);
  } else if (pointAt >= mantissa.length) {
    digits = mantissa + '0'.repeat(pointAt - mantissa.length);
  } else {
    const after = mantissa.slice(pointAt);
    integer = !/[1-9]/.test(after);
    digits = mantissa.slice(0, pointAt);
  }
  if (sign === '-') return { digits, significant, integer: false };
  return { digits, significant, integer };
}

/**
 * Read one national-id cell.
 *
 * Accepted: digits, Arabic-Indic and Persian digits, spaces and hyphens inside,
 * a plain integer number cell, the Excel «…​.0» artifact, and a scientific value
 * that still carries all fourteen digits.
 *
 * Refused with a reason: letters or symbols, a negative, a fraction, a number
 * outside the safe-integer range, and a scientific value with fewer than
 * fourteen significant digits (SCIENTIFIC_PRECISION_LOSS).
 */
export function readNationalId(value: unknown): NidFormatRead {
  if (value === null || value === undefined) return BROKEN('empty', '', null);
  const rawText = typeof value === 'string' ? value : String(value);
  if (typeof value === 'string' && value.trim() === '') return BROKEN('empty', '', rawText);

  let text: string;
  let significant: number | null = null;

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return BROKEN('not_digits', 'الرقم القومي لازم يكون أرقام فقط', rawText);
    if (!Number.isInteger(value)) return BROKEN('decimal_value', 'الرقم القومي عدد صحيح، ولا يوجد كسر عشري', rawText);
    if (!Number.isSafeInteger(value)) {
      return BROKEN('number_precision_loss', 'الرقم مخزّن كرقم أكبر من الدقة الآمنة، فخاناته غير مضمونة', rawText);
    }
    text = BigInt(value).toString();
  } else {
    text = toLatinDigits(String(value)).trim()
      .replace(/\u066B/g, '.')
      .replace(/\u066C/g, ',');
    if (text === '') return BROKEN('empty', '', rawText);

    if (/^[+-]?\d+([.,]\d+)?[eE][+-]?\d+$/.test(text)) {
      const expanded = expandScientific(text);
      if (!expanded) return BROKEN('not_digits', 'الرقم القومي مكتوب بصيغة غير مفهومة', rawText);
      significant = expanded.significant;
      if (text.startsWith('-')) return BROKEN('negative', 'الرقم القومي لا يكون بالسالب', rawText, significant);
      if (!expanded.integer) return BROKEN('decimal_value', 'الرقم القومي عدد صحيح، ولا يوجد كسر عشري', rawText, significant);
      // The written value carries fewer than fourteen meaningful digits: the rest
      // do not exist, so there is nothing to read and nothing to invent.
      if (significant < 14) {
        return BROKEN(
          'scientific_precision_loss',
          `الرقم مكتوب بصيغة علمية وفيه ${significant} خانة معنوية فقط من 14 — الخانات الناقصة غير موجودة، ولا يجوز اختراعها`,
          rawText, significant
        );
      }
      text = expanded.digits;
    } else {
      if (text.startsWith('-')) return BROKEN('negative', 'الرقم القومي لا يكون بالسالب', rawText);
      if (text.startsWith('+')) text = text.slice(1);
      // The Excel float artifact only: «29001011234567.0» is the whole number.
      if (/^\d+\.0+$/.test(text)) text = text.slice(0, text.indexOf('.'));
      if (/[.,]/.test(text)) return BROKEN('decimal_value', 'الرقم القومي عدد صحيح، ولا يوجد كسر عشري', rawText);
      if (!/^\d[\d\s\-\u2010-\u2015\u00A0]*$/.test(text)) {
        return BROKEN('not_digits', 'الرقم القومي يحتوي على حروف أو رموز — لازم يكون أرقام فقط', rawText);
      }
      text = text.replace(SEPARATORS, '');
      significant = text.replace(/^0+/, '').replace(/0+$/, '').length;
    }
  }

  const digits = text.replace(SEPARATORS, '');
  if (!/^\d+$/.test(digits)) return BROKEN('not_digits', 'الرقم القومي يحتوي على حروف أو رموز — لازم يكون أرقام فقط', rawText, significant);
  if (digits.length < 14) {
    return BROKEN('too_short', `عدد أرقام الرقم القومي غير صحيح (${digits.length} بدلًا من 14)`, rawText, significant);
  }
  if (digits.length > 14) {
    return BROKEN('too_long', `عدد أرقام الرقم القومي غير صحيح (${digits.length} بدلًا من 14)`, rawText, significant);
  }
  return SOUND(digits, rawText, significant);
}

/**
 * The digits, only when the written value is complete — the shape every caller
 * that used to call `nidDigits`/`cleanNationalId` wants.
 */
export function nationalIdDigits(value: unknown): string | null {
  return readNationalId(value).digits;
}

/**
 * The digits that are both complete AND hold together (lib/nationalId.ts is the
 * only validator). Null means "not an identity"; the caller sends the row to
 * review with the reason it reads from `readNationalId`.
 */
export function soundNationalId(value: unknown): { digits: string; read: NidFormatRead } | null {
  const read = readNationalId(value);
  if (!read.digits) return null;
  if (!checkNationalId(read.digits).ok) return null;
  return { digits: read.digits, read };
}
