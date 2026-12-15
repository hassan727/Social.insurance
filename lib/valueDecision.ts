/**
 * One value, one state — decided the same way for every field (ChatGPT/Hassan,
 * 2026-12-15). The order is fixed and must not be reordered:
 *
 *   1. validity   — is the value usable at all? (structure only, never a guess)
 *   2. priority   — among usable values, which source speaks first for this field
 *   3. confirmation — how many INDEPENDENT sources carry the same value. Two rows
 *      of the same sheet are one source, and two sheets that are copies of each
 *      other are one source too — the caller says which sheets copy which.
 *
 * Nothing here invents a value, and nothing deletes one: a rejected value leaves
 * with its reason, so the review details can show what was refused and why.
 *
 * The insurance status is NOT decided here: it is one of two separate axes with
 * their own sources and rules (lib/statusAxes.ts). Comparing it across sheets would
 * mix «Active» from payroll with «مؤمن عليه» from the insurance print.
 *
 * The national id is checked by its own module (lib/nationalId.ts): 14 digits, a
 * century digit, a birth date that exists and is plausible, and a governorate code
 * from the registry list. The 14th (control) digit is NOT computed — its algorithm
 * is not published, and a verdict the program cannot support is worse than none.
 */
import { checkNationalId } from './nationalId';

export type ValueState = 'معتمد' | 'مرجّح' | 'مراجعة' | 'غير محسوم';

export interface ValueCandidate {
  value: string | null | undefined;
  /** the sheet or table the value was read from */
  source: string;
  /** optional finer key; two rows sharing source+rowKey are one voice */
  rowKey?: string;
}

export interface RejectedValue {
  value: string;
  source: string;
  reason: string;
}

export interface ValueDecision {
  state: ValueState;
  /** the value to show, in its normalized form */
  chosen: string | null;
  /** the source that speaks first for this field, when it is the one that won */
  source: string | null;
  /** independent sources (not copies of each other) that carry the chosen value */
  confirmations: number;
  /** values that were usable but lost, with the sources that carried each */
  conflicts: Array<{ value: string; sources: string[] }>;
  /** values that were not usable at all, each with its reason — never dropped */
  rejected: RejectedValue[];
  /** sources seen for this field that the priority list does not name */
  unknownSources: string[];
  /** a short sentence for the review details */
  reason: string;
}

/** Structural validity only. No value is ever repaired or derived. */
export type ValidityCheck = (value: string) => { ok: boolean; reason?: string };

const stripDiacritics = (v: string) =>
  v.replace(/[\u064B-\u0652\u0640]/g, '').replace(/\s+/g, ' ').trim();

/**
 * The one shape each field is compared and shown in (Hassan, 2026-12-15):
 * «+20 100 000 0001» and «01000000001» are the same phone, and an id written with
 * dashes is the same id. Comparing the raw text made false conflicts and showed
 * the value in whatever shape the sheet happened to use.
 */
const NORMALIZERS: Record<string, (v: string) => string> = {
  phone_number: (v) => {
    let d = v.replace(/\D/g, '');
    if (d.startsWith('0020')) d = d.slice(4);
    else if (d.startsWith('20') && d.length > 10) d = d.slice(2);
    if (d.length === 10 && d.startsWith('1')) d = '0' + d;
    return d;
  },
  national_id: (v) => v.replace(/\D/g, ''),
  insurance_number: (v) => v.replace(/\D/g, ''),
  employee_code: (v) => v.trim(),
  employee_name: stripDiacritics,
};

/** The value in the shape the card shows and the comparison uses. */
export function normalizeValue(field: string, value: string | null | undefined): string {
  const f = NORMALIZERS[field] ?? stripDiacritics;
  return f(String(value ?? ''));
}

/**
 * The vocabulary of a field whose allowed values live in the data, not in the code
 * (Hassan, 2026-12-15): every distinct value the sheets actually carry, normalized.
 * A value outside it is not "invalid" — it is a value nobody defined yet, and the
 * review details say exactly that.
 */
export function buildVocabulary(values: Array<string | null | undefined>, field = ''): string[] {
  const seen = new Set<string>();
  for (const v of values) {
    const n = normalizeValue(field, v);
    if (n) seen.add(n);
  }
  return [...seen].sort((a, b) => a.localeCompare(b, 'ar'));
}

export const VALIDITY: Record<string, ValidityCheck> = {
  national_id: (v) => {
    const c = checkNationalId(v);
    return c.ok ? { ok: true } : { ok: false, reason: String(c.reason ?? 'الرقم القومي غير صالح') };
  },
  employee_code: (v) => (/^[0-9A-Za-z\-]{1,24}$/.test(v) ? { ok: true } : { ok: false, reason: 'الكود غير صالح' }),
  employee_name: (v) => (v.trim().length >= 3 ? { ok: true } : { ok: false, reason: 'الاسم غير مكتمل' }),
  phone_number: (v) => {
    const d = v.replace(/\D/g, '');
    return d.length >= 8 && d.length <= 15 ? { ok: true } : { ok: false, reason: 'رقم الهاتف غير صالح' };
  },
  insurance_number: (v) => {
    const d = v.replace(/\D/g, '');
    return d.length >= 6 && d.length <= 15 ? { ok: true } : { ok: false, reason: 'الرقم التأميني غير صالح' };
  },
};

export interface DecideOptions {
  /** values the data itself defines for this field (built by buildVocabulary) */
  vocabulary?: string[];
  /**
   * source → group. Sources in the same group are copies of each other, so they
   * confirm each other once. A source with no group is its own group.
   */
  sourceGroups?: Record<string, string>;
}

const key = (s: string) => stripDiacritics(s).toLowerCase();

/**
 * Decide one field. `priority` is the field's source order (highest first); a
 * source the list does not name is usable but never wins over a listed one, and
 * it is reported back so a renamed sheet cannot slip in silently.
 */
export function decideValue(
  field: string,
  candidates: ValueCandidate[],
  priority: Array<string | string[]> = [],
  options: DecideOptions = {}
): ValueDecision {
  // A field the program does not know is a bug in the caller, not a value to judge:
  // «insurace_status» used to fall through to a generic "not empty" check and pass.
  // It fails loudly, naming the field and the fields that do have a rule.
  const base = VALIDITY[field];
  if (!base) {
    throw new Error(`حقل غير معروف: «${field}» — الحقول المعروفة: ${Object.keys(VALIDITY).join('، ')}`);
  }
  const vocab = options.vocabulary && options.vocabulary.length
    ? new Set(options.vocabulary.map((v) => normalizeValue(field, v)))
    : null;
  const validity: ValidityCheck = (v) => {
    const own = base(v);
    if (!own.ok) return own;
    if (vocab && !vocab.has(normalizeValue(field, v))) {
      return { ok: false, reason: 'قيمة غير موجودة في مفردات البيانات' };
    }
    return own;
  };

  // A priority entry is one source or a list of sources that share the same rank
  // (Hassan, 2026-12-15). Two sources at the same rank are equal voices: when they
  // disagree the value goes to review instead of the alphabet deciding.
  const rankOf = new Map<string, number>();
  const rankMembers = new Map<number, string[]>();
  priority.forEach((entry, i) => {
    const names = Array.isArray(entry) ? entry : [entry];
    for (const name of names) {
      if (rankOf.has(key(name))) {
        throw new Error(`المصدر «${name}» مذكور مرتين في أولوية الحقل «${field}»`);
      }
      rankOf.set(key(name), i);
    }
    rankMembers.set(i, names);
  });
  const unknown = new Set<string>();

  const rejected: RejectedValue[] = [];
  const usable = new Map<string, { value: string; sources: Set<string>; groups: Set<string>; firstSource: string }>();
  const seenVoices = new Set<string>();

  for (const c of candidates) {
    const raw = String(c.value ?? '').trim();
    if (!raw) continue; // an empty cell is not a value and not a rejection
    const v = normalizeValue(field, raw);
    // one source+rowKey pair is one voice, however many times it appears
    const voice = `${key(c.source)}|${c.rowKey ?? v}`;
    if (seenVoices.has(voice)) continue;
    seenVoices.add(voice);

    if (!rankOf.has(key(c.source))) unknown.add(c.source);

    const check = validity(v);
    if (!check.ok) {
      rejected.push({ value: v, source: c.source, reason: String(check.reason ?? 'قيمة غير صالحة') });
      continue;
    }
    const entry = usable.get(v) ?? { value: v, sources: new Set<string>(), groups: new Set<string>(), firstSource: c.source };
    entry.sources.add(c.source);
    entry.groups.add(options.sourceGroups?.[c.source] ?? c.source);
    usable.set(v, entry);
  }

  const values = [...usable.values()];
  const rank = (source: string) => {
    const r = rankOf.get(key(source));
    return r === undefined ? priority.length + 1 : r;
  };
  values.sort((a, b) => {
    const ra = Math.min(...[...a.sources].map(rank));
    const rb = Math.min(...[...b.sources].map(rank));
    if (ra !== rb) return ra - rb;
    if (b.groups.size !== a.groups.size) return b.groups.size - a.groups.size;
    return a.value.localeCompare(b.value);
  });

  const chosen = values[0] ?? null;
  const conflicts = values.slice(1).map((v) => ({ value: v.value, sources: [...v.sources] }));
  const unknownSources = [...unknown];

  if (!chosen) {
    const hasAny = candidates.some((c) => String(c.value ?? '').trim());
    return {
      state: hasAny ? 'مراجعة' : 'غير محسوم',
      chosen: null,
      source: null,
      confirmations: 0,
      conflicts: [],
      rejected,
      unknownSources,
      reason: hasAny ? 'لا توجد قيمة صالحة في أي مصدر' : 'لا توجد قيمة مسجلة في المصادر المتاحة',
    };
  }

  const confirmations = chosen.groups.size;
  const topSource = [...chosen.sources].sort((a, b) => rank(a) - rank(b))[0] ?? null;
  const unknownNote = unknownSources.length ? ` · مصادر غير معروفة في الأولوية: ${unknownSources.join('، ')}` : '';

  if (!conflicts.length) {
    return {
      state: confirmations >= 2 ? 'معتمد' : 'مرجّح',
      chosen: chosen.value,
      source: topSource,
      confirmations,
      conflicts,
      rejected,
      unknownSources,
      reason:
        (confirmations >= 2
          ? `قيمة صالحة ومؤكدة من ${confirmations} مصادر مستقلة`
          : 'قيمة صالحة من مصدر واحد') + unknownNote,
    };
  }

  const winnerRank = Math.min(...[...chosen.sources].map(rank));
  const otherRank = Math.min(...conflicts.flatMap((c) => c.sources.map(rank)));
  if (winnerRank === otherRank) {
    const tied = [...new Set([...(rankMembers.get(winnerRank) ?? []), ...[...chosen.sources, ...conflicts.flatMap((c) => c.sources)].filter((s) => rank(s) === winnerRank)])];
    return {
      state: 'مراجعة',
      chosen: chosen.value,
      source: topSource,
      confirmations,
      conflicts,
      rejected,
      unknownSources,
      reason:
        `مصدران بنفس الأولوية يعطيان قيمتين مختلفتين${tied.length ? ` (${tied.join('، ')})` : ''} — القيمة تحتاج مراجعة` +
        unknownNote,
    };
  }
  return {
    state: confirmations >= 2 ? 'معتمد' : 'مرجّح',
    chosen: chosen.value,
    source: topSource,
    confirmations,
    conflicts,
    rejected,
    unknownSources,
    reason:
      (confirmations >= 2
        ? `المصدر الأعلى أولوية متأكد من ${confirmations} مصادر مستقلة`
        : 'المصدر الأعلى أولوية يعطي قيمة، وهناك اختلاف مع مصدر آخر') + unknownNote,
  };
}
