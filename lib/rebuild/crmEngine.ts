export type WorkItemKind = 'case' | 'task';
export type WorkPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface WorkflowDefinition {
  id: string;
  version: number;
  kind: WorkItemKind;
  title: string;
  initialStatus: string;
  statuses: readonly { key: string; label: string; terminal?: boolean }[];
  terminalStatuses: readonly string[];
  transitions: Readonly<Record<string, readonly string[]>>;
  reasonRequiredFor: readonly string[];
}

export interface WorkItem {
  id: string;
  kind: WorkItemKind;
  workflowId: string;
  workflowVersion: number;
  status: string;
  priority: WorkPriority;
  title: string;
  employeeId?: string | null;
  employeeAccountId?: string | null;
  dueAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkItemEvent {
  workItemId: string;
  eventType: 'created' | 'status_changed' | 'priority_changed' | 'assigned' | 'note_added';
  fromValue?: string | null;
  toValue?: string | null;
  reason?: string | null;
  actorLabel: string;
  occurredAt: string;
}


export function validateWorkflowDefinition(workflow: WorkflowDefinition): string[] {
  const errors: string[] = [];
  if (typeof workflow.id !== 'string' || !workflow.id.trim()) errors.push('WORKFLOW_ID_REQUIRED');
  if (!Number.isInteger(workflow.version) || workflow.version < 1) errors.push('WORKFLOW_VERSION_INVALID');
  if (typeof workflow.title !== 'string' || !workflow.title.trim()) errors.push('WORKFLOW_TITLE_REQUIRED');

  const statuses = Array.isArray(workflow.statuses) ? workflow.statuses : [];
  if (!statuses.length) errors.push('WORKFLOW_STATUSES_REQUIRED');
  const validStatuses = statuses.filter((status) =>
    status && typeof status.key === 'string' && typeof status.label === 'string',
  );
  if (validStatuses.length !== statuses.length) errors.push('WORKFLOW_STATUS_SHAPE_INVALID');
  const statusKeys = validStatuses.map((status) => status.key);
  const uniqueKeys = new Set(statusKeys);
  if (uniqueKeys.size !== statusKeys.length) errors.push('WORKFLOW_STATUS_KEYS_DUPLICATED');
  if (statusKeys.some((key) => !key.trim())) errors.push('WORKFLOW_STATUS_KEY_EMPTY');
  if (validStatuses.some((status) => !status.label.trim())) errors.push('WORKFLOW_STATUS_LABEL_REQUIRED');
  if (!uniqueKeys.has(workflow.initialStatus)) errors.push('WORKFLOW_INITIAL_STATUS_UNKNOWN');

  const declaredTerminal = new Set(
    validStatuses.filter((status) => status.terminal === true).map((status) => status.key),
  );
  const terminalStatuses = Array.isArray(workflow.terminalStatuses) ? workflow.terminalStatuses : [];
  if (!Array.isArray(workflow.terminalStatuses)) errors.push('WORKFLOW_TERMINAL_STATUSES_INVALID');
  const configuredTerminal = new Set(terminalStatuses.filter((status): status is string => typeof status === 'string'));
  if (configuredTerminal.size !== terminalStatuses.length ||
      declaredTerminal.size !== configuredTerminal.size ||
      [...declaredTerminal].some((status) => !configuredTerminal.has(status)) ||
      [...configuredTerminal].some((status) => !uniqueKeys.has(status))) {
    errors.push('WORKFLOW_TERMINAL_STATUSES_MISMATCH');
  }

  const transitions = workflow.transitions && typeof workflow.transitions === 'object'
    ? Object.entries(workflow.transitions)
    : [];
  if (!workflow.transitions || typeof workflow.transitions !== 'object' || Array.isArray(workflow.transitions)) {
    errors.push('WORKFLOW_TRANSITIONS_INVALID');
  }
  for (const [from, rawTargets] of transitions) {
    if (!Array.isArray(rawTargets)) {
      errors.push('WORKFLOW_TRANSITION_TARGETS_INVALID:' + from);
      continue;
    }
    if (!uniqueKeys.has(from)) errors.push('WORKFLOW_TRANSITION_SOURCE_UNKNOWN:' + from);
    if (configuredTerminal.has(from) && rawTargets.length) errors.push('WORKFLOW_TERMINAL_HAS_TRANSITIONS:' + from);
    for (const target of rawTargets) {
      if (typeof target !== 'string' || !uniqueKeys.has(target)) errors.push('WORKFLOW_TRANSITION_TARGET_UNKNOWN:' + from);
      if (target === from) errors.push('WORKFLOW_SELF_TRANSITION:' + from);
    }
  }
  const reasonStatuses = Array.isArray(workflow.reasonRequiredFor) ? workflow.reasonRequiredFor : [];
  if (!Array.isArray(workflow.reasonRequiredFor)) errors.push('WORKFLOW_REASON_STATUSES_INVALID');
  for (const requiredStatus of reasonStatuses) {
    if (typeof requiredStatus !== 'string' || !uniqueKeys.has(requiredStatus)) {
      errors.push('WORKFLOW_REASON_STATUS_UNKNOWN:' + String(requiredStatus));
    }
  }
  return [...new Set(errors)];
}

export interface TransitionResult {
  item: WorkItem;
  event: WorkItemEvent;
}

const priorityWeight: Record<WorkPriority, number> = {
  low: 10,
  normal: 20,
  high: 30,
  urgent: 40,
};

function validDate(value: string, field: string): number {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new Error('INVALID_' + field.toUpperCase());
  return timestamp;
}

function requiredLabel(value: string, code: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error(code);
  return normalized;
}

export function createWorkItem(input: Omit<WorkItem, 'status' | 'workflowVersion' | 'updatedAt' | 'createdAt' | 'workflowId'> & {
  workflow: WorkflowDefinition;
  now: string;
  actorLabel: string;
}): { item: WorkItem; event: WorkItemEvent } {
  const actorLabel = requiredLabel(input.actorLabel, 'ACTOR_LABEL_REQUIRED');
  const workflowErrors = validateWorkflowDefinition(input.workflow);
  if (workflowErrors.length) throw new Error(workflowErrors[0]);
  if (input.kind !== input.workflow.kind) throw new Error('WORKFLOW_KIND_MISMATCH');
  if (!input.workflow.initialStatus) throw new Error('WORKFLOW_INITIAL_STATUS_REQUIRED');
  const now = new Date(validDate(input.now, 'now')).toISOString();
  const item: WorkItem = {
    id: requiredLabel(input.id, 'WORK_ITEM_ID_REQUIRED'),
    kind: input.kind,
    workflowId: input.workflow.id,
    workflowVersion: input.workflow.version,
    status: input.workflow.initialStatus,
    priority: input.priority,
    title: requiredLabel(input.title, 'WORK_ITEM_TITLE_REQUIRED'),
    employeeId: input.employeeId ?? null,
    employeeAccountId: input.employeeAccountId ?? null,
    dueAt: input.dueAt ?? null,
    createdAt: now,
    updatedAt: now,
  };
  if (item.dueAt) validDate(item.dueAt, 'due_at');
  return {
    item,
    event: {
      workItemId: item.id,
      eventType: 'created',
      toValue: item.status,
      actorLabel,
      occurredAt: now,
    },
  };
}

export function transitionWorkItem(input: {
  item: WorkItem;
  workflow: WorkflowDefinition;
  nextStatus: string;
  actorLabel: string;
  reason?: string | null;
  now: string;
}): TransitionResult {
  const actorLabel = requiredLabel(input.actorLabel, 'ACTOR_LABEL_REQUIRED');
  const workflowErrors = validateWorkflowDefinition(input.workflow);
  if (workflowErrors.length) throw new Error(workflowErrors[0]);
  const reason = input.reason?.trim() ?? '';
  if (input.item.workflowId !== input.workflow.id ||
      input.item.workflowVersion !== input.workflow.version ||
      input.item.kind !== input.workflow.kind) {
    throw new Error('WORKFLOW_VERSION_MISMATCH');
  }
  if (input.workflow.terminalStatuses.includes(input.item.status)) throw new Error('WORKFLOW_ALREADY_TERMINAL');
  if (input.item.status === input.nextStatus) throw new Error('STATUS_UNCHANGED');
  const allowed = input.workflow.transitions[input.item.status] ?? [];
  if (!allowed.includes(input.nextStatus)) throw new Error('TRANSITION_NOT_ALLOWED');
  if (input.workflow.reasonRequiredFor.includes(input.nextStatus) && !reason) {
    throw new Error('TRANSITION_REASON_REQUIRED');
  }
  const now = new Date(validDate(input.now, 'now')).toISOString();
  return {
    item: { ...input.item, status: input.nextStatus, updatedAt: now },
    event: {
      workItemId: input.item.id,
      eventType: 'status_changed',
      fromValue: input.item.status,
      toValue: input.nextStatus,
      reason: reason || null,
      actorLabel,
      occurredAt: now,
    },
  };
}

export interface RuleEvidence {
  fieldKey: string;
  value: unknown;
  sourceRecordId: string | null;
  sourceLabel: string | null;
  observedAt: string;
  approved: boolean;
}

export type OperationalRule =
  | {
      id: string;
      version: number;
      enabled: boolean;
      kind: 'required_field_missing';
      fieldKey: string;
      title: string;
      suggestedAction: string;
      priority: WorkPriority;
    }
  | {
      id: string;
      version: number;
      enabled: boolean;
      kind: 'conflicting_values';
      fieldKey: string;
      title: string;
      suggestedAction: string;
      priority: WorkPriority;
    }
  | {
      id: string;
      version: number;
      enabled: boolean;
      kind: 'deadline_passed';
      dueAt: string | null;
      title: string;
      suggestedAction: string;
      priority: WorkPriority;
    };

export interface RuleFinding {
  ruleId: string;
  ruleVersion: number;
  kind: OperationalRule['kind'];
  title: string;
  suggestedAction: string;
  priority: WorkPriority;
  evidence: RuleEvidence[];
  explanation: string;
}

export function evaluateOperationalRules(input: {
  rules: readonly OperationalRule[];
  evidence: readonly RuleEvidence[];
  now: string;
}): RuleFinding[] {
  const now = validDate(input.now, 'now');
  const findings: RuleFinding[] = [];
  for (const rule of input.rules) {
    if (!rule.enabled) continue;
    if (rule.kind === 'required_field_missing') {
      const values = input.evidence.filter((entry) =>
        entry.fieldKey === rule.fieldKey && entry.approved && entry.value !== null &&
        entry.value !== undefined && String(entry.value).trim() !== '',
      );
      if (values.length === 0) {
        findings.push({
          ruleId: rule.id, ruleVersion: rule.version, kind: rule.kind,
          title: rule.title, suggestedAction: rule.suggestedAction, priority: rule.priority,
          evidence: input.evidence.filter((entry) => entry.fieldKey === rule.fieldKey),
          explanation: 'لا توجد قيمة معتمدة للحقل ' + rule.fieldKey + '. هذا نقص بيانات وليس إثباتًا لنفي المعلومة.',
        });
      }
    } else if (rule.kind === 'conflicting_values') {
      const values = input.evidence.filter((entry) =>
        entry.fieldKey === rule.fieldKey && entry.value !== null && entry.value !== undefined,
      );
      const distinct = new Set(values.map((entry) => JSON.stringify(entry.value)));
      if (distinct.size > 1) {
        findings.push({
          ruleId: rule.id, ruleVersion: rule.version, kind: rule.kind,
          title: rule.title, suggestedAction: rule.suggestedAction, priority: rule.priority,
          evidence: values,
          explanation: 'تم العثور على قيم مختلفة للحقل ' + rule.fieldKey + '. يلزم قرار مراجعة ولا يتم اختيار قيمة تلقائيًا.',
        });
      }
    } else if (rule.dueAt && validDate(rule.dueAt, 'due_at') < now) {
      findings.push({
        ruleId: rule.id, ruleVersion: rule.version, kind: rule.kind,
        title: rule.title, suggestedAction: rule.suggestedAction, priority: rule.priority,
        evidence: [],
        explanation: 'تجاوز الموعد المحدد في قاعدة العمل. يلزم متابعة الإجراء.',
      });
    }
  }
  return findings;
}

export function rankWorkQueue<T extends Pick<WorkItem, 'priority' | 'dueAt' | 'createdAt' | 'updatedAt'>>(
  items: readonly T[],
  nowIso: string,
): T[] {
  const now = validDate(nowIso, 'now');
  return [...items].sort((a, b) => {
    const score = (item: T) => {
      const overdue = item.dueAt ? Math.max(0, now - validDate(item.dueAt, 'due_at')) : 0;
      const age = Math.max(0, now - validDate(item.createdAt, 'created_at'));
      return priorityWeight[item.priority] * 1_000_000_000_000 +
        Math.min(overdue, 365 * 24 * 60 * 60 * 1000) * 10 + Math.min(age, 365 * 24 * 60 * 60 * 1000);
    };
    return score(b) - score(a);
  });
}
