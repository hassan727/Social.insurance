/**
 * The import engine's single write gateway.
 *
 * Why this exists (Hassan, 2026-12-24): the monthly tables were written with one
 * plain `INSERT` per 150-row chunk and no per-row fallback. When two rows of the
 * same month carried the same `row_key` (two people on one national id), the whole
 * chunk was refused by the unique index, the engine pushed one message and moved on
 * — 150 rows gone, and the import log still said «updated». A row that the database
 * refuses must be refused ALONE and must be written down with the database's own
 * words; the rest of the file must land.
 *
 * One rule, one implementation, for every table the import writes:
 *   1. write in chunks (the caller's batch size);
 *   2. a chunk that fails is split in half and each half is written again, down to
 *      a single row — so the failing row is isolated instead of taking the chunk;
 *   3. a single row that fails is handed to `onRowFailed` with the real message;
 *   4. every row ends in exactly one bucket: written, or failed with a message.
 * Nothing here touches a database directly: the caller passes the write, so the
 * same gateway drives a real client and the dry-run client.
 */

export interface WriteAttempt {
  /** the database's own message, or null when the write succeeded */
  error: string | null;
}

export interface WriteRowsInput<T> {
  rows: T[];
  /** rows per request; the engine's own chunk sizes stay what they were */
  batchSize: number;
  /** the table being written, used in the messages the caller builds */
  label: string;
  write: (chunk: T[]) => Promise<WriteAttempt>;
  /** one row was refused: the caller records it (rejection log, counters, review queue) */
  onRowFailed: (row: T, message: string) => void | Promise<void>;
  /** a whole chunk failed and was split; reported once per chunk so nothing is silent */
  onBatchFailed?: (chunkSize: number, message: string) => void;
}

export interface WriteRowsResult {
  written: number;
  failed: number;
  /** chunks that failed as a whole and had to be split */
  splitBatches: number;
}

/**
 * Write every row, isolating refusals.
 *
 * The return value is the proof: `written + failed === rows.length` always. The
 * function throws if that identity ever breaks, because a row that is neither
 * written nor reported is exactly the failure this module exists to stop.
 */
export async function writeRowsInBatches<T>(input: WriteRowsInput<T>): Promise<WriteRowsResult> {
  const { rows, batchSize, write, onRowFailed, onBatchFailed } = input;
  const size = Math.max(1, Math.floor(batchSize));
  let written = 0;
  let failed = 0;
  let splitBatches = 0;

  /**
   * A chunk the database already refused: split it in half and write each half.
   * A half that is refused is split again, down to a single row, which is handed
   * to onRowFailed with the message the database gave. The refused chunk itself is
   * never sent a second time unchanged: the first attempt is the evidence, and a
   * repeat of it would only add a round trip.
   */
  const splitAndWrite = async (chunk: T[], refusal: string): Promise<void> => {
    if (chunk.length === 1) {
      failed += 1;
      await onRowFailed(chunk[0], refusal);
      return;
    }
    const mid = Math.ceil(chunk.length / 2);
    for (const half of [chunk.slice(0, mid), chunk.slice(mid)]) {
      const attempt = await write(half);
      if (!attempt.error) {
        written += half.length;
        continue;
      }
      await splitAndWrite(half, attempt.error);
    }
  };

  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size);
    const attempt = await write(chunk);
    if (!attempt.error) {
      written += chunk.length;
      continue;
    }
    // The chunk as a whole was refused: say so once, then find the row(s).
    splitBatches += 1;
    onBatchFailed?.(chunk.length, attempt.error);
    await splitAndWrite(chunk, attempt.error);
  }

  if (written + failed !== rows.length) {
    throw new Error(
      `[importWriteGateway] ${input.label}: ${rows.length} صف دخلوا، ${written} اتكتبوا، ${failed} اترفضوا — صف ضاع في الطريق`
    );
  }
  return { written, failed, splitBatches };
}
