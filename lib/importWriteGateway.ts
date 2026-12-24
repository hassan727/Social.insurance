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
 *      a single row — so the failing row is isolated instead of taking the chunk.
 *      The failed chunk itself is never sent a second time unchanged: the refusal
 *      is already the evidence, and repeating it only spends a round trip;
 *   3. a single row that fails is handed to `onRowFailed` with the real message;
 *   4. every row ends in exactly one bucket: written, refused, or unconfirmed.
 *
 * A refusal and an unanswered write are different things. `{ error }` is the
 * database's verdict: the rows are not there. A thrown exception, a timeout or a
 * dropped connection is NOT a verdict — the rows may well have landed — so it is
 * counted as unconfirmed and never reported as a refusal. Turning "we don't know"
 * into "refused" is how a row gets written twice on the next attempt.
 *
 * Nothing here touches a database directly: the caller passes the write, so the
 * same gateway drives a real client and the dry-run client.
 */

export interface WriteAttempt {
  /** the database's own message, or null when the write succeeded */
  error: string | null;
  /**
   * Whether the database answered and refused these rows (a constraint, a type, a
   * NOT NULL): that refusal is final for them. `false` means we never got a verdict
   * (a thrown exception, a timeout, a dropped connection) and the rows may be in the
   * table. Left out, a non-null error is treated as a confirmed refusal.
   */
  refused?: boolean;
}

export interface WriteRowsInput<T> {
  rows: T[];
  /** rows per request; the engine's own chunk sizes stay what they were */
  batchSize: number;
  /** the table being written, used in the messages the caller builds */
  label: string;
  write: (chunk: T[]) => Promise<WriteAttempt>;
  /**
   * One row did not land. `refused` is true only when the database refused it; when
   * it is false the write got no answer and the row's fate is unknown.
   */
  onRowFailed: (row: T, message: string, refused: boolean) => void | Promise<void>;
  /** a whole chunk failed and was split; reported once per chunk so nothing is silent */
  onBatchFailed?: (chunkSize: number, message: string) => void;
}

export interface WriteRowsResult {
  written: number;
  /** rows the database refused: they are not in the table */
  failed: number;
  /** rows whose write got no answer: they may or may not be in the table */
  unconfirmed: number;
  /** chunks that failed as a whole and had to be split */
  splitBatches: number;
}

/**
 * Write every row, isolating refusals.
 *
 * The return value is the proof: `written + failed + unconfirmed === rows.length`
 * always. The function throws if that identity ever breaks, because a row that is
 * in none of the three buckets is exactly the failure this module exists to stop.
 */
export async function writeRowsInBatches<T>(input: WriteRowsInput<T>): Promise<WriteRowsResult> {
  const { rows, batchSize, write, onRowFailed, onBatchFailed, label } = input;
  // A bad batch size is a programming error, not a runtime condition: NaN or
  // Infinity would turn the loop below into one request carrying every row.
  if (typeof batchSize !== 'number' || !Number.isFinite(batchSize) || batchSize < 1) {
    throw new Error(
      `[importWriteGateway] ${label}: حجم الدفعة غير صالح (${String(batchSize)}) — لازم رقم أكبر من صفر`
    );
  }
  const size = Math.floor(batchSize);
  let written = 0;
  let failed = 0;
  let unconfirmed = 0;
  let splitBatches = 0;

  /**
   * One attempt, with the exception path made explicit. A throw is not a refusal:
   * it is the absence of an answer, and the caller is told so.
   */
  const attemptWrite = async (chunk: T[]): Promise<{ error: string | null; refused: boolean }> => {
    try {
      const attempt = await write(chunk);
      if (!attempt || !attempt.error) return { error: null, refused: false };
      return { error: attempt.error, refused: attempt.refused !== false };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err), refused: false };
    }
  };

  /** Count the row first, then report it: a broken callback must not lose the count. */
  const reportRow = async (row: T, message: string, refused: boolean): Promise<void> => {
    if (refused) failed += 1;
    else unconfirmed += 1;
    try {
      await onRowFailed(row, message, refused);
    } catch {
      // The caller's bookkeeping failed, not the write. The row is already counted.
    }
  };

  /**
   * A chunk the database already refused: split it in half and write each half.
   * A half that fails is split again, down to a single row, which is handed to
   * onRowFailed with the message the database gave. The refused chunk itself is
   * never sent a second time unchanged.
   */
  const splitAndWrite = async (chunk: T[], message: string, refused: boolean): Promise<void> => {
    if (chunk.length === 1) {
      await reportRow(chunk[0], message, refused);
      return;
    }
    const mid = Math.ceil(chunk.length / 2);
    for (const half of [chunk.slice(0, mid), chunk.slice(mid)]) {
      const attempt = await attemptWrite(half);
      if (!attempt.error) {
        written += half.length;
        continue;
      }
      await splitAndWrite(half, attempt.error, attempt.refused);
    }
  };

  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size);
    const attempt = await attemptWrite(chunk);
    if (!attempt.error) {
      written += chunk.length;
      continue;
    }
    // Straight to the split: the whole chunk is not tried again unchanged.
    splitBatches += 1;
    try {
      onBatchFailed?.(chunk.length, attempt.error);
    } catch {
      // Same rule as onRowFailed: a broken report must not stop the split.
    }
    await splitAndWrite(chunk, attempt.error, attempt.refused);
  }

  if (written + failed + unconfirmed !== rows.length) {
    throw new Error(
      `[importWriteGateway] ${label}: ${rows.length} صف دخلوا، ${written} اتكتبوا، ${failed} اترفضوا، ${unconfirmed} نتيجة غير مؤكدة — صف ضاع في الطريق`
    );
  }
  return { written, failed, unconfirmed, splitBatches };
}
