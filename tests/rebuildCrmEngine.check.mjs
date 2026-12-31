import assert from 'node:assert/strict';
import {
  createWorkItem, transitionWorkItem, evaluateOperationalRules, rankWorkQueue, validateWorkflowDefinition,
} from '../lib/rebuild/crmEngine.ts';

const workflow = {
  id: 'employee-document-followup', version: 1, kind: 'case', title: 'متابعة مستند',
  initialStatus: 'open',
  statuses: [
    { key: 'open', label: 'مفتوح' },
    { key: 'in_progress', label: 'قيد التنفيذ' },
    { key: 'waiting', label: 'بانتظار' },
    { key: 'resolved', label: 'تم الحل', terminal: true },
    { key: 'dismissed', label: 'مستبعد', terminal: true },
  ],
  terminalStatuses: ['resolved', 'dismissed'],
  transitions: { open: ['in_progress', 'dismissed'], in_progress: ['waiting', 'resolved'], waiting: ['in_progress', 'resolved'] },
  reasonRequiredFor: ['resolved', 'dismissed'],
};
assert.deepEqual(validateWorkflowDefinition(workflow), []);
const invalidWorkflow = {
  ...workflow,
  transitions: { ...workflow.transitions, resolved: ['open'], open: ['unknown'] },
};
assert.ok(validateWorkflowDefinition(invalidWorkflow).some((error) => error.startsWith('WORKFLOW_TERMINAL_HAS_TRANSITIONS')));
assert.ok(validateWorkflowDefinition(invalidWorkflow).some((error) => error.startsWith('WORKFLOW_TRANSITION_TARGET_UNKNOWN')));
assert.ok(validateWorkflowDefinition({ ...workflow, statuses: [null] }).includes('WORKFLOW_STATUS_SHAPE_INVALID'));

const created = createWorkItem({
  id: 'case-1', kind: 'case', workflow, title: 'استكمال مستند',
  priority: 'high', employeeId: 'employee-1',
  now: '2026-12-31T10:00:00Z', actorLabel: 'المشغل',
});
assert.equal(created.item.status, 'open');
assert.equal(created.event.eventType, 'created');
assert.throws(() => transitionWorkItem({
  item: created.item, workflow, nextStatus: 'dismissed', actorLabel: 'المشغل',
  now: '2026-12-31T11:00:00Z',
}), /TRANSITION_REASON_REQUIRED/);
const transitioned = transitionWorkItem({
  item: created.item, workflow, nextStatus: 'in_progress', actorLabel: 'المشغل',
  now: '2026-12-31T11:00:00Z',
});
assert.equal(transitioned.item.status, 'in_progress');
assert.equal(transitioned.event.fromValue, 'open');
assert.equal(transitioned.event.toValue, 'in_progress');
assert.throws(() => transitionWorkItem({
  item: transitioned.item, workflow, nextStatus: 'open', actorLabel: 'المشغل',
  now: '2026-12-31T12:00:00Z',
}), /TRANSITION_NOT_ALLOWED/);

const findings = evaluateOperationalRules({
  now: '2026-12-31T12:00:00Z',
  rules: [
    { id: 'r1', version: 2, enabled: true, kind: 'required_field_missing', fieldKey: 'national_id', title: 'رقم قومي ناقص', suggestedAction: 'راجع الهوية', priority: 'urgent' },
    { id: 'r2', version: 1, enabled: true, kind: 'conflicting_values', fieldKey: 'insured_job', title: 'اختلاف الوظيفة التأمينية', suggestedAction: 'راجع المصدر', priority: 'high' },
    { id: 'r3', version: 1, enabled: false, kind: 'deadline_passed', dueAt: '2026-12-30T00:00:00Z', title: 'متأخر', suggestedAction: 'تابع', priority: 'normal' },
    { id: 'r4', version: 1, enabled: true, kind: 'deadline_passed', dueAt: '2026-12-30T00:00:00Z', title: 'موعد فائت', suggestedAction: 'تابع', priority: 'normal' },
  ],
  evidence: [
    { fieldKey: 'national_id', value: null, sourceRecordId: 'src-1', sourceLabel: 'Database', observedAt: '2026-12-01', approved: false },
    { fieldKey: 'insured_job', value: 'محاسب', sourceRecordId: 'src-2', sourceLabel: 'Social.insurance', observedAt: '2026-12-01', approved: true },
    { fieldKey: 'insured_job', value: 'فني', sourceRecordId: 'src-3', sourceLabel: 'HR Letter', observedAt: '2026-12-02', approved: true },
  ],
});
assert.equal(findings.length, 3);
assert.match(findings[0].explanation, /ليس إثباتًا لنفي/);
assert.match(findings[1].explanation, /لا يتم اختيار قيمة تلقائيًا/);
assert.equal(findings[2].kind, 'deadline_passed');

const queue = rankWorkQueue([
  { priority: 'low', dueAt: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
  { priority: 'urgent', dueAt: null, createdAt: '2026-12-30T00:00:00Z', updatedAt: '2026-12-30T00:00:00Z' },
  { priority: 'high', dueAt: '2026-12-30T00:00:00Z', createdAt: '2026-12-29T00:00:00Z', updatedAt: '2026-12-29T00:00:00Z' },
], '2026-12-31T00:00:00Z');
assert.equal(queue[0].priority, 'urgent');
assert.equal(queue[1].priority, 'high');
console.log('PASS rebuild CRM engine');
