/**
 * A failing national id is a search signal, not a wall (Hassan, 2026-12-15):
 * «الكود لو الرقم القومي غلط ممكن تسحبه. أي شيت فيه الرقم الصح بس متطابق بكود
 * الأداء بنفس الموظف … مش معنى إنه متسجل في ورقة واحدة غلط إن البحث هيقف أو
 * الرفع يفشل.»
 *
 * So when a row's national id does not hold together, the same performance code
 * is looked up in every source that carries a national id for this account, and
 * the id that passes the check and repeats most is used (his rule: «المكرر هو
 * الصح»). The other passing ids are kept as conflicts with their source. When no
 * source carries a passing id, the value stays exactly as it was read and the row
 * is marked for review — nothing stops, nothing is rewritten.
 */
import { checkNationalId } from './nationalId';

export interface NationalIdCandidate {
  nationalId: string | null | undefined;
  /** the tab, sheet or table the id was read from */
  source: string;
}

export interface NationalIdTally {
  nationalId: string;
  count: number;
  sources: string[];
}

export interface NationalIdResolution {
  /** the id to use; the row's own value when nothing better exists */
  chosen: string | null;
  /** why: the row's own id passed, the code's majority decided, or nothing passed */
  basis: 'row' | 'majority' | 'none';
  /** every passing id for this code, most frequent first */
  passing: NationalIdTally[];
  /** passing ids that were not chosen, with the source that carried them */
  conflicts: Array<{ nationalId: string; source: string }>;
  /** the failing values seen, with the reason the digits gave */
  failing: Array<{ nationalId: string; source: string; reason: string }>;
}

const digitsOf = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '');

/** Group the passing ids by value, most frequent first (ties: smaller id first). */
export function tallyPassingNationalIds(candidates: NationalIdCandidate[]): NationalIdTally[] {
  const map = new Map<string, { count: number; sources: Set<string> }>();
  for (const c of candidates) {
    const id = digitsOf(c.nationalId);
    if (!id || !checkNationalId(id).ok) continue;
    const row = map.get(id) ?? { count: 0, sources: new Set<string>() };
    row.count += 1;
    if (c.source) row.sources.add(c.source);
    map.set(id, row);
  }
  return [...map.entries()]
    .map(([nationalId, v]) => ({ nationalId, count: v.count, sources: [...v.sources] }))
    .sort((a, b) => b.count - a.count || a.nationalId.localeCompare(b.nationalId));
}

/**
 * Decide the national id for one row, given the row's own value and every id the
 * same code carries in the other sources.
 */
export function resolveNationalIdForRow(
  rowNationalId: string | null | undefined,
  sameCodeCandidates: NationalIdCandidate[]
): NationalIdResolution {
  const own = digitsOf(rowNationalId);
  const ownCheck = checkNationalId(own);
  const passing = tallyPassingNationalIds(sameCodeCandidates);
  const failing = sameCodeCandidates
    .map((c) => ({ nationalId: digitsOf(c.nationalId), source: c.source }))
    .filter((c) => c.nationalId && !checkNationalId(c.nationalId).ok)
    .map((c) => ({ ...c, reason: String(checkNationalId(c.nationalId).reason ?? '') }));

  // The row's own id holds together: it is the answer, no code search needed.
  if (own && ownCheck.ok) {
    return { chosen: own, basis: 'row', passing, conflicts: [], failing };
  }

  if (passing.length > 0) {
    const chosen = passing[0].nationalId;
    const conflicts: Array<{ nationalId: string; source: string }> = [];
    for (const p of passing.slice(1)) {
      for (const source of p.sources.length ? p.sources : ['']) conflicts.push({ nationalId: p.nationalId, source });
    }
    return { chosen, basis: 'majority', passing, conflicts, failing };
  }

  // Nothing passes anywhere: keep the value as it was read, and say why.
  return { chosen: own || null, basis: 'none', passing, conflicts: [], failing };
}
