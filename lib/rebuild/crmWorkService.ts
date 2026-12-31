import 'server-only';

import type { Database } from '@/types/rebuild-supabase';
import { rankWorkQueue, validateWorkflowDefinition, type WorkItem, type WorkflowDefinition } from './crmEngine.ts';
import { isReadOnlyRebuildEnvironment } from './runtimePolicy.ts';
import { getRebuildSupabaseClient } from './supabaseServer.ts';

type WorkItemRow = Database['public']['Tables']['crm_work_items']['Row'];

export interface CreateCrmWorkItemInput {
  kind: 'case' | 'task';
  workflowId: string;
  workflowVersion: number;
  title: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  actorLabel: string;
  description?: string | null;
  employeeId?: string | null;
  employeeAccountId?: string | null;
  assignedToLabel?: string | null;
  dueAt?: string | null;
}

export async function createCrmWorkItem(input: CreateCrmWorkItemInput) {
  if (isReadOnlyRebuildEnvironment()) throw new Error('CRM_PREVIEW_READ_ONLY');
  const supabase = getRebuildSupabaseClient();
  const { data, error } = await supabase.rpc('crm_create_work_item', {
    p_kind: input.kind,
    p_workflow_id: input.workflowId,
    p_workflow_version: input.workflowVersion,
    p_title: input.title,
    p_priority: input.priority,
    p_created_by_label: input.actorLabel,
    p_description: input.description ?? undefined,
    p_employee_id: input.employeeId ?? undefined,
    p_employee_account_id: input.employeeAccountId ?? undefined,
    p_assigned_to_label: input.assignedToLabel ?? undefined,
    p_due_at: input.dueAt ?? undefined,
  });
  if (error) throw error;
  const created = data?.[0];
  if (!created) throw new Error('CRM_WORK_ITEM_CREATE_EMPTY_RESULT');
  return created;
}

export async function transitionCrmWorkItem(input: {
  workItemId: string;
  nextStatus: string;
  actorLabel: string;
  reason?: string | null;
}) {
  if (isReadOnlyRebuildEnvironment()) throw new Error('CRM_PREVIEW_READ_ONLY');
  const supabase = getRebuildSupabaseClient();
  const { data, error } = await supabase.rpc('crm_transition_work_item', {
    p_work_item_id: input.workItemId,
    p_next_status: input.nextStatus,
    p_actor_label: input.actorLabel,
    p_reason: input.reason ?? undefined,
  });
  if (error) throw error;
  const transitioned = data?.[0];
  if (!transitioned) throw new Error('CRM_WORK_ITEM_TRANSITION_EMPTY_RESULT');
  return transitioned;
}

function toDomainWorkItem(row: WorkItemRow): WorkItem {
  return {
    id: row.id,
    kind: row.kind as WorkItem['kind'],
    workflowId: row.workflow_id,
    workflowVersion: row.workflow_version,
    title: row.title,
    status: row.status,
    priority: row.priority as WorkItem['priority'],
    employeeId: row.employee_id,
    employeeAccountId: row.employee_account_id,
    dueAt: row.due_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listCrmWorkQueue(input: {
  limit?: number;
  now?: string;
} = {}): Promise<WorkItem[]> {
  const supabase = getRebuildSupabaseClient();
  const limit = Math.max(1, Math.min(input.limit ?? 200, 1000));
  const [itemsResult, workflowsResult] = await Promise.all([
    supabase.from('crm_work_items').select('*').order('created_at', { ascending: false }).limit(limit),
    supabase.from('crm_workflows').select('workflow_id,version,definition'),
  ]);
  if (itemsResult.error) throw itemsResult.error;
  if (workflowsResult.error) throw workflowsResult.error;

  const terminalStatuses = new Map<string, Set<string>>();
  for (const workflow of workflowsResult.data) {
    const definition = workflow.definition as Record<string, unknown>;
    const terminal = Array.isArray(definition.terminalStatuses)
      ? definition.terminalStatuses.filter((status): status is string => typeof status === 'string')
      : [];
    terminalStatuses.set(workflow.workflow_id + ':' + workflow.version, new Set(terminal));
  }

  const active = itemsResult.data
    .filter((row) => !terminalStatuses.get(row.workflow_id + ':' + row.workflow_version)?.has(row.status))
    .map(toDomainWorkItem);
  return rankWorkQueue(active, input.now ?? new Date().toISOString());
}

export async function listCrmWorkflows() {
  const supabase = getRebuildSupabaseClient();
  const { data, error } = await supabase.from('crm_workflows')
    .select('*')
    .eq('is_active', true)
    .order('workflow_id')
    .order('version', { ascending: false });
  if (error) throw error;
  return data;
}

export async function publishCrmWorkflow(input: {
  workflowId: string;
  kind: 'case' | 'task';
  title: string;
  definition: Omit<WorkflowDefinition, 'id' | 'version' | 'kind' | 'title'>;
  actorLabel: string;
}) {
  if (isReadOnlyRebuildEnvironment()) throw new Error('CRM_PREVIEW_READ_ONLY');
  const workflow: WorkflowDefinition = {
    ...input.definition,
    id: input.workflowId,
    version: 1,
    kind: input.kind,
    title: input.title,
  };
  const errors = validateWorkflowDefinition(workflow);
  if (errors.length) throw new Error('WORKFLOW_DEFINITION_INVALID:' + errors.join(','));
  const supabase = getRebuildSupabaseClient();
  const { data, error } = await supabase.rpc('crm_publish_workflow_version', {
    p_workflow_id: input.workflowId,
    p_kind: input.kind,
    p_title: input.title,
    p_definition: input.definition as unknown as Database['public']['Tables']['crm_workflows']['Insert']['definition'],
    p_actor_label: input.actorLabel,
  });
  if (error) throw error;
  const published = data?.[0];
  if (!published) throw new Error('CRM_WORKFLOW_PUBLISH_EMPTY_RESULT');
  return published;
}
