/**
 * How a name is READ — the one normalizer in the program.
 *
 * Hassan's rule (2026-12-21): Arabic spelling differences are not differences of
 * person. One function normalizes: أ/إ/آ → ا, ى → ي, تشكيل and تطويل removed,
 * punctuation and repeated spaces unified. ة/ه is a SECOND, explainable layer:
 * two names that differ only there are reported as the same name with that layer
 * named, so a review can see exactly why they matched. The shorter name is the
 * same person when it is the exact start of the longer one, in the same order.
 *
 * No similarity score, no percentage, no edit distance: a name either matches by
 * one of these stated layers or it does not match.
 */

const TASHKEEL = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const TATWEEL = /\u0640/g;
const ZERO_WIDTH = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;

/** Arabic punctuation, unified before it is dropped, so the split points survive. */
const PUNCTUATION = /[\u060C\u061B\u061F\u066A-\u066D\u06D4.,;:!?()\[\]{}«»"'`\-\/\\_*+=<>|~^%$#@&]/g;

function base(value: unknown): string {
  return String(value ?? '')
    .normalize('NFC')
    .replace(ZERO_WIDTH, '')
    .replace(TATWEEL, '')
    .replace(TASHKEEL, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627') // أ إ آ ٱ → ا
    .replace(/\u0649/g, '\u064A')                      // ى → ي
    .replace(PUNCTUATION, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Layer 1 — every spelling difference that is never a difference of person. */
export function normalizeName(value: unknown): string {
  return base(value);
}

/** Layer 2 — the extra, explainable layer: ة and ه are the same letter here. */
export function normalizeNameTaMarbuta(value: unknown): string {
  return base(value).replace(/\u0629/g, '\u0647');
}

export type NameLayer = 'exact' | 'ta_marbuta' | 'shorter_starts_longer' | null;

export interface NameComparison {
  same: boolean;
  layer: NameLayer;
  /** which of the two names is the shorter one that starts the other, when that is the layer */
  shorter?: 'a' | 'b';
}

const DIFFERENT: NameComparison = { same: false, layer: null };

function startsTheOther(a: string, b: string): 'a' | 'b' | null {
  const ta = a.split(' ').filter(Boolean);
  const tb = b.split(' ').filter(Boolean);
  if (ta.length === 0 || tb.length === 0) return null;
  if (ta.length === tb.length) return null;
  const [shorter, longer, who] = ta.length < tb.length ? [ta, tb, 'a' as const] : [tb, ta, 'b' as const];
  for (let i = 0; i < shorter.length; i++) if (shorter[i] !== longer[i]) return null;
  return who;
}

/**
 * Are these two names the same person's name?
 *   1. equal after normalisation            → same, layer «exact»
 *   2. equal after ة/ه unification          → same, layer «ta_marbuta»
 *   3. the shorter is the exact start of the
 *      longer, word for word, same order    → same, layer «shorter_starts_longer»
 * Anything else is not the same name. An empty side never matches.
 */
export function compareNames(a: unknown, b: unknown): NameComparison {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return DIFFERENT;
  if (na === nb) return { same: true, layer: 'exact' };
  const ta = normalizeNameTaMarbuta(a);
  const tb = normalizeNameTaMarbuta(b);
  if (ta === tb) return { same: true, layer: 'ta_marbuta' };
  const who = startsTheOther(na, nb);
  if (who) return { same: true, layer: 'shorter_starts_longer', shorter: who };
  return DIFFERENT;
}

export function namesMatch(a: unknown, b: unknown): boolean {
  return compareNames(a, b).same;
}

/** The name as it is written, with only the whitespace tidied — what gets stored. */
export function writtenName(value: unknown): string | null {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text === '' ? null : text;
}
