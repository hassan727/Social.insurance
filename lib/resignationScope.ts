/**
 * A resignation row belongs to the account whose RES. sheet it came from.
 *
 * Hassan, 2026-12-17: «الموظف مستقيل بمجرد إن رقم قومي بتاعه موجود في صف في شيت
 * الاستقالات (RES.) الخاص بأكونته» — and a row in ANOTHER account's sheet never
 * makes him resigned. No date, no resignation type and no last working day is
 * required: the row's national id alone is the fact.
 *
 * A resignation row carries no account of its own (resignation_records has no
 * account_id). The import it came from does: each account's RES. sheet is uploaded
 * from that account's own file, and Hassan's rule is that a file uploaded under an
 * account belongs to it (2026-12-08). So the account is read from the file the
 * import names — never from a code, a name or a company cell.
 *
 * No database here: the caller passes the rows it read, so the rule can be checked
 * in a plain node test as well as in the route.
 */

/** The two accounts the card works with; the same ids `accountIdOf` uses. */
export const GAS_ACCOUNT_ID = 1;
export const MODERN_ACCOUNT_ID = 2;

/** The digits of a national id, nothing else. */
export function normNid(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '');
}

/**
 * The account a resignation import belongs to, from the file it was uploaded from.
 * Null when the file names no account: the rows are then attributed to nothing and
 * mark nobody resigned (they are counted for review, never guessed at).
 */
export function resignationAccountOfFile(fileName: unknown): number | null {
  const t = String(fileName ?? '').toUpperCase();
  if (!t) return null;
  if (t.includes('MODERN') || t.includes('مودرن')) return MODERN_ACCOUNT_ID;
  if (t.includes('EGYPT') || t.includes('GAS') || t.includes('غاز')) return GAS_ACCOUNT_ID;
  return null;
}

/** What one RES. import is known by: its file name and, when the import recorded it, its account. */
export type ResignationImport = { fileName?: string | null; accountId?: number | null } | string | null;

/**
 * The account a RES. import speaks for: the account recorded on the import when
 * there is one, else the account its file names. Null = it speaks for nobody.
 */
export function resignationAccountOfImport(entry: ResignationImport | undefined): number | null {
  if (entry === undefined || entry === null) return null;
  if (typeof entry === 'string') return resignationAccountOfFile(entry);
  const recorded = entry.accountId;
  if (typeof recorded === 'number' && Number.isInteger(recorded) && recorded > 0) return recorded;
  return resignationAccountOfFile(entry.fileName);
}

export type ResignationRow = {
  national_id?: unknown;
  resignation_date?: unknown;
  import_id?: unknown;
};

export type ResignationsByAccount = {
  /** account id -> the national ids that account's RES. sheet records */
  byAccount: Map<number, Set<string>>;
  /** account id -> national id -> the single resignation date its rows agree on */
  datesByAccount: Map<number, Map<string, string | null>>;
  /** every national id in any RES. sheet, whichever account — never used to decide a state */
  allNids: Set<string>;
  /** rows whose import names no account: they decide nothing */
  unattributed: number;
};

/**
 * Sort resignation rows into the account each one speaks for.
 *
 * `fileOfImport` maps an import id to the file it was uploaded from; a row whose
 * import is missing from the map, or whose file names no account, is unattributed.
 */
export function groupResignationsByAccount(
  rows: ResignationRow[],
  fileOfImport: Map<string, ResignationImport>
): ResignationsByAccount {
  const byAccount = new Map<number, Set<string>>();
  const rawByAccount = new Map<number, Array<{ national_id: string; resignation_date: string | null }>>();
  const allNids = new Set<string>();
  let unattributed = 0;

  for (const r of rows) {
    const nid = normNid(r?.national_id);
    if (!nid) continue;
    allNids.add(nid);
    const account = resignationAccountOfImport(fileOfImport.get(String(r?.import_id ?? '')));
    if (account === null) {
      unattributed++;
      continue;
    }
    const set = byAccount.get(account) ?? new Set<string>();
    set.add(nid);
    byAccount.set(account, set);
    const list = rawByAccount.get(account) ?? [];
    list.push({ national_id: nid, resignation_date: (r?.resignation_date as string | null) ?? null });
    rawByAccount.set(account, list);
  }

  // The date of each account's own rows only: a date written in the other account's
  // sheet is not his (rule 9 in activityStatus, now per account).
  const datesByAccount = new Map<number, Map<string, string | null>>();
  for (const [account, list] of rawByAccount) {
    const dates = new Map<string, string | null>();
    const seen = new Map<string, Set<string>>();
    for (const r of list) {
      const iso = isoOf(r.resignation_date);
      const set = seen.get(r.national_id) ?? new Set<string>();
      if (iso) set.add(iso);
      seen.set(r.national_id, set);
    }
    for (const [nid, set] of seen) dates.set(nid, set.size === 1 ? [...set][0] : null);
    datesByAccount.set(account, dates);
  }

  return { byAccount, datesByAccount, allNids, unattributed };
}

/** The date the sheet wrote, as yyyy-mm-dd, or null. Same rule as lib/sheetDates. */
function isoOf(raw: unknown): string | null {
  const s = String(raw ?? '').trim();
  if (!s || s === '—' || s === '-' || s === '00/00/0000') return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    if (day < 1 || day > 31 || month < 1 || month > 12) return null;
    return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

/**
 * The rows that may speak about this person's account. With no resolved account
 * nothing is kept: an unattributed row must not appear on anyone's card.
 */
export function rowsForAccount<T extends ResignationRow>(
  rows: T[],
  accountId: number | null,
  fileOfImport: Map<string, ResignationImport>
): T[] {
  if (accountId === null) return [];
  return rows.filter((r) => resignationAccountOfImport(fileOfImport.get(String(r?.import_id ?? ''))) === accountId);
}
