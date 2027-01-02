import type { Database } from '@/types/rebuild-supabase';
import { normalizeNationalId, resolveIdentity, type IdentityRecord } from './identity.ts';
import { getRebuildSupabaseClient } from './supabaseServer.ts';
import { canCreateEmployeeFromSource } from './sourceRegistry.ts';
import { resolveBankCompany } from './accounts.ts';

type ImportRow = Database['public']['Tables']['import_rows']['Row'];

export interface ResolveImportBatchResult {
  batchId: string;
  matched: number;
  newPeople: number;
  review: number;
  skipped: number;
}

async function fetchAllRows(batchId: string): Promise<ImportRow[]> {
  const supabase = getRebuildSupabaseClient();
  const all: ImportRow[] = [];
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

async function fetchEmployeesByIds(ids: string[]) {
  const supabase = getRebuildSupabaseClient();
  const found: Array<{ id: string; national_id: string | null }> = [];
  for (let offset = 0; offset < ids.length; offset += 500) {
    const result = await supabase.from('employees')
      .select('id,national_id')
      .in('id', ids.slice(offset, offset + 500));
    if (result.error) throw result.error;
    found.push(...result.data);
  }
  return found;
}

export async function resolveImportBatchIdentities(batchId: string): Promise<ResolveImportBatchResult> {
  const supabase = getRebuildSupabaseClient();
  const batchResult = await supabase.from('import_batches')
    .select('id,source_definition_id,status')
    .eq('id', batchId)
    .maybeSingle();
  if (batchResult.error) throw batchResult.error;
  if (!batchResult.data) throw new Error('IMPORT_BATCH_NOT_FOUND');
  if (!['preview', 'awaiting_review'].includes(batchResult.data.status)) {
    throw new Error('IMPORT_BATCH_NOT_REVIEWABLE');
  }

  const priorApprovals = await supabase.from('import_rows')
    .select('id', { count: 'exact', head: true })
    .eq('batch_id', batchId)
    .not('identity_approved_at', 'is', null);
  if (priorApprovals.error) throw priorApprovals.error;
  if ((priorApprovals.count ?? 0) > 0) {
    throw new Error('IMPORT_BATCH_HAS_APPROVED_NEW_PEOPLE');
  }

  const sourceResult = await supabase.from('source_definitions')
    .select('company_code,source_kind,is_enabled,authority')
    .eq('id', batchResult.data.source_definition_id)
    .maybeSingle();
  if (sourceResult.error) throw sourceResult.error;
  if (!sourceResult.data || !sourceResult.data.is_enabled ||
      sourceResult.data.authority === 'excluded' || sourceResult.data.authority === 'incomplete') {
    throw new Error('SOURCE_NOT_IMPORTABLE');
  }

  const rows = await fetchAllRows(batchId);
  if (!rows.length) throw new Error('IMPORT_BATCH_EMPTY');

  const accountId = sourceResult.data.company_code === 'BANK' ? null : sourceResult.data.company_code;
  const nationalIds = [...new Set(rows
    .map((row) => normalizeNationalId((row.mapped_values as Record<string, unknown>)?.national_id))
    .filter((value): value is string => value !== null))];
  const employeeCodes = [...new Set(rows
    .map((row) => String((row.mapped_values as Record<string, unknown>)?.employee_code ?? '').trim())
    .filter((value) => value.length > 0))];

  const employeesByNationalId: Array<{ id: string; national_id: string | null }> = [];
  for (let offset = 0; offset < nationalIds.length; offset += 500) {
    const result = await supabase.from('employees')
      .select('id,national_id')
      .in('national_id', nationalIds.slice(offset, offset + 500));
    if (result.error) throw result.error;
    employeesByNationalId.push(...result.data);
  }

  const accountRows: Array<{ employee_id: string; account_code: string; employee_code: string | null }> = [];
  if (accountId && employeeCodes.length) {
    for (let offset = 0; offset < employeeCodes.length; offset += 500) {
      const result = await supabase.from('employee_accounts')
        .select('employee_id,account_code,employee_code')
        .eq('account_code', accountId)
        .in('employee_code', employeeCodes.slice(offset, offset + 500));
      if (result.error) throw result.error;
      accountRows.push(...result.data);
    }
  }

  const employeeIds = [...new Set([
    ...employeesByNationalId.map((item) => item.id),
    ...accountRows.map((item) => item.employee_id),
  ])];
  const employeeDetails = await fetchEmployeesByIds(employeeIds);
  const employeesById = new Map(employeeDetails.map((item) => [item.id, item]));

  const identityRecords: IdentityRecord[] = [
    ...employeeDetails.map((item) => ({ id: item.id, nationalId: item.national_id })),
    ...accountRows.map((item) => ({
      id: item.employee_id,
      nationalId: employeesById.get(item.employee_id)?.national_id,
      accountId: item.account_code,
      employeeCode: item.employee_code,
    })),
  ];

  const canCreatePerson = canCreateEmployeeFromSource({ kind: sourceResult.data.source_kind as import('./sourceRegistry.ts').SourceKind });

  let matched = 0;
  let newPeople = 0;
  let review = 0;
  let skipped = 0;
  const updates: Array<Database['public']['Tables']['import_rows']['Insert']> = [];

  for (const row of rows) {
    const rawMapped = row.mapped_values as Record<string, unknown>;
    const normalizedNationalId = normalizeNationalId(rawMapped.national_id);
    const mapped = normalizedNationalId
      ? { ...rawMapped, national_id: normalizedNationalId }
      : rawMapped;
    if (row.row_status === 'blank' || row.row_status === 'totals') {
      skipped += 1;
      updates.push({
        id: row.id,
        batch_id: row.batch_id,
        source_row_number: row.source_row_number,
        raw_values: row.raw_values,
        mapped_values: row.mapped_values,
        row_status: row.row_status,
        reasons: row.reasons,
        identity_status: 'pending',
        identity_reason: null,
        candidate_employee_ids: [],
        resolved_employee_id: null,
        resolution_method: null,
      });
      continue;
    }

    if (row.row_status === 'review' && row.identity_status === 'pending') {
      review += 1;
      updates.push({
        id: row.id,
        batch_id: row.batch_id,
        source_row_number: row.source_row_number,
        raw_values: row.raw_values,
        mapped_values: row.mapped_values,
        row_status: 'review',
        reasons: row.reasons,
        identity_status: 'review',
        identity_reason: 'header_mapping_review',
        candidate_employee_ids: [],
        resolved_employee_id: null,
        resolution_method: null,
      });
      continue;
    }

    const bankCompany = sourceResult.data.company_code === 'BANK'
      ? resolveBankCompany(mapped.company_name)
      : null;
    if (bankCompany?.kind === 'review') {
      review += 1;
      updates.push({
        id: row.id,
        batch_id: row.batch_id,
        source_row_number: row.source_row_number,
        raw_values: row.raw_values,
        mapped_values: row.mapped_values,
        row_status: 'review',
        reasons: [...row.reasons, 'account:' + bankCompany.reason],
        identity_status: 'review',
        identity_reason: 'bank_company_' + bankCompany.reason,
        candidate_employee_ids: [],
        resolved_employee_id: null,
        resolution_method: null,
      });
      continue;
    }
    const rowAccountId = bankCompany?.kind === 'matched' ? bankCompany.accountCode : accountId;
    const mappedValues = (bankCompany?.kind === 'matched'
      ? { ...mapped, resolved_account_code: bankCompany.accountCode }
      : mapped) as ImportRow['mapped_values'];

    const resolution = resolveIdentity({
      nationalId: mapped.national_id,
      accountId: rowAccountId,
      employeeCode: mapped.employee_code,
    }, identityRecords);

    if (resolution.kind === 'matched') {
      matched += 1;
      updates.push({
        id: row.id,
        batch_id: row.batch_id,
        source_row_number: row.source_row_number,
        raw_values: row.raw_values,
        mapped_values: mappedValues,
        row_status: 'ready',
        reasons: row.reasons,
        identity_status: 'matched',
        identity_reason: null,
        candidate_employee_ids: [resolution.person.id],
        resolved_employee_id: resolution.person.id,
        resolution_method: resolution.matchedBy,
      });
      continue;
    }

    if (resolution.kind === 'new_person' && canCreatePerson) {
      newPeople += 1;
      updates.push({
        id: row.id,
        batch_id: row.batch_id,
        source_row_number: row.source_row_number,
        raw_values: row.raw_values,
        mapped_values: mappedValues,
        row_status: 'review',
        reasons: row.reasons,
        identity_status: 'new_person',
        identity_reason: null,
        candidate_employee_ids: [],
        resolved_employee_id: null,
        resolution_method: null,
      });
      continue;
    }

    const reason = resolution.kind === 'new_person' ? 'not_found' : resolution.reason;
    const candidates = resolution.kind === 'review'
      ? [...new Set(resolution.candidates.map((item) => item.id))]
      : [];
    review += 1;
    updates.push({
      id: row.id,
      batch_id: row.batch_id,
      source_row_number: row.source_row_number,
      raw_values: row.raw_values,
      mapped_values: mappedValues,
      row_status: 'review',
      reasons: [...row.reasons, 'identity:' + reason],
      identity_status: 'review',
      identity_reason: reason,
      candidate_employee_ids: candidates,
      resolved_employee_id: null,
      resolution_method: null,
    });
  }

  const rpcUpdates = updates.map((row) => ({
    id: row.id,
    row_status: row.row_status,
    identity_status: row.identity_status,
    identity_reason: row.identity_reason ?? null,
    resolution_method: row.resolution_method ?? null,
    resolved_employee_id: row.resolved_employee_id ?? null,
    mapped_values: row.mapped_values,
    candidate_employee_ids: row.candidate_employee_ids ?? [],
    reasons: row.reasons ?? [],
  }));

  const persisted = await supabase.rpc('apply_import_identity_resolution', {
    p_batch_id: batchId,
    p_updates: rpcUpdates,
  });
  if (persisted.error) throw persisted.error;

  return { batchId, matched, newPeople, review, skipped };
}


export interface CommitImportBatchResult {
  batchId: string;
  processed: number;
  createdEmployees: number;
  resignationRecords: number;
  remainingRows: number;
  status: 'completed' | 'awaiting_review';
}

export async function commitImportBatch(batchId: string): Promise<CommitImportBatchResult> {
  const supabase = getRebuildSupabaseClient();
  const result = await supabase.rpc('commit_import_batch', {
    p_batch_id: batchId,
    p_actor_label: 'rebuild-import-review',
  });
  if (result.error) throw result.error;
  return result.data as unknown as CommitImportBatchResult;
}


export interface ApproveImportNewPersonResult {
  batchId: string;
  rowId: string;
  approved: boolean;
  duplicate: boolean;
  approvedBy: string;
  approvedAt: string;
}

export async function approveImportNewPerson(
  batchId: string,
  rowId: string,
): Promise<ApproveImportNewPersonResult> {
  const supabase = getRebuildSupabaseClient();
  const result = await supabase.rpc('approve_import_new_person', {
    p_batch_id: batchId,
    p_import_row_id: rowId,
    p_actor_label: 'admin-session',
  });
  if (result.error) throw result.error;
  if (!result.data || typeof result.data !== 'object' || Array.isArray(result.data)) {
    throw new Error('INVALID_IMPORT_APPROVAL_RPC_RESPONSE');
  }
  const data = result.data as unknown as ApproveImportNewPersonResult;
  if (!data.approved || data.batchId !== batchId || data.rowId !== rowId || !data.approvedAt) {
    throw new Error('INVALID_IMPORT_APPROVAL_RPC_RESPONSE');
  }
  return data;
}
