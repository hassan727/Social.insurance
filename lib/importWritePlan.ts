/**
 * Import write plan.
 *
 * The import engine never writes to the database. It reads a workbook window,
 * decides what each row means, and returns a plan: an ordered list of typed
 * operations. `commit_import_batch` executes that plan in one transaction and is
 * the only writer (see supabase/migrations/20261227000004_commit_import_batch_v2.sql).
 *
 * Two rules shape this file:
 *   1. Every operation names the columns it writes, and the column list is checked
 *      here against the same whitelist the SQL function enforces. There is no
 *      generic insert and no free-form SQL anywhere in the plan.
 *   2. New records are referenced by `ref` strings the plan itself defines, so the
 *      engine never has to know a uuid before the batch commits. The function
 *      resolves them in order.
 */

export const PLAN_VERSION = 1;

/** Every operation type the SQL function accepts. Anything else is refused. */
export const OP_TYPES = [
  'person.create',
  'identifier.ensure',
  'account.ensure',
  'legacy_mapping.ensure',
  'profile.upsert',
  'history.append',
  'payroll.upsert',
  'insurance.upsert',
  'incoming.upsert',
  'resignation.upsert',
  'conflict.add',
  'source_row.store',
  'link.store',
  'review.enqueue',
] as const;

export type OpType = (typeof OP_TYPES)[number];

/**
 * Columns each destination operation may write. This list is duplicated in the
 * SQL function on purpose: the engine refuses a plan before it is sent, and the
 * database refuses it again if it ever disagrees.
 */
export const COLUMN_WHITELIST = {
  'payroll.upsert': [
    'import_id', 'period_year', 'period_month', 'account_id', 'person_id',
    'employee_account_id', 'source_row_id', 'employee_code', 'national_id',
    'employee_name', 'attendance_days', 'job_title', 'region', 'department',
    'sap_code', 'review_status', 'note', 'raw_data', 'source_row', 'source_type',
    'identity_key', 'match_key', 'match_basis', 'matched_at', 'matched_by',
    'net_salary', 'current_status', 'is_archived', 'archive_reason',
  ],
  'insurance.upsert': [
    'import_id', 'period_year', 'period_month', 'account_id', 'person_id',
    'employee_account_id', 'source_row_id', 'employee_code', 'employee_name',
    'national_id', 'insurance_number', 'job_title', 'region', 'department',
    'sap_code', 'raw_data', 'source_row', 'source_type', 'identity_key',
    'match_key', 'match_basis', 'matched_at', 'matched_by', 'insurance_wage',
    'is_archived', 'archive_reason', 'current_status',
  ],
  'incoming.upsert': [
    'import_id', 'person_id', 'source_row_id', 'employee_code', 'employee_name',
    'national_id', 'job_title', 'status', 'company_account', 'insurance_number',
    'insurance_status', 'termination_reason', 'form_type', 'insurance_job_title',
    'subscription_start_date', 'subscription_end_date', 'supply_method',
    'crm_number', 'record_date', 'note', 'raw_data', 'identity_key',
    'insurance_state', 'procedure_status', 'supply_status', 'has_contradiction',
    'contradiction_reason', 'status_raw', 'activity_state',
  ],
  'resignation.upsert': [
    'import_id', 'account_id', 'person_id', 'source_row_id', 'employee_code',
    'employee_name', 'national_id', 'resignation_date', 'last_working_day',
    'resignation_type', 'insurance_supply_type', 'supply_date', 'raw_data',
    'identity_key',
  ],
  'conflict.add': [
    'source_row_id', 'conflict_type', 'conflict_data', 'confidence_score', 'resolved',
  ],
} as const;

export type DestinationOp = keyof typeof COLUMN_WHITELIST;

/** Values a plan may carry: anything JSON can hold. */
export type PlanValue = string | number | boolean | null | PlanValue[] | { [k: string]: PlanValue };

export interface PlanOperation {
  op: OpType;
  /** Name this operation's result so a later operation can reference it. */
  ref?: string;
  [key: string]: PlanValue | undefined;
}

export interface WritePlan {
  version: number;
  operations: PlanOperation[];
  /**
   * How the window was counted, so the database can store the same numbers the
   * builder saw instead of deriving them from the range alone (2026-12-28 review):
   *   rows_scanned       rows the window covered
   *   blank_rows_skipped rows that held nothing and produced no operation
   */
  counts?: { rows_scanned: number; blank_rows_skipped: number };
}

export interface PlanValidationIssue {
  index: number;
  op: string;
  message: string;
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

/**
 * Collects operations in dependency order and hands out stable refs. The engine
 * uses it so no caller has to know a uuid that the database will create.
 */
export class WritePlanBuilder {
  private readonly operations: PlanOperation[] = [];
  private refSeq = 0;

  private nextRef(prefix: string): string {
    this.refSeq += 1;
    return `${prefix}${this.refSeq}`;
  }

  private push(op: PlanOperation): PlanOperation {
    this.operations.push(op);
    return op;
  }

  personCreate(): string {
    const ref = this.nextRef('person');
    this.push({ op: 'person.create', ref });
    return ref;
  }

  identifierEnsure(input: {
    personRef?: string;
    personId?: string | null;
    kind: 'national_id' | 'employee_code';
    value: string;
    accountId?: number | null;
    isCurrent?: boolean;
    reason?: string;
    recordedBy?: string;
  }): void {
    this.push({
      op: 'identifier.ensure',
      ...(input.personRef ? { person_ref: input.personRef } : {}),
      ...(input.personId ? { person_id: input.personId } : {}),
      kind: input.kind,
      value: input.value,
      account_id: input.accountId ?? null,
      is_current: input.isCurrent ?? true,
      reason: input.reason ?? null,
      recorded_by: input.recordedBy ?? null,
    });
  }

  accountEnsure(input: {
    personRef?: string;
    personId?: string | null;
    accountId: number;
    relationshipStatus?: string;
  }): string {
    const ref = this.nextRef('acct');
    this.push({
      op: 'account.ensure',
      ref,
      ...(input.personRef ? { person_ref: input.personRef } : {}),
      ...(input.personId ? { person_id: input.personId } : {}),
      account_id: input.accountId,
      relationship_status: input.relationshipStatus ?? 'historical_unverified',
    });
    return ref;
  }

  legacyMappingEnsure(input: {
    accountRef?: string;
    employeeAccountId?: string | null;
    personRef?: string;
    personId?: string | null;
    reason?: string;
  }): string {
    const ref = this.nextRef('legacy');
    this.push({
      op: 'legacy_mapping.ensure',
      ref,
      ...(input.accountRef ? { employee_account_ref: input.accountRef } : {}),
      ...(input.employeeAccountId ? { employee_account_id: input.employeeAccountId } : {}),
      ...(input.personRef ? { person_ref: input.personRef } : {}),
      ...(input.personId ? { person_id: input.personId } : {}),
      mapping_reason: input.reason ?? null,
    });
    return ref;
  }

  profileUpsert(input: {
    accountRef?: string;
    employeeAccountId?: string | null;
    legacyRef?: string;
    legacyEmployeeId?: string | null;
    employeeName: string;
    employeeCode?: string | null;
    currentStatus?: string | null;
    currentJobTitle?: string | null;
    currentRegion?: string | null;
    currentDepartment?: string | null;
    insuranceNumber?: string | null;
    insuranceStatus?: string | null;
    insuranceSalary?: string | null;
    insuranceJobTitle?: string | null;
    hireDate?: string | null;
    phoneNumber?: string | null;
    address?: string | null;
    lastImportId?: string | null;
    legacyRow: Record<string, PlanValue>;
  }): void {
    this.push({
      op: 'profile.upsert',
      ...(input.accountRef ? { employee_account_ref: input.accountRef } : {}),
      ...(input.employeeAccountId ? { employee_account_id: input.employeeAccountId } : {}),
      ...(input.legacyRef ? { legacy_employee_ref: input.legacyRef } : {}),
      ...(input.legacyEmployeeId ? { legacy_employee_id: input.legacyEmployeeId } : {}),
      employee_name: input.employeeName,
      employee_code: input.employeeCode ?? null,
      current_status: input.currentStatus ?? null,
      current_job_title: input.currentJobTitle ?? null,
      current_region: input.currentRegion ?? null,
      current_department: input.currentDepartment ?? null,
      insurance_number: input.insuranceNumber ?? null,
      insurance_status: input.insuranceStatus ?? null,
      insurance_salary: input.insuranceSalary ?? null,
      insurance_job_title: input.insuranceJobTitle ?? null,
      hire_date: input.hireDate ?? null,
      phone_number: input.phoneNumber ?? null,
      address: input.address ?? null,
      last_import_id: input.lastImportId ?? null,
      legacy_row: input.legacyRow,
    });
  }

  historyAppend(input: {
    legacyRef?: string;
    legacyEmployeeId?: string | null;
    changeType: string;
    changedFields?: string[];
    oldValues?: Record<string, PlanValue> | null;
    newValues?: Record<string, PlanValue> | null;
    importId?: string | null;
    changeReason?: string | null;
  }): void {
    this.push({
      op: 'history.append',
      ...(input.legacyRef ? { employee_ref: input.legacyRef } : {}),
      ...(input.legacyEmployeeId ? { employee_id: input.legacyEmployeeId } : {}),
      change_type: input.changeType,
      changed_fields: input.changedFields ?? [],
      old_values: input.oldValues ?? null,
      new_values: input.newValues ?? null,
      import_id: input.importId ?? null,
      change_reason: input.changeReason ?? null,
    });
  }

  /** A destination row that already knows its stable source row. */
  destination(op: DestinationOp, columns: Record<string, PlanValue>): void {
    this.push({ op, ...columns });
  }

  /** A source row exactly as the sheet shows it. Returns its ref. */
  sourceRow(input: {
    tabId: number;
    rowNumber: number;
    sourceRowIndex: number;
    cells: string[];
  }): string {
    const ref = this.nextRef('src');
    this.push({
      op: 'source_row.store',
      ref,
      tab_id: input.tabId,
      row_number: input.rowNumber,
      source_row_index: input.sourceRowIndex,
      cells: input.cells,
    });
    return ref;
  }

  linkStore(input: {
    sourceRowRef: string;
    basis: 'nid_current' | 'nid_history' | 'unified_number';
    nidSeen?: string | null;
    personId?: string | null;
    personRef?: string | null;
    employeeAccountId?: string | null;
    employeeAccountRef?: string | null;
  }): void {
    this.push({
      op: 'link.store',
      source_row_ref: input.sourceRowRef,
      basis: input.basis,
      nid_seen: input.nidSeen ?? null,
      ...(input.personId ? { person_id: input.personId } : {}),
      ...(input.personRef ? { person_ref: input.personRef } : {}),
      ...(input.employeeAccountId ? { employee_account_id: input.employeeAccountId } : {}),
      ...(input.employeeAccountRef ? { employee_account_ref: input.employeeAccountRef } : {}),
    });
  }

  reviewEnqueue(input: {
    sourceRowRef: string;
    reason:
      | 'no_nid_placeholder_only'
      | 'no_nid_has_data'
      | 'nid_invalid_format'
      | 'nid_unknown'
      | 'nid_conflicts_with_master'
      | 'blank_row'
      | 'approved_other_account';
    detail?: string | null;
    personId?: string | null;
    employeeAccountId?: string | null;
  }): void {
    this.push({
      op: 'review.enqueue',
      source_row_ref: input.sourceRowRef,
      reason: input.reason,
      detail: input.detail ?? null,
      person_id: input.personId ?? null,
      employee_account_id: input.employeeAccountId ?? null,
    });
  }

  size(): number {
    return this.operations.length;
  }

  toPlan(counts?: { rows_scanned: number; blank_rows_skipped: number }): WritePlan {
    return {
      version: PLAN_VERSION,
      operations: [...this.operations],
      ...(counts ? { counts } : {}),
    };
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** Fields every operation of a type must carry before it may be sent. */
const REQUIRED_FIELDS: Record<OpType, string[]> = {
  'person.create': [],
  'identifier.ensure': ['kind', 'value'],
  'account.ensure': ['account_id'],
  'legacy_mapping.ensure': [],
  'profile.upsert': ['employee_name'],
  'history.append': ['change_type'],
  'payroll.upsert': ['period_year', 'period_month', 'account_id'],
  'insurance.upsert': ['period_year', 'period_month', 'account_id'],
  'incoming.upsert': [],
  'resignation.upsert': [],
  'conflict.add': ['conflict_type'],
  'source_row.store': ['tab_id', 'row_number', 'source_row_index'],
  'link.store': ['basis'],
  'review.enqueue': ['reason'],
};

/** A ref field may be replaced by the explicit id of a record that already exists. */
const ID_ALTERNATIVES: Record<string, string[]> = {
  person_ref: ['person_id'],
  employee_account_ref: ['employee_account_id'],
  legacy_employee_ref: ['legacy_employee_id'],
  employee_ref: ['employee_id'],
};

/** Fields that must name a ref the plan defined earlier. */
const REF_FIELDS: Record<string, string[]> = {
  'identifier.ensure': ['person_ref'],
  'account.ensure': ['person_ref'],
  'legacy_mapping.ensure': ['employee_account_ref', 'person_ref'],
  'profile.upsert': ['employee_account_ref', 'legacy_employee_ref'],
  'history.append': ['employee_ref'],
  'link.store': ['source_row_ref'],
  'review.enqueue': ['source_row_ref'],
};

/**
 * Checks a plan before it leaves the process. Returns an empty array when the
 * plan is safe to send; the database re-checks every rule on arrival.
 */
export function validateWritePlan(plan: WritePlan): PlanValidationIssue[] {
  const issues: PlanValidationIssue[] = [];
  const defined = new Set<string>();

  if (!plan || !Array.isArray(plan.operations)) {
    return [{ index: -1, op: '', message: 'plan.operations must be an array' }];
  }

  plan.operations.forEach((op, index) => {
    const type = op.op as OpType;
    if (!OP_TYPES.includes(type)) {
      issues.push({ index, op: String(op.op), message: 'unknown operation type' });
      return;
    }

    for (const field of REQUIRED_FIELDS[type]) {
      const value = op[field];
      if (value === undefined || value === null || value === '') {
        issues.push({ index, op: type, message: `missing required field ${field}` });
      }
    }

    for (const field of REF_FIELDS[type] ?? []) {
      const value = op[field];
      if (typeof value === 'string' && defined.has(value)) continue;
      const alternative = (ID_ALTERNATIVES[field] ?? []).some(
        (idField) => typeof op[idField] === 'string' && String(op[idField]).length > 0,
      );
      if (alternative) continue;
      issues.push({ index: index, op: type, message: `${field} must name a ref defined earlier` });
    }

    if (type in COLUMN_WHITELIST) {
      const allowed = COLUMN_WHITELIST[type as DestinationOp] as readonly string[];
      // Control keys: refs the database resolves into the id it just created, so a
      // row can name a person or an account built earlier in the same plan.
      const reserved = new Set(['op', 'ref', 'source_row_ref', 'person_ref', 'employee_account_ref']);
      for (const key of Object.keys(op)) {
        if (reserved.has(key)) continue;
        if (!allowed.includes(key)) {
          issues.push({ index, op: type, message: `column ${key} is outside the whitelist` });
        }
      }
    }

    if (typeof op.ref === 'string' && op.ref.length > 0) {
      if (defined.has(op.ref)) {
        issues.push({ index, op: type, message: `duplicate ref ${op.ref}` });
      }
      defined.add(op.ref);
    }
  });

  return issues;
}

/** Throws with every issue listed, so a bad plan never reaches the database. */
export function assertValidWritePlan(plan: WritePlan): void {
  const issues = validateWritePlan(plan);
  if (issues.length > 0) {
    const detail = issues
      .map((i) => `#${i.index} ${i.op}: ${i.message}`)
      .join('; ');
    throw new Error(`invalid write plan: ${detail}`);
  }
}
