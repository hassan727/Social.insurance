/**
 * The one rule for "does this row belong to this employee's file".
 *
 * Hassan, 2026-12-16: a person is found by his 14-digit national id, and every
 * sheet read for him is confined to the account the row was uploaded into. A row
 * that belongs to another account never appears on his file — the card used to
 * print «استقالة» on a Gas employee because a Modern resignation row carried the
 * same national id. A row that records nothing is not a fact about him either:
 * a resignation sheet row with no date and no type says «--», not «استقالة».
 *
 * This module has no imports on purpose: it is used by the read path, by the
 * activity rule and by a plain node check.
 */

/** A source row as the read path holds it. */
export interface SourceRowLike {
  national_id?: string | null;
  /** the upload the row came from; its account is import_logs.account_id */
  import_id?: string | number | null;
  account_id?: number | null;
  /** the sheet's own company cell (incoming insurance only) */
  company_account?: string | null;
  resignation_date?: string | null;
  last_working_day?: string | null;
  resignation_type?: string | null;
}

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());

/** Placeholders a sheet writes into an empty cell; none of them is a value. */
const NO_VALUE = new Set(['', '—', '-', '--', '0/0/0', '00/00/0000', 'لا يوجد', 'غير محدد']);

/** A cell that holds something. */
export function hasValue(v: unknown): boolean {
  return !NO_VALUE.has(text(v));
}

/**
 * A resignation row counts only when it records a resignation: a date, a last
 * working day, or a type. An empty row in the resignation sheet is a person the
 * sheet lists without saying he resigned, so it says nothing about him.
 */
export function resignationIsRecorded(row: SourceRowLike | null | undefined): boolean {
  if (!row) return false;
  return hasValue(row.resignation_date) || hasValue(row.last_working_day) || hasValue(row.resignation_type);
}

/** Which account a source row was uploaded into, or null when nothing says. */
export function rowAccountId(
  row: SourceRowLike | null | undefined,
  accountOfImport: (importId: unknown) => number | null,
  accountOfText: (companyText: unknown) => number | null
): number | null {
  if (!row) return null;
  if (typeof row.account_id === 'number' && row.account_id > 0) return row.account_id;
  const fromImport = accountOfImport(row.import_id);
  if (fromImport !== null) return fromImport;
  return accountOfText(row.company_account);
}

export interface AccountSplitOptions {
  /**
   * Keep the rows whose account nothing proves. Off by default: an unattributed
   * row is not shown as this account's fact. On for a source where an unknown
   * account means a shared legacy sheet that still holds HIS row by national id —
   * dropping it would empty his file, and it is not another account's row either.
   */
  keepUnknown?: boolean;
}

export interface AccountSplit<T> {
  /** the rows that belong to the account */
  kept: T[];
  /** rows that belong to a different account — never shown on this file */
  otherAccount: number;
  /** rows whose account nothing can prove — not shown either */
  unknownAccount: number;
}

/**
 * Keep the rows of one account.
 *
 * With no resolved account there is nothing to filter by and every row is kept:
 * the caller has no account decision to apply, and hiding the person's whole
 * file would be a different mistake. With an account, a row must prove it
 * belongs to it; a row whose account is unknown is counted, not shown.
 */
export function rowsOfAccount<T>(
  rows: readonly T[],
  accountId: number | null,
  accountOf: (row: T) => number | null,
  opts: AccountSplitOptions = {}
): AccountSplit<T> {
  const out: AccountSplit<T> = { kept: [], otherAccount: 0, unknownAccount: 0 };
  for (const row of rows ?? []) {
    if (accountId === null) {
      out.kept.push(row);
      continue;
    }
    const a = accountOf(row);
    if (a === null) {
      out.unknownAccount++;
      if (opts.keepUnknown) out.kept.push(row);
    } else if (a === accountId) out.kept.push(row);
    else out.otherAccount++;
  }
  return out;
}

/**
 * The resignation rows that belong to one person in one account, and only those
 * that record a resignation. This is the single decision the card, the activity
 * rule and the search result share.
 */
export function resignationRowsOf<T extends SourceRowLike>(
  rows: readonly T[],
  accountId: number | null,
  accountOf: (row: T) => number | null
): AccountSplit<T> & { recorded: T[] } {
  const split = rowsOfAccount(rows, accountId, accountOf);
  return { ...split, recorded: split.kept.filter((r) => resignationIsRecorded(r)) };
}

/**
 * A resignation counts only while the newest resignation sheet of that account
 * still records it (Hassan, 2026-12-16).
 *
 * The import writes rows; it never deletes the ones a later file no longer has. So
 * a row that was removed from the sheet stayed in the database and kept marking the
 * person resigned. The upload is whole-file: if his row is not in the newest
 * resignation import of his account, the older row is cancelled — nothing is
 * deleted, and no date is compared.
 *
 * `latestByAccount` is the newest `import_logs` row with source_type 'res' for each
 * account. An account with no known resignation upload keeps every row: absence of
 * a record is not evidence of a cancellation.
 */
export function resignationsFromLatestImport<T extends SourceRowLike>(
  rows: readonly T[],
  accountOfImport: (importId: unknown) => number | null,
  latestByAccount: ReadonlyMap<number, string>
): T[] {
  return rows.filter((row) => {
    const account = accountOfImport(row.import_id);
    if (account === null) return false;
    const newest = latestByAccount.get(account);
    if (!newest) return true;
    return newest === text(row.import_id);
  });
}
