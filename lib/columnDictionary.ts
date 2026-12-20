/**
 * The column dictionary: what the files themselves call each field.
 *
 * Hassan, 2026-12-20: «بدل نص ثابت، اعمل قاموس/دفتر لرؤوس الأعمدة بيتعلم من الشيتات نفسها».
 *
 * One payroll file calls the performance code «رقم الاداء الجديد», the next calls it «رقم
 * اداء», a third writes «Code». A list of spellings inside the code is always one file
 * behind, and the file it misses is the one whose whole import fails — that is exactly how
 * May 2026 was refused and how 2,944 employees were created without a code.
 *
 * So the spellings live in the table public.column_aliases, learned from the sheets that
 * were actually uploaded. This module only decides which field a header means, and it says
 * how it decided:
 *
 *   exact    the folded header IS a spelling the dictionary already knows;
 *   prefix   it starts with one (or one starts with it), at least four letters, and only
 *            one field answers — «رقم الاداء الجديد» next to «رقم الاداء»;
 *   token    one word of the header is a known spelling — «Employee Code» by «code»;
 *   content  the header says nothing, but the column holds what only one field can hold:
 *            fourteen-digit values are a national ID, short unique numbers are a code,
 *            words are a name;
 *   none     nothing above answers: the header is UNBOUND, and the import reports it with
 *            its file and period instead of guessing. The first time somebody binds it, the
 *            dictionary keeps it for good.
 *
 * Pure functions over rows of the table: no database, no file access, so the rules can be
 * checked without a stack.
 */

export type AliasRow = {
  field: string | null;
  alias: string;
  alias_folded?: string | null;
  seen_count?: number | null;
  confirmed?: boolean | null;
};

export type ColumnDictionary = {
  /** folded spelling -> the fields it is known to mean */
  byFolded: Map<string, string[]>;
  /** field -> every spelling known for it (folded) */
  byField: Map<string, string[]>;
  /** how many spellings the dictionary holds */
  size: number;
};

export type ResolveMethod = 'exact' | 'prefix' | 'token' | 'content' | 'none';

export type HeaderBinding = {
  index: number;
  header: string;
  field: string | null;
  method: ResolveMethod;
  /** every field the header could have meant, when it is ambiguous */
  candidates: string[];
};

/**
 * The folding the database applies in public.fold_header(): marks and tatweel out, hamza
 * forms and ى/ي and ة/ه unified, Arabic-Indic digits to ASCII, case lowered, everything that
 * is not a letter or a digit dropped. Two spellings that fold the same are the same header.
 */
export function foldHeader(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .toLowerCase()
    .replace(/[^a-z0-9\u0621-\u064A]/g, '');
}

/** The words of a header, folded the same way. */
function headerTokens(value: unknown): string[] {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .split(/[^a-z0-9\u0621-\u064A]+/)
    .filter(Boolean);
}

export function buildDictionary(rows: AliasRow[]): ColumnDictionary {
  const byFolded = new Map<string, string[]>();
  const byField = new Map<string, string[]>();
  const push = (map: Map<string, string[]>, key: string, value: string) => {
    const list = map.get(key);
    if (list) { if (!list.includes(value)) list.push(value); } else map.set(key, [value]);
  };
  let size = 0;
  for (const r of rows) {
    // Always folded here, never trusted from the row: one folding, in this module.
    const folded = foldHeader(r.alias);
    if (!folded) continue;
    size++;
    const field = r.field ? String(r.field) : null;
    if (!field) continue;
    push(byFolded, folded, field);
    push(byField, field, folded);
  }
  return { byFolded, byField, size };
}

const MIN_PREFIX = 4;

/** One field, or null when nothing or more than one answers. */
const only = (fields: string[]): string | null => (new Set(fields).size === 1 ? fields[0] : null);

/**
 * Which field a header means, and how we know. `sample` is a handful of that column's values
 * — used only when the header itself says nothing (the «ID» column of the English payroll
 * files: the word means nothing, the fourteen-digit values mean everything).
 */
export function resolveHeader(
  header: unknown,
  dictionary: ColumnDictionary,
  sample: unknown[] = [],
  taken: Set<string> = new Set()
): { field: string | null; method: ResolveMethod; candidates: string[] } {
  const folded = foldHeader(header);
  // A one-letter header is a counter or a label («م» = the row's serial number), never a
  // field name: it is not allowed to claim a field by what its column happens to hold.
  if (folded.length < 2) return { field: null, method: 'none', candidates: [] };

  // 1. exactly a known spelling
  const exact = dictionary.byFolded.get(folded);
  if (exact) {
    const field = only(exact);
    if (field && !taken.has(field)) return { field, method: 'exact', candidates: exact };
    if (field) return { field: null, method: 'none', candidates: exact };
  }

  // 2. one spelling starts with the other, at least four letters, one field only
  const prefixHits: string[] = [];
  for (const [known, fields] of dictionary.byFolded) {
    if (known.length < MIN_PREFIX) continue;
    if (known.startsWith(folded) || folded.startsWith(known)) {
      for (const f of fields) if (!taken.has(f)) prefixHits.push(f);
    }
  }
  const prefixField = only(prefixHits);
  if (prefixField) return { field: prefixField, method: 'prefix', candidates: [...new Set(prefixHits)] };

  // 3. one word of the header is a known spelling
  const tokenHits: string[] = [];
  for (const token of headerTokens(header)) {
    if (token.length < 3) continue;
    for (const f of dictionary.byFolded.get(token) ?? []) if (!taken.has(f)) tokenHits.push(f);
  }
  const tokenField = only(tokenHits);
  if (tokenField) return { field: tokenField, method: 'token', candidates: [...new Set(tokenHits)] };

  // 4. the header says nothing: what does the column hold?
  const guessed = guessByContent(sample, taken);
  if (guessed) return { field: guessed, method: 'content', candidates: [guessed] };

  return { field: null, method: 'none', candidates: [...new Set([...(exact ?? []), ...prefixHits, ...tokenHits])] };
}

const isBlank = (v: unknown) => v === null || v === undefined || String(v).trim() === '';

/**
 * What only one field can hold. Deliberately narrow: it may only claim a field nobody has
 * claimed yet, and only from the values themselves.
 */
function guessByContent(sample: unknown[], taken: Set<string>): string | null {
  const values = sample.filter((v) => !isBlank(v)).map((v) => String(v).trim());
  if (values.length < 5) return null;
  const ratio = (test: (v: string) => boolean) => values.filter(test).length / values.length;

  const fourteenDigits = (v: string) => /^\d{14}$/.test(v.replace(/[\s-]/g, ''));
  if (!taken.has('national_id') && ratio(fourteenDigits) >= 0.6) return 'national_id';

  const shortNumber = (v: string) => /^\d{2,7}$/.test(v.replace(/[\s-]/g, ''));
  const distinct = new Set(values).size / values.length;
  // 1, 2, 3 … is a serial number, not a performance code: a code column is unique but it is
  // not the row's own count.
  const sequential = values.every((v, i) => /^\d+$/.test(v.trim()) && Number(v.trim()) === i + 1);
  if (!taken.has('employee_code') && ratio(shortNumber) >= 0.9 && distinct >= 0.9 && !sequential) return 'employee_code';

  const words = (v: string) => /[\u0621-\u064A]/.test(v) && v.split(/\s+/).length >= 2;
  if (!taken.has('employee_name') && ratio(words) >= 0.7) return 'employee_name';

  return null;
}

/**
 * Bind a whole header row. Columns are bound in file order and a field is claimed once, so
 * two columns that both look like the code do not both become it.
 */
export function bindHeaders(
  headers: unknown[],
  dictionary: ColumnDictionary,
  sampleRows: unknown[][] = []
): HeaderBinding[] {
  const taken = new Set<string>();
  const out: HeaderBinding[] = [];
  headers.forEach((header, index) => {
    const sample = sampleRows.map((r) => (Array.isArray(r) ? r[index] : undefined));
    const r = resolveHeader(header, dictionary, sample, taken);
    if (r.field) taken.add(r.field);
    out.push({ index, header: String(header ?? '').trim(), field: r.field, method: r.method, candidates: r.candidates });
  });
  return out;
}

/** The headers the import must report: nothing in the dictionary could place them. */
export function unboundHeaders(bindings: HeaderBinding[], rows: unknown[][]): HeaderBinding[] {
  return bindings.filter((b) => {
    if (b.field || !b.header) return false;
    // a column of nothing is not an unbound header, it is an empty column
    return rows.some((r) => !isBlank(Array.isArray(r) ? r[b.index] : undefined));
  });
}
