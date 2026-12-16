/**
 * His rows in أرقام وارد التأمين, from whichever of the two reads the database
 * actually has.
 *
 * The card reads the CURRENT row of each operation through `v_incoming_current`
 * (migration 20261215000009). On a database where that view has not been applied
 * yet, the read fails and the whole incoming side of the card goes blank — the
 * nineteen-column block included. Hassan, 2026-12-16: the columns have to show on
 * the production database as it is, with no migration.
 *
 * So: the view when it answers, the base table `incoming_insurance_records`
 * otherwise, and the same rule either way — his national id, the newest row per
 * operation, nothing invented. `select('*')` is deliberate: naming a derived
 * column that this database does not have yet would fail the whole read.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyBuilder = any;

export interface IncomingReadResult {
  rows: Record<string, unknown>[];
  /** which read answered — 'view' on a fully migrated database, 'table' without it */
  source: 'view' | 'table' | 'none';
}

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());

/**
 * The operation key a raw row belongs to: `process_id` when the database has it,
 * otherwise the identifying cells of the row. Rows are ordered newest first, so
 * the first row of each key is the current one — the same answer the view gives.
 */
function operationKey(row: Record<string, unknown>): string {
  const pid = text(row.process_id);
  if (pid) return `p:${pid}`;
  // The same identity the database uses for an operation (incoming_process_key,
  // migration 20261215000009): who it is, which company cell, which form, which
  // dates. The status is NOT part of it — a status change is a newer row of the
  // same operation, and the newest row is the current one.
  return [
    text(row.national_id) || `code:${text(row.employee_code)}` || `name:${text(row.employee_name)}`,
    text(row.company_account).toUpperCase(),
    text(row.form_type),
    text(row.record_date),
    text(row.subscription_start_date),
  ].join('|');
}

/** The newest row of each operation, keeping their order. */
export function currentRowsOf(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const row of rows) {
    const key = operationKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

function query(sb: { from: (t: string) => AnyBuilder }, table: string, opts: { nid?: string | null; nids?: string[]; limit: number }) {
  let q = sb.from(table).select('*');
  if (opts.nid) q = q.eq('national_id', opts.nid);
  else if (opts.nids && opts.nids.length) q = q.in('national_id', opts.nids);
  return q.order('created_at', { ascending: false }).limit(opts.limit);
}

/**
 * Read one person's incoming rows (or several people's), newest first.
 *
 * The view is tried first and used when it returns rows. An error (the view is
 * not installed) or an empty answer falls back to the base table, deduplicated to
 * the current row of each operation.
 */
export async function readIncomingRows(
  sb: { from: (t: string) => AnyBuilder },
  opts: { nid?: string | null; nids?: string[]; limit?: number }
): Promise<IncomingReadResult> {
  const limit = opts.limit ?? 20;
  const nid = opts.nid ? text(opts.nid) : '';
  const nids = (opts.nids ?? []).map(text).filter(Boolean);
  if (!nid && !nids.length) return { rows: [], source: 'none' };

  try {
    const { data, error } = await query(sb, 'v_incoming_current', { nid, nids, limit });
    if (!error && Array.isArray(data) && data.length) {
      return { rows: data as Record<string, unknown>[], source: 'view' };
    }
  } catch {
    // The view is not installed on this database: read the table below.
  }

  try {
    const { data, error } = await query(sb, 'incoming_insurance_records', { nid, nids, limit: Math.max(limit, 50) });
    if (!error && Array.isArray(data)) {
      return { rows: currentRowsOf(data as Record<string, unknown>[]), source: 'table' };
    }
  } catch {
    // Neither read answered: the caller shows «--» rather than a guess.
  }
  return { rows: [], source: 'none' };
}
