/**
 * Reading and learning the column dictionary (public.column_aliases).
 *
 * The rules live in lib/columnDictionary.ts and know nothing about a database; this file is
 * only the two directions of the traffic: load every spelling before an import, and write
 * back what the file taught.
 */

import type { AliasRow, ColumnDictionary } from './columnDictionary';
import { buildDictionary } from './columnDictionary';

type SupabaseLike = {
  from: (table: string) => {
    select: (cols: string) => {
      limit: (n: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
    };
    upsert: (rows: Record<string, unknown>[], options?: { onConflict?: string; ignoreDuplicates?: boolean }) => PromiseLike<{ error: { message: string } | null }>;
  };
};

/** Every spelling the dictionary knows. A failure is not fatal: the import reports it. */
export async function loadColumnDictionary(db: SupabaseLike): Promise<ColumnDictionary> {
  const { data, error } = await db
    .from('column_aliases')
    .select('field, alias, alias_folded, seen_count, confirmed')
    .limit(20000);
  if (error || !data) return buildDictionary([]);
  return buildDictionary(data as AliasRow[]);
}

export type LearnedAlias = { field: string | null; alias: string; folded: string };

/**
 * Writes back what this import learned: a header it met again, a header it bound, a header
 * nobody could place (field null — that is the review list). Never overwrites a binding a
 * human made: a row that already has a field is left alone, and a spelling is only ever
 * added, never renamed.
 */
export async function learnAliases(
  db: SupabaseLike,
  learned: LearnedAlias[],
  where: { file: string | null; period: string | null }
): Promise<string | null> {
  const seen = new Set<string>();
  const rows = learned
    .filter((l) => l.alias.trim() !== '' && l.folded !== '')
    .filter((l) => {
      const key = `${l.field ?? ''}|${l.folded}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((l) => ({
      field: l.field,
      alias: l.alias.trim(),
      alias_folded: l.folded,
      source: 'import',
      confirmed: l.field !== null,
      last_file: where.file,
      last_period: where.period,
    }));
  if (rows.length === 0) return null;
  const { error } = await db.from('column_aliases').upsert(rows, {
    onConflict: 'field,alias_folded',
    ignoreDuplicates: false,
  });
  return error ? error.message : null;
}
