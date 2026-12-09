/**
 * When a search box holds enough to search.
 *
 * Hassan's rule: a national id is searched only when it is complete, because a
 * partial id can belong to several people. A pasted list of complete ids searches
 * as a list. Code and name searches still run as you type.
 */
export type SearchMode = 'nid' | 'code' | 'name';

export function searchIsReady(value: string, mode: SearchMode): boolean {
  const v = String(value ?? '').trim();
  if (!v) return false;
  if (mode !== 'nid') return true;
  const parts = v.split(/[\s,;]+/).filter(Boolean);
  return parts.length > 0 && parts.every((p) => p.replace(/\D/g, '').length === 14);
}
