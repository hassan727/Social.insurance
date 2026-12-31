import { getRebuildSupabaseClient } from './supabaseServer.ts';

export async function getImportBatchDetails(batchId: string, page = 1, pageSize = 100) {
  const supabase = getRebuildSupabaseClient();
  const batchResult = await supabase.from('import_batches')
    .select('*')
    .eq('id', batchId)
    .maybeSingle();
  if (batchResult.error) throw batchResult.error;
  if (!batchResult.data) return null;

  const [sourceResult, rowsResult] = await Promise.all([
    supabase.from('source_definitions')
      .select('id,company_code,tab_name,source_kind,authority,is_enabled,description')
      .eq('id', batchResult.data.source_definition_id)
      .maybeSingle(),
    supabase.from('import_rows')
      .select('*', { count: 'exact' })
      .eq('batch_id', batchId)
      .order('source_row_number')
      .range((page - 1) * pageSize, page * pageSize - 1),
  ]);
  if (sourceResult.error) throw sourceResult.error;
  if (rowsResult.error) throw rowsResult.error;

  const rows = rowsResult.data;
  const candidateIds = [...new Set(rows.flatMap((row) => row.candidate_employee_ids ?? []))];
  const candidateMap = new Map<string, { id: string; national_id: string | null; display_name: string | null }>();
  for (let offset = 0; offset < candidateIds.length; offset += 500) {
    const result = await supabase.from('employees')
      .select('id,national_id,display_name')
      .in('id', candidateIds.slice(offset, offset + 500));
    if (result.error) throw result.error;
    for (const employee of result.data) candidateMap.set(employee.id, employee);
  }

  return {
    batch: batchResult.data,
    source: sourceResult.data,
    page,
    pageSize,
    totalRows: rowsResult.count ?? 0,
    rows: rows.map((row) => ({
      ...row,
      candidates: (row.candidate_employee_ids ?? [])
        .map((id) => candidateMap.get(id))
        .filter((item): item is NonNullable<typeof item> => Boolean(item)),
    })),
  };
}
