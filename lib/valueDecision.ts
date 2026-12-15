/**
 * One value, one state — decided the same way for every field (ChatGPT/Hassan,
 * 2026-12-15). The order is fixed and must not be reordered:
 *
 *   1. validity   — is the value usable at all? (structure only, never a guess)
 *   2. priority   — among usable values, which source speaks first for this field
 *   3. confirmation — how many INDEPENDENT sources carry the same value. Two rows
 *      of the same sheet are one source, never two votes.
 *
 * Nothing here invents a value, and nothing deletes one: a rejected value leaves
 * with its reason, so the review details can show what was refused and why.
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
  /** optional finer key; when two rows share source+rowKey they are one voice */
  rowKey?: string;
}

export interface RejectedValue {
  value: string;
  source: string;
  reason: string;
}

export interface ValueDecision {
  state: ValueState;
  chosen: string | null;
  /** the source that speaks first for this field, when it is the one that won */
  source: string | null;
  /** independent sources that carry the chosen value */
  confirmations: number;
  /** values that were usable but lost, with the source that carried each */
  conflicts: Array<{ value: string; sources: string[] }>;
  /** values that were not usable at all, each with its reason — never dropped */
  rejected: RejectedValue[];
  /** a short sentence for the review details */
  reason: string;
}

/** Structural validity only. No value is ever repaired or derived. */
export type ValidityCheck = (value: string) => { ok: boolean; reason?: string };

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
  insurance_status: (v) =>
    ['Active', 'Not Active', 'نشط', 'غير نشط', 'مستمر', 'موقوف'].includes(v.trim())
      ? { ok: true }
      : { ok: false, reason: 'حالة تأمينية غير معروفة' },
};

const norm = (v: string) => v.replace(/[\u064B-\u0652\u0640]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Decide one field. `priority` is the field's source order (highest first); a
 * source not in the list is usable but never wins over a listed one.
 */
export function decideValue(
  field: string,
  candidates: ValueCandidate[],
  priority: string[] = []
): ValueDecision {
  const validity = VALIDITY[field] ?? ((v: string) => ({ ok: v.trim().length > 0, reason: 'قيمة فارغة' }));
  const rejected: RejectedValue[] = [];
  const usable = new Map<string, { value: string; sources: Set<string>; firstSource: string }>();

  for (const c of candidates) {
    const raw = String(c.value ?? '').trim();
    if (!raw) continue; // an empty cell is not a value and not a rejection
    const v = norm(raw);
    const check = validity(v);
    if (!check.ok) {
      rejected.push({ value: v, source: c.source, reason: String(check.reason ?? 'قيمة غير صالحة') });
      continue;
    }
    const entry = usable.get(v) ?? { value: v, sources: new Set<string>(), firstSource: c.source };
    entry.sources.add(c.source); // one source = one voice, however many rows it has
    usable.set(v, entry);
  }

  const values = [...usable.values()];
  const rank = (source: string) => {
    const i = priority.indexOf(source);
    return i === -1 ? priority.length + 1 : i;
  };
  values.sort((a, b) => {
    const ra = Math.min(...[...a.sources].map(rank));
    const rb = Math.min(...[...b.sources].map(rank));
    if (ra !== rb) return ra - rb;
    if (b.sources.size !== a.sources.size) return b.sources.size - a.sources.size; // more independent sources first
    return a.value.localeCompare(b.value);
  });

  const chosen = values[0] ?? null;
  const conflicts = values.slice(1).map((v) => ({ value: v.value, sources: [...v.sources] }));

  if (!chosen) {
    const hasAny = candidates.some((c) => String(c.value ?? '').trim());
    return {
      state: hasAny ? 'مراجعة' : 'غير محسوم',
      chosen: null,
      source: null,
      confirmations: 0,
      conflicts: [],
      rejected,
      reason: hasAny
        ? 'لا توجد قيمة صالحة في أي مصدر'
        : 'لا توجد قيمة مسجلة في المصادر المتاحة',
    };
  }

  const confirmations = chosen.sources.size;
  const topSource = [...chosen.sources].sort((a, b) => rank(a) - rank(b))[0] ?? null;

  // A single usable value: confirmed by two independent sources is settled,
  // one source only is a weighted value.
  if (!conflicts.length) {
    return {
      state: confirmations >= 2 ? 'معتمد' : 'مرجّح',
      chosen: chosen.value,
      source: topSource,
      confirmations,
      conflicts,
      rejected,
      reason:
        confirmations >= 2
          ? `قيمة صالحة ومؤكدة من ${confirmations} مصادر مستقلة`
          : 'قيمة صالحة من مصدر واحد',
    };
  }

  // A disagreement: the highest-priority source decides the shown value, but the
  // state is only settled when that value is confirmed independently.
  const winnerRank = Math.min(...[...chosen.sources].map(rank));
  const otherRank = Math.min(...conflicts.flatMap((c) => c.sources.map(rank)));
  if (winnerRank === otherRank) {
    return {
      state: 'مراجعة',
      chosen: chosen.value,
      source: topSource,
      confirmations,
      conflicts,
      rejected,
      reason: 'مصدران بنفس الأولوية يعطيان قيمتين مختلفتين',
    };
  }
  return {
    state: confirmations >= 2 ? 'معتمد' : 'مرجّح',
    chosen: chosen.value,
    source: topSource,
    confirmations,
    conflicts,
    rejected,
    reason:
      confirmations >= 2
        ? `المصدر الأعلى أولوية متأكد من ${confirmations} مصادر مستقلة`
        : 'المصدر الأعلى أولوية يعطي قيمة، وهناك اختلاف مع مصدر آخر',
  };
}
