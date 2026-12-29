/**
 * The employees_master update phase of an import.
 *
 * Why batching exists: the import used to send one UPDATE per matched row (5,138
 * rows in a Database tab meant 5,138 round trips, and that was the whole cost of
 * the import). The same writes now go out in batches of 200, keyed on the primary
 * key, and every batch is checked against the ids that exist first, so a batch can
 * only ever touch a row that is already there — never insert one.
 *
 * One write path (Hassan, 2026-12-24: «مش عايز تعارض او ترقيع»): the batches go
 * through the import's single gateway (lib/importWriteGateway.ts) like every other
 * table. A batch the database refuses is split in half until the refusing row is
 * alone; that row is reported with the database's own message and the rest lands.
 * There is no second retry loop here and no second way to write a row.
 *
 * What stays true:
 *   * the same rows are written with the same values;
 *   * a row that is not in the table is still handed to the one-row UPDATE,
 *     exactly as before (that path matches nothing and changes nothing);
 *   * the caller's counters stay committed-only: onUpdated fires only for rows a
 *     batch really wrote, onRowFailed only for rows that really failed.
 *
 * The batch is an upsert on the primary key, so its INSERT side still has to
 * build a legal row: the caller supplies the existing row's NOT NULL columns
 * (they are written back unchanged), and every id is checked against the table
 * first, so nothing is ever inserted.
 *
 * An employee repeated in the same file is written once (his last row wins): a
 * batch update cannot touch the same row twice in one statement, and "last row
 * wins" is the result the old loop produced anyway.
 */

import { writeRowsInBatches } from './importWriteGateway';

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
  /**
   * Write rows whose id is known to exist. Never called with an unknown id.
   * `refused: false` means the write got no answer (the rows may have landed); it
   * stays distinct from a refusal all the way to the gateway, which is the only
   * place that decides what an unanswered write means.
   */
  upsertBatch: (rows: Array<Record<string, unknown> & { id: string }>) => Promise<{ error?: { message: string }; refused?: boolean }>;
  /** The one-row UPDATE, for a row whose id is not in the table. */
  updateOne: (item: EmployeeUpdateItem) => Promise<{ error?: { message: string } }>;
  onUpdated: (count: number) => void;
  onRowFailed: (id: string, message: string, refused: boolean) => void;
  /** A batch failed and was split by the gateway; reported once per batch. */
  onBatchFallback?: (count: number, message: string) => void;
  /** Rows per batch. 200 is the size the sheet_data phase already uses. */
  chunkSize?: number;
}

export const EMPLOYEE_UPDATE_CHUNK = 200;

export async function flushEmployeeUpdates(
  items: EmployeeUpdateItem[],
  deps: FlushEmployeeUpdatesDeps
): Promise<void> {
  const chunkSize = deps.chunkSize && deps.chunkSize > 0 ? deps.chunkSize : EMPLOYEE_UPDATE_CHUNK;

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

  /** The one-row UPDATE, through the same gateway: one write path, no second loop. */
  const writeOneByOne = async (rows: EmployeeUpdateItem[]) => {
    const res = await writeRowsInBatches({
      rows,
      batchSize: 1,
      label: 'employees_master (one row)',
      write: async (chunk) => ({ error: (await deps.updateOne(chunk[0])).error?.message ?? null }),
      onRowFailed: async (item, message, refused) => deps.onRowFailed(item.id, message, refused),
    });
    deps.onUpdated(res.written);
  };

  if (queued.length === 0) {
    if (withoutId.length > 0) await writeOneByOne(withoutId);
    return;
  }

  // The id check stays chunked: one .in('id', [...]) over thousands of ids is a URL
  // the API refuses, so the same 200-row chunks the writes use carry the check too.
  for (let i = 0; i < queued.length; i += chunkSize) {
    const chunk = queued.slice(i, i + chunkSize);
    const found = await deps.fetchExistingRows(chunk.map((r) => r.id));
    if (!found.rows) {
      // The existence check itself failed for this chunk: nothing here can be
      // batched safely, so its rows take the one-row UPDATE.
      await writeOneByOne(chunk);
      continue;
    }
    const present = chunk.filter((r) => found.rows!.has(r.id));
    const absent = chunk.filter((r) => !found.rows!.has(r.id));

    if (present.length > 0) {
      // The existing row supplies the columns the INSERT side must not leave
      // empty (NOT NULL, no default). They carry their own current values, so
      // the update writes them back unchanged; the item's own values win, and
      // the id is last so nothing can override the row being written.
      const res = await writeRowsInBatches({
        rows: present,
        batchSize: chunkSize,
        label: 'employees_master (batch)',
        write: async (batch) => {
          const res = await deps.upsertBatch(batch.map((r) => ({ ...found.rows!.get(r.id), ...r.data, id: r.id })));
          return { error: res.error?.message ?? null, refused: res.refused };
        },
        onRowFailed: async (item, message, refused) => deps.onRowFailed(item.id, message, refused),
        onBatchFailed: (n, message) => deps.onBatchFallback?.(n, message),
      });
      deps.onUpdated(res.written);
    }
    if (absent.length > 0) await writeOneByOne(absent);
  }
  if (withoutId.length > 0) await writeOneByOne(withoutId);
}
