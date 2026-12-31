import { getRebuildSupabaseClient } from './supabaseServer.ts';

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
  };
}

/**
 * Returns catalogue metadata and the actual persisted import-batch history.
 * A saved preview is deliberately not described as an approved data import.
 */
export async function getSourceImportStatus(): Promise<SourceImportStatus[]> {
  const supabase = getRebuildSupabaseClient();
  const [sourceResult, batchResult] = await Promise.all([
    supabase.from('source_definitions')
      .select('id,company_code,spreadsheet_key,tab_name,source_kind,authority,is_enabled,description')
      .order('company_code')
      .order('tab_name'),
    supabase.from('import_batches')
      .select('source_definition_id,file_name,period_start,status,total_rows,ready_rows,review_rows,rejected_rows,created_at,completed_at')
      .order('created_at', { ascending: false })
      .limit(5000),
  ]);

  if (sourceResult.error) throw sourceResult.error;
  if (batchResult.error) throw batchResult.error;

  const batchesBySource = new Map<string, typeof batchResult.data>();
  for (const batch of batchResult.data ?? []) {
    const history = batchesBySource.get(batch.source_definition_id) ?? [];
    history.push(batch);
    batchesBySource.set(batch.source_definition_id, history);
  }

  return (sourceResult.data ?? []).map((source) => {
    const history = batchesBySource.get(source.id) ?? [];
    const latest = history[0];
    return {
      id: source.id,
      companyCode: source.company_code,
      spreadsheetKey: source.spreadsheet_key,
      tabName: source.tab_name,
      sourceKind: source.source_kind,
      authority: source.authority,
      enabled: source.is_enabled,
      description: source.description,
      importCount: history.length,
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
      } : null,
    };
  });
}
