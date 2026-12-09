/**
 * One way to scope a row to a company.
 *
 * The rule: a record belongs to the account it was imported into, full stop.
 * Never infer the account from a code, a name, a company cell, or a file name.
 * Every read and every write is filtered on account_id, and a person is joined
 * on account_id + person_id (the unique system number, shown as operating_no).
 *
 * company_account is free text with many spellings in the old data ("E.G",
 * "EG", "m.g", "M.G", "GASCO" ...), so it is a label to show, never a filter.
 *
 * This module has no imports on purpose, so it can be used on the server, in a
 * component, and in a plain node check.
 */

export type AccountId = number;

export class AccountScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountScopeError';
  }
}

/** Reads an account id, or throws. There is no default account, ever. */
export function requireAccountId(value: unknown): AccountId {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    if (Number.isInteger(n) && n > 0) return n;
  }
  throw new AccountScopeError('Account مطلوب: لا توجد أي قراءة أو كتابة بدون رقم Account واضح');
}

/** True when a value can be used as an account id. */
export function isAccountId(value: unknown): value is AccountId {
  try {
    requireAccountId(value);
    return true;
  } catch {
    return false;
  }
}

/** Minimal shape of a Supabase filter builder, so this stays framework free. */
export interface Filterable {
  eq(column: string, value: unknown): Filterable;
}

/** Filters a query to one account. Call it on every read and write. */
export function scopeAccount<T extends Filterable>(query: T, accountId: unknown): T {
  return query.eq('account_id', requireAccountId(accountId)) as T;
}

/**
 * The identity of a person inside one account: the account plus the person row.
 * This is the only join key between monthly records, the master file and
 * anything else. A code alone is not unique (it repeats across accounts), and a
 * name is never a key.
 */
export function personKey(accountId: unknown, personId: unknown): string {
  const a = requireAccountId(accountId);
  const p = String(personId ?? '').trim();
  if (!p) throw new AccountScopeError('لا يوجد رقم شخص للربط');
  return `${a}:${p}`;
}

/** The system number as it is shown to people: EG-000001. */
export function operatingNoOf(row: { operating_no?: unknown }): string {
  return String(row?.operating_no ?? '').trim();
}

/** The sentence shown on screen and in the report, so the rule is never a secret. */
export const ACCOUNT_RULE =
  'كل صف تابع للـ Account الذي رُفع عليه. الـ Account لا يُستنتج من كود ولا اسم ولا نص شركة، وكل قراءة وكل كتابة تُصفّى على account_id.';

/** Columns that look like an account but must never be filtered on. */
export const NEVER_FILTER_COLUMNS = ['company_account'] as const;

/** True when a filter names a text column that only looks like an account. */
export function isForbiddenAccountFilter(column: string): boolean {
  return (NEVER_FILTER_COLUMNS as readonly string[]).includes(String(column ?? '').trim().toLowerCase());
}
