
/**
 * Header normalization engine.
 *
 * Responsibilities:
 * - Produce a normalized header while preserving meaningful punctuation.
 * - Produce a lookup key independently from the normalized header.
 * - Never determine a canonical field.
 * - Never access databases, files, network, or external resources.
 *
 * Specification: R1-R12
 */

export const NORMALIZATION_VERSION = '1.0.0' as const;

export interface HeaderNormalizationFlags {
  inputWasNull: boolean;
  inputWasNonString: boolean;
  hadCompatibilityCharacters: boolean;
  removedArabicDiacritics: boolean;
  removedTatweel: boolean;
  collapsedWhitespace: boolean;
  normalizedAlef: boolean;
  normalizedAlefMaqsura: boolean;
  normalizedDigits: boolean;
  lowercasedLatin: boolean;
  removedLookupSymbols: boolean;
  isPlaceholder: boolean;
}

export interface HeaderNormalizationResult {
  original: unknown;
  preserved: string | null;
  normalizedHeader: string;
  lookupKey: string;
  flags: Readonly<HeaderNormalizationFlags>;
  normalizationVersion: typeof NORMALIZATION_VERSION;
}

const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670]/gu;
const TATWEEL = /\u0640/gu;

const ALEF_VARIANTS = /[\u0623\u0625\u0622\u0671]/gu;
const ALEF_MAQSURA = /\u0649/gu;

const ARABIC_DIGITS = /[\u0660-\u0669]/gu;
const PERSIAN_DIGITS = /[\u06F0-\u06F9]/gu;

const WHITESPACE = /\s+/gu;

/**
 * Keep Arabic letters, Latin letters and Unicode numbers.
 * Remove all other characters from lookupKey only.
 */
const LOOKUP_SYMBOLS =
  /[^\p{Script=Arabic}\p{Script=Latin}\p{N}]/gu;

/**
 * Lowercase Latin-script characters only.
 *
 * Do not lowercase other scripts.
 */
const LATIN_CHARACTERS = /\p{Script=Latin}/gu;

function normalizeLatinCase(value: string): string {
  return value.replace(
    LATIN_CHARACTERS,
    (character) => character.toLowerCase(),
  );
}

function normalizeArabicDigits(value: string): string {
  return value.replace(ARABIC_DIGITS, (digit) =>
    String(digit.charCodeAt(0) - 0x0660),
  );
}

function normalizePersianDigits(value: string): string {
  return value.replace(PERSIAN_DIGITS, (digit) =>
    String(digit.charCodeAt(0) - 0x06f0),
  );
}

function createEmptyFlags(
  inputWasNull: boolean,
  inputWasNonString: boolean,
): HeaderNormalizationFlags {
  return {
    inputWasNull,
    inputWasNonString,
    hadCompatibilityCharacters: false,
    removedArabicDiacritics: false,
    removedTatweel: false,
    collapsedWhitespace: false,
    normalizedAlef: false,
    normalizedAlefMaqsura: false,
    normalizedDigits: false,
    lowercasedLatin: false,
    removedLookupSymbols: false,
    isPlaceholder: true,
  };
}

/**
 * Internal normalization engine.
 *
 * Both public functions use this exact implementation.
 */
function normalizeHeaderInternal(
  input: unknown,
): HeaderNormalizationResult {
  const inputWasNull = input === null;
  const inputWasNonString =
    input !== null && typeof input !== 'string';

  const flags = createEmptyFlags(
    inputWasNull,
    inputWasNonString,
  );

  if (inputWasNull || inputWasNonString) {
    return {
      original: input,
      preserved: null,
      normalizedHeader: '',
      lookupKey: '',
      flags,
      normalizationVersion: NORMALIZATION_VERSION,
    };
  }

  const original = input as string;

  let value = original;

  // R1: Unicode NFKC normalization.
  const nfkcValue = value.normalize('NFKC');

  flags.hadCompatibilityCharacters =
    nfkcValue !== value;

  value = nfkcValue;

  // R2: Remove Arabic diacritics.
  const withoutDiacritics = value.replace(
    ARABIC_DIACRITICS,
    '',
  );

  flags.removedArabicDiacritics =
    withoutDiacritics !== value;

  value = withoutDiacritics;

  // R2: Remove tatweel.
  const withoutTatweel = value.replace(
    TATWEEL,
    '',
  );

  flags.removedTatweel =
    withoutTatweel !== value;

  value = withoutTatweel;

  // R3: Collapse whitespace and trim both ends.
  const whitespaceNormalized = value
    .replace(WHITESPACE, ' ')
    .trim();

  flags.collapsedWhitespace =
    whitespaceNormalized !== value;

  value = whitespaceNormalized;

  // R4: Alef variants become plain alef.
  const normalizedAlef = value.replace(
    ALEF_VARIANTS,
    'ا',
  );

  flags.normalizedAlef =
    normalizedAlef !== value;

  value = normalizedAlef;

  // R5: Alef maqsura becomes ya.
  const normalizedAlefMaqsura = value.replace(
    ALEF_MAQSURA,
    'ي',
  );

  flags.normalizedAlefMaqsura =
    normalizedAlefMaqsura !== value;

  value = normalizedAlefMaqsura;

  // R6: Hamza-bearing ya and waw are preserved.
  // R7: Taa marbuta is preserved.

  // R8: Arabic-Indic and Persian digits become ASCII.
  const beforeDigits = value;

  value = normalizeArabicDigits(value);
  value = normalizePersianDigits(value);

  flags.normalizedDigits =
    value !== beforeDigits;

  // R9: Latin lowercase only.
  const lowercased = normalizeLatinCase(value);

  flags.lowercasedLatin =
    lowercased !== value;

  value = lowercased;

  // R10-R11: Remove punctuation and symbols
  // from lookupKey only.
  const lookupKey = value.replace(
    LOOKUP_SYMBOLS,
    '',
  );

  flags.removedLookupSymbols =
    lookupKey !== value;

  // R12: Empty lookup key means placeholder.
  flags.isPlaceholder =
    lookupKey.length === 0;

  return {
    original,
    preserved: original,
    normalizedHeader: value,
    lookupKey,
    flags,
    normalizationVersion: NORMALIZATION_VERSION,
  };
}

/**
 * Returns lookupKey.
 *
 * Contract:
 * normalizeHeader(input: unknown): string
 *
 * Null and non-string inputs return an empty string.
 */
export function normalizeHeader(
  input: unknown,
): string {
  return normalizeHeaderInternal(input).lookupKey;
}

/**
 * Returns the complete normalization result for auditing.
 *
 * Uses the same internal engine as normalizeHeader.
 */
export function normalizeHeaderDetailed(
  input: unknown,
): HeaderNormalizationResult {
  return normalizeHeaderInternal(input);
}
