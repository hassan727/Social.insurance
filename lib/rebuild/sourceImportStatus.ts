import { getRebuildSupabaseClient } from './supabaseServer.ts';
import { getSourceRegistryDrift, type PersistedSourceDefinition } from './sourceRegistry.ts';
import { summarizeSourceBatchHistory, type ImportBatchHistoryRow } from './sourceBatchHistory.ts';

export interface SourceImportStatus {
  id: string;
  companyCode: string;
  spreadsheetKey: string;
  tabName: string;
  sourceKind: string;
  authority: string;
  enabled: boolean;
  description: string;
  importCount: number;
  latestBatch: null | {
    fileName: string;
    periodStart: string | null;
    status: string;
    totalRows: number;
    readyRows: number;
    reviewRows: number;
    rejectedRows: number;
    createdAt: string;
    completedAt: string | null;
    samePeriodVersionCount: number;
    previousVersion: null | {
      fileName: string;
      createdAt: string;
      status: string;
      fileSha256: string | null;
    };
  };
}

/**
 * Returns catalogue metadata and persisted import-batch history.
 * A saved preview is deliberately not described as an approved data import.
 */
export async function getSourceImportStatus(): Promise<SourceImportStatus[]> {
  const supabase = getRebuildSupabaseClient();
  const [sourceResult, batchRows] = await Promise.all([
    supabase.from('source_definitions')
      .select('id,company_code,spreadsheet_key,tab_name,source_kind,authority,is_enabled,description')
      .order('company_code')
      .order('tab_name'),
    (async () => {
      // PostgREST applies a maximum response size. Read history in stable,
      // bounded pages so older batches are not silently omitted from counts
      // or same-period version comparisons.
      const pageSize = 1000;
      const rows: ImportBatchHistoryRow[] = [];
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await supabase.from('import_batches')
          .select('id,source_definition_id,file_name,file_sha256,period_start,status,total_rows,ready_rows,review_rows,rejected_rows,created_at,completed_at')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(offset, offset + pageSize - 1);
        if (error) throw error;
        const page = (data ?? []) as ImportBatchHistoryRow[];
        rows.push(...page);
        if (page.length < pageSize) break;
      }
      return rows;
    })(),
  ]);

  if (sourceResult.error) throw sourceResult.error;

  const sourceDrift = getSourceRegistryDrift((sourceResult.data ?? []) as PersistedSourceDefinition[]);
  if (sourceDrift.length) {
    throw new Error(`SOURCE_REGISTRY_DATABASE_DRIFT:${sourceDrift.join(',')}`);
  }

  const batchesBySource = new Map<string, ImportBatchHistoryRow[]>();
  for (const batch of batchRows) {
    const history = batchesBySource.get(batch.source_definition_id) ?? [];
    history.push(batch);
    batchesBySource.set(batch.source_definition_id, history);
  }

  return (sourceResult.data ?? []).map((source) => {
    const history = summarizeSourceBatchHistory(batchesBySource.get(source.id) ?? []);
    const latest = history.latest;
    return {
      id: source.id,
      companyCode: source.company_code,
      spreadsheetKey: source.spreadsheet_key,
      tabName: source.tab_name,
      sourceKind: source.source_kind,
      authority: source.authority,
      enabled: source.is_enabled,
      description: source.description,
      importCount: history.importCount,
      latestBatch: latest ? {
        fileName: latest.file_name,
        periodStart: latest.period_start,
        status: latest.status,
        totalRows: latest.total_rows,
        readyRows: latest.ready_rows,
        reviewRows: latest.review_rows,
        rejectedRows: latest.rejected_rows,
        createdAt: latest.created_at,
        completedAt: latest.completed_at,
        samePeriodVersionCount: history.samePeriodVersionCount,
        previousVersion: history.previousSamePeriod ? {
          fileName: history.previousSamePeriod.file_name,
          createdAt: history.previousSamePeriod.created_at,
          status: history.previousSamePeriod.status,
          fileSha256: history.previousSamePeriod.file_sha256,
        } : null,
      } : null,
    };
  });
}
