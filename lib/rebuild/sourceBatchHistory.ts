export interface ImportBatchHistoryRow {
  id: string;
  source_definition_id: string;
  file_name: string;
  file_sha256: string | null;
  period_start: string | null;
  status: string;
  total_rows: number;
  ready_rows: number;
  review_rows: number;
  rejected_rows: number;
  created_at: string;
  completed_at: string | null;
}

export interface SourceBatchHistory {
  importCount: number;
  latest: ImportBatchHistoryRow | null;
  previousSamePeriod: ImportBatchHistoryRow | null;
  samePeriodVersionCount: number;
}

/** Summarize a source's persisted batches without treating previews as approved imports. */
export function summarizeSourceBatchHistory(
  rows: readonly ImportBatchHistoryRow[],
): SourceBatchHistory {
  const ordered = [...rows].sort((a, b) =>
    b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
  );
  const latest = ordered[0] ?? null;
  if (!latest) {
    return { importCount: 0, latest: null, previousSamePeriod: null, samePeriodVersionCount: 0 };
  }

  if (!latest.period_start) {
    return { importCount: ordered.length, latest, previousSamePeriod: null, samePeriodVersionCount: 0 };
  }

  const samePeriod = ordered.filter((row) => row.period_start === latest.period_start);
  return {
    importCount: ordered.length,
    latest,
    previousSamePeriod: samePeriod[1] ?? null,
    samePeriodVersionCount: samePeriod.length,
  };
}
