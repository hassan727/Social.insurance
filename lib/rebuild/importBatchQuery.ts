import { getRebuildSupabaseClient } from './supabaseServer';

export async function getImportBatchDetails(batchId: string) {
  const supabase = getRebuildSupabaseClient();
  const batchResult = await supabase.from('import_batches')
    .select('*')
    .eq('id', batchId)
    .maybeSingle();
  if (batchResult.error) throw batchResult.error;
  if (!batchResult.data) return null;

  const [sourceResult, rows] = await Promise.all([
    supabase.from('source_definitions')
      .select('id,company_code,tab_name,source_kind,authority,is_enabled,description')
      .eq('id', batchResult.data.source_definition_id)
      .maybeSingle(),
    fetchRows(supabase, batchId),
  ]);
  if (sourceResult.error) throw sourceResult.error;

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
    rows: rows.map((row) => ({
      ...row,
      candidates: (row.candidate_employee_ids ?? [])
        .map((id) => candidateMap.get(id))
        .filter((item): item is NonNullable<typeof item> => Boolean(item)),
    })),
  };
}

async function fetchRows(supabase: ReturnType<typeof getRebuildSupabaseClient>, batchId: string) {
  const all = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const result = await supabase.from('import_rows')
      .select('*')
      .eq('batch_id', batchId)
      .order('source_row_number')
      .range(offset, offset + pageSize - 1);
    if (result.error) throw result.error;
    all.push(...result.data);
    if (result.data.length < pageSize) break;
  }
  return all;
}
