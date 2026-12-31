export type AmountParseResult =
  | { kind: 'value'; value: number; normalized: string }
  | { kind: 'missing'; raw: string }
  | { kind: 'ambiguous'; raw: string; reason: 'comma_decimal_or_grouping' }
  | { kind: 'invalid'; raw: string };

function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)));
}

/**
 * Parses money without guessing whether a lone comma is a decimal or thousands
 * separator. A zero amount remains a real value, not a missing value.
 */
export function parseDecimalAmount(input: unknown): AmountParseResult {
  if (input === null || input === undefined) return { kind: 'missing', raw: '' };
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return { kind: 'invalid', raw: String(input) };
    return { kind: 'value', value: input, normalized: String(input) };
  }

  const raw = String(input);
  let value = normalizeDigits(raw).trim()
    .replace(/[\u00a0\u202f\s]/g, '')
    .replace(/(?:جنيه(?:مصري)?|EGP|L\.?E\.?|LE|£)/gi, '')
    .replace(/[٬]/g, '')
    .replace(/[٫]/g, '.');

  if (!value || /^(?:-|—|–|n\/a|null)$/i.test(value)) {
    return { kind: 'missing', raw };
  }

  let negative = false;
  if (/^\(.*\)$/.test(value)) {
    negative = true;
    value = value.slice(1, -1);
  }

  if (value.includes(',') && value.includes('.')) {
    if (!/^-?\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(value)) {
      return { kind: 'invalid', raw };
    }
    value = value.replace(/,/g, '');
  } else if (value.includes(',')) {
    if (/^-?\d{1,3}(?:,\d{3})+$/.test(value)) {
      value = value.replace(/,/g, '');
    } else if ((value.match(/,/g) ?? []).length > 1) {
      return { kind: 'invalid', raw };
    } else {
      return { kind: 'ambiguous', raw, reason: 'comma_decimal_or_grouping' };
    }
  }

  if (!/^-?\d+(?:\.\d{1,2})?$/.test(value)) {
    return { kind: 'invalid', raw };
  }

  const signed = negative ? '-' + value.replace(/^-/, '') : value;
  const amount = Number(signed);
  if (!Number.isFinite(amount)) return { kind: 'invalid', raw };

  return { kind: 'value', value: amount, normalized: signed };
}
