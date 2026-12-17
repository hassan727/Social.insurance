/**
 * The employees_master update phase of an import, in batches instead of one
 * request per row.
 *
 * Why: the import used to send one UPDATE per matched row (5,138 rows in a
 * Database tab meant 5,138 round trips, and that was the whole cost of the
 * import). The same writes now go out in batches of 200, keyed on the primary
 * key, and every batch is checked against the ids that exist first, so a batch
 * can only ever touch a row that is already there — never insert one.
 *
 * The behaviour it must keep, and does:
 *   * the same rows are written with the same values;
 *   * a row that is not in the table is still handed to the one-row UPDATE,
 *     exactly as before (that path matches nothing and changes nothing);
 *   * a batch that fails falls back to the one-row path for ITS OWN rows only,
 *     so one bad row never takes its neighbours down with it;
 *   * the caller's counters stay committed-only: onUpdated fires only for rows
 *     a batch really wrote, onRowFailed only for rows that really failed.
 *
 * The batch is an upsert on the primary key, so its INSERT side still has to
 * build a legal row: the caller supplies the existing row's NOT NULL columns
 * (they are written back unchanged), and every id is checked against the table
 * first, so nothing is ever inserted.
 *
 * The one deliberate difference: an employee repeated in the same file is
 * written once (his last row wins) instead of once per row. A batch update
 * cannot touch the same row twice in one statement, and "last row wins" is the
 * result the old loop produced anyway.
 */

export interface EmployeeUpdateItem {
  id: string;
  data: Record<string, unknown>;
}

export interface FlushEmployeeUpdatesDeps {
  /**
   * The rows that exist right now, by id, carrying the columns a full INSERT
   * needs (the table's NOT NULL columns that have no default). `rows: null`
   * means the check itself failed. An id that is not in the map is absent.
   */
  fetchExistingRows: (ids: string[]) => Promise<{ rows: Map<string, Record<string, unknown>> | null; error?: string }>;
  /** Write rows whose id is known to exist. Never called with an unknown id. */
  upsertBatch: (rows: Array<Record<string, unknown> & { id: string }>) => Promise<{ error?: { message: string } }>;
  /** The original one-row write, kept as the fallback path. */
  updateOne: (item: EmployeeUpdateItem) => Promise<{ error?: { message: string } }>;
  onUpdated: (count: number) => void;
  onRowFailed: (id: string, message: string) => void;
  /** A batch failed and its rows went through the one-row path instead. */
  onBatchFallback?: (count: number, message: string) => void;
  /** Rows per batch. 200 is the size the sheet_data phase already uses. */
  chunkSize?: number;
}

export const EMPLOYEE_UPDATE_CHUNK = 200;
/** The old loop's parallelism, kept for the fallback path only. */
export const FALLBACK_PARALLEL = 20;

export async function flushEmployeeUpdates(
  items: EmployeeUpdateItem[],
  deps: FlushEmployeeUpdatesDeps
): Promise<void> {
  const chunkSize = deps.chunkSize && deps.chunkSize > 0 ? deps.chunkSize : EMPLOYEE_UPDATE_CHUNK;

  const oneByOne = async (rows: EmployeeUpdateItem[]) => {
    for (let i = 0; i < rows.length; i += FALLBACK_PARALLEL) {
      await Promise.all(
        rows.slice(i, i + FALLBACK_PARALLEL).map(async (item) => {
          const { error } = await deps.updateOne(item);
          if (!error) {
            deps.onUpdated(1);
            return;
          }
          deps.onRowFailed(item.id, error.message);
        })
      );
    }
  };

  // One entry per employee, in first-seen order, holding his LAST row.
  const byId = new Map<string, EmployeeUpdateItem>();
  const withoutId: EmployeeUpdateItem[] = [];
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || item.id.trim() === '') {
      withoutId.push(item);
      continue;
    }
    byId.set(item.id, item);
  }
  const queued = Array.from(byId.values());

  for (let i = 0; i < queued.length; i += chunkSize) {
    const chunk = queued.slice(i, i + chunkSize);
    const found = await deps.fetchExistingRows(chunk.map((r) => r.id));
    if (!found.rows) {
      // The existence check itself failed: nothing here can be batched safely.
      await oneByOne(chunk);
      continue;
    }
    const existing = found.rows;
    const present = chunk.filter((r) => existing.has(r.id));
    const absent = chunk.filter((r) => !existing.has(r.id));

    if (present.length > 0) {
      // The existing row supplies the columns the INSERT side must not leave
      // empty (NOT NULL, no default). They carry their own current values, so
      // the update writes them back unchanged; the item's own values win, and
      // the id is last so nothing can override the row being written.
      const { error } = await deps.upsertBatch(present.map((r) => ({ ...existing.get(r.id), ...r.data, id: r.id })));
      if (!error) deps.onUpdated(present.length);
      else {
        deps.onBatchFallback?.(present.length, error.message);
        await oneByOne(present);
      }
    }
    if (absent.length > 0) await oneByOne(absent);
  }

  if (withoutId.length > 0) await oneByOne(withoutId);
}
