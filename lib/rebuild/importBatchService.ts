import type { Json } from '@/types/rebuild-supabase';
import { getRebuildSupabaseClient } from './supabaseServer.ts';
import { getSourceDefinition, validateSourceAssignment } from './sourceRegistry.ts';

export type StagedRowInput = {
  sourceRowNumber: number;
  rawValues: Json[];
  values: Record<string, Json | undefined>;
  status: 'ready' | 'review' | 'blank' | 'totals';
  reasons: string[];
};

export interface SaveImportBatchInput {
  sourceDefinitionId: string;
  companyCode: string;
  sheetName: string;
  fileName: string;
  fileSha256: string;
  periodMonth?: string | null;
  rows: StagedRowInput[];
}

export interface SaveImportBatchResult {
  batchId: string;
  insertedRows: number;
  duplicate: boolean;
  periodStart: string | null;
  periodEnd: string | null;
}

function parseMonthPeriod(value: string | null | undefined): { start: string; end: string } | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) throw new Error('INVALID_PERIOD_MONTH');
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) throw new Error('INVALID_PERIOD_MONTH');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    start: match[1] + '-' + match[2] + '-01',
    end: match[1] + '-' + match[2] + '-' + String(lastDay).padStart(2, '0'),
  };
}

function validateRows(rows: StagedRowInput[]): void {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('NO_IMPORT_ROWS');
  if (rows.length > 8000) throw new Error('TOO_MANY_IMPORT_ROWS');

  const seen = new Set<number>();
  for (const row of rows) {
    if (!Number.isInteger(row.sourceRowNumber) || row.sourceRowNumber < 1) {
      throw new Error('INVALID_SOURCE_ROW_NUMBER');
    }
    if (seen.has(row.sourceRowNumber)) throw new Error('DUPLICATE_SOURCE_ROW_NUMBER');
    seen.add(row.sourceRowNumber);
    if (!Array.isArray(row.rawValues) || row.rawValues.length > 200) {
      throw new Error('INVALID_RAW_ROW');
    }
    if (!row.values || typeof row.values !== 'object' || Array.isArray(row.values)) {
      throw new Error('INVALID_MAPPED_ROW');
    }
    if (!['ready', 'review', 'blank', 'totals'].includes(row.status)) {
      throw new Error('INVALID_ROW_STATUS');
    }
    if (!Array.isArray(row.reasons) || row.reasons.length > 20 ||
        row.reasons.some((reason) => typeof reason !== 'string' || reason.length > 120)) {
      throw new Error('INVALID_ROW_REASONS');
    }
  }
}

export async function saveImportBatch(input: SaveImportBatchInput): Promise<SaveImportBatchResult> {
  if (!input.sourceDefinitionId || input.sourceDefinitionId.length > 120) {
    throw new Error('INVALID_SOURCE_DEFINITION');
  }
  if (!input.fileName || input.fileName.length > 255) throw new Error('INVALID_FILE_NAME');
  if (!/^[a-f0-9]{64}$/i.test(input.fileSha256)) throw new Error('INVALID_FILE_HASH');
  validateRows(input.rows);

  const registeredSource = getSourceDefinition(input.sourceDefinitionId);
  if (!registeredSource) throw new Error('SOURCE_NOT_IMPORTABLE');

  const supabase = getRebuildSupabaseClient();
  const sourceResult = await supabase.from('source_definitions')
    .select('id,company_code,spreadsheet_key,tab_name,source_kind,authority,is_enabled')
    .eq('id', input.sourceDefinitionId)
    .maybeSingle();

  if (sourceResult.error) throw sourceResult.error;
  if (!sourceResult.data) throw new Error('SOURCE_NOT_IMPORTABLE');

  if (!registeredSource.enabled || registeredSource.authority === 'excluded' ||
      registeredSource.authority === 'incomplete') {
    throw new Error('SOURCE_NOT_IMPORTABLE');
  }
  if (!input.sheetName || input.sheetName.length > 120) {
    throw new Error('INVALID_SOURCE_SHEET');
  }
  const assignmentError = validateSourceAssignment(
    registeredSource,
    sourceResult.data,
    input.companyCode,
    input.sheetName,
  );
  if (assignmentError) throw new Error(assignmentError);

  const isMonthly = sourceResult.data.source_kind === 'payroll' ||
    sourceResult.data.source_kind === 'insurance_invoice';
  const period = parseMonthPeriod(input.periodMonth);
  if (isMonthly && !period) throw new Error('PERIOD_MONTH_REQUIRED');

  const hash = input.fileSha256.toLowerCase();
  const saved = await supabase.rpc('save_import_batch_preview', {
    p_source_definition_id: input.sourceDefinitionId,
    p_company_code: input.companyCode,
    p_sheet_name: input.sheetName,
    p_file_name: input.fileName,
    p_file_sha256: input.fileSha256.toLowerCase(),
    p_period_start: period?.start ?? null,
    p_period_end: period?.end ?? null,
    p_rows: input.rows as unknown as Json,
  });

  if (saved.error) throw saved.error;
  if (!saved.data || typeof saved.data !== 'object' || Array.isArray(saved.data)) {
    throw new Error('INVALID_IMPORT_BATCH_RPC_RESPONSE');
  }

  const result = saved.data as unknown as SaveImportBatchResult;
  if (!result.batchId || !Number.isInteger(result.insertedRows) || typeof result.duplicate !== 'boolean') {
    throw new Error('INVALID_IMPORT_BATCH_RPC_RESPONSE');
  }
  return result;
}
