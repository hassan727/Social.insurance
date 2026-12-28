/**
 * Builds a write plan for one window of one sheet.
 *
 * This replaces the old engine's habit of writing while it reads: the function
 * returns operations, and `commit_import_batch` is the only thing that writes.
 *
 * Rules it follows (owner rules, 2026-12-15 / 2026-12-27):
 *   * The national ID decides who a row is about. A code is a value, never an identity.
 *   * A row whose national ID is missing or invalid is stored as a source row and goes
 *     to review; it never creates a person and never writes a monthly record.
 *   * A row that matches nobody creates a person, an identifier, an account, a legacy
 *     mapping and a profile, in that order.
 *   * Nothing here writes to employees_master, sheet_data or employee_history.
 */

import type * as XLSX from 'xlsx';
import { supabaseService } from './supabaseServer';
import { findHeaderRowIndex } from '@/lib/headerRow';
import { nidDigits, codeKey } from '@/lib/identityMatching';
import { WritePlanBuilder, assertValidWritePlan, type WritePlan } from './importWritePlan';

/**
 * The identity tables are not in types/supabase.ts yet, so the two read-only
 * lookups below go through a narrow typed view instead of a regenerated schema
 * file. The shapes are asserted at the call sites.
 */
type QueryResult<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
type LooseFilter<T> = {
  eq: (column: string, value: unknown) => LooseFilter<T>;
  in: (column: string, values: unknown[]) => QueryResult<T>;
};
type LooseClient = {
  from: (table: string) => { select: (columns: string) => LooseFilter<unknown> };
};
const identityDb = supabaseService as unknown as LooseClient;

export type SheetKind = 'payroll' | 'insurance' | 'incoming' | 'resignation';

export interface BuildPlanInput {
  workbook: XLSX.WorkBook;
  sheetName: string;
  /** Inclusive window over data rows (0 = first row after the header). */
  window: { start: number; end: number };
  accountId: number;
  importLogId: string;
  kind: SheetKind;
  periodYear: number | null;
  periodMonth: number | null;
  sourceType: string | null;
  /** exact_sheets tab id for this sheet version. */
  tabId: number;
  /** Header names per destination column, as the sheet actually spells them. */
  headerMap: Record<string, string>;
}

export interface BuildPlanResult {
  plan: WritePlan;
  rowsRead: number;
  done: boolean;
  warnings: string[];
}

/** Header spellings we accept for each column the plan writes. */
const HEADER_ALIASES: Record<string, string[]> = {
  employee_code: ['كود', 'كود الموظف', 'الكود', 'code', 'employee code'],
  national_id: ['الرقم القومى', 'الرقم القومي', 'national id', 'national_id'],
  employee_name: ['اسم الموظف', 'الاسم', 'name', 'employee name'],
  job_title: ['الوظيفة', 'المسمى الوظيفي', 'job', 'job title'],
  region: ['المنطقة', 'region'],
  department: ['الادارة', 'الإدارة', 'department'],
  sap_code: ['sap', 'كود sap'],
  attendance_days: ['ايام الحضور', 'أيام الحضور', 'attendance'],
  insurance_number: ['الرقم التأمينى', 'الرقم التأميني', 'insurance number'],
  insurance_wage: ['الأجر التأمينى', 'الأجر التأميني', 'insurance wage'],
  net_salary: ['صافي المرتب', 'الصافي', 'net salary'],
};

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** column name -> column index in the sheet, using the aliases above. */
function mapColumns(header: unknown[]): Record<string, number> {
  const normalized = header.map(normalizeHeader);
  const out: Record<string, number> = {};
  for (const [column, aliases] of Object.entries(HEADER_ALIASES)) {
    const aliasList = aliases.map(normalizeHeader);
    const index = normalized.findIndex((h) => aliasList.includes(h));
    if (index >= 0) out[column] = index;
  }
  return out;
}

type ExistingPerson = { personId: string; personUid: string };

/**
 * People already known by the national IDs in this window. Read-only: the plan
 * never creates a person it could have matched.
 */
async function findPeopleByNationalId(nids: string[]): Promise<Map<string, ExistingPerson>> {
  const out = new Map<string, ExistingPerson>();
  if (nids.length === 0) return out;

  const chunkSize = 500;
  for (let i = 0; i < nids.length; i += chunkSize) {
    const slice = nids.slice(i, i + chunkSize);
    const { data, error } = await identityDb
      .from('person_identifiers')
      .select('value, person_id, persons!inner(person_uid)')
      .eq('kind', 'national_id')
      .eq('is_current', true)
      .in('value', slice);
    if (error) throw new Error(`تعذر قراءة الأرقام القومية: ${error.message}`);
    for (const row of (data ?? []) as unknown as Array<{
      value: string;
      person_id: string;
      persons: { person_uid: string } | { person_uid: string }[];
    }>) {
      const person = Array.isArray(row.persons) ? row.persons[0] : row.persons;
      out.set(row.value, { personId: row.person_id, personUid: person?.person_uid ?? '' });
    }
  }
  return out;
}

/** Employee accounts already known for this account, keyed by person id. */
async function findAccountsByPerson(accountId: number, personIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (personIds.length === 0) return out;
  const chunkSize = 500;
  for (let i = 0; i < personIds.length; i += chunkSize) {
    const slice = personIds.slice(i, i + chunkSize);
    const { data, error } = await identityDb
      .from('employee_accounts')
      .select('id, person_id')
      .eq('account_id', accountId)
      .in('person_id', slice);
    if (error) throw new Error(`تعذر قراءة حسابات الموظفين: ${error.message}`);
    for (const row of (data ?? []) as Array<{ id: string; person_id: string }>) {
      out.set(row.person_id, row.id);
    }
  }
  return out;
}

export async function buildImportPlan(input: BuildPlanInput): Promise<BuildPlanResult> {
  const sheet = input.workbook.Sheets[input.sheetName];
  if (!sheet) throw new Error(`الورقة "${input.sheetName}" غير موجودة في الملف`);

  const rows = (
    await import('xlsx')
  ).utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: '', blankrows: true });

  const headerRowIndex = findHeaderRowIndex(rows);
  const header = (rows[headerRowIndex] as unknown[]) ?? [];
  const columns = mapColumns(header);
  const dataRows = rows.slice(headerRowIndex + 1);

  const start = Math.max(0, Math.min(input.window.start, dataRows.length));
  const end = Math.max(start, Math.min(input.window.end, dataRows.length));
  const done = end >= dataRows.length;

  const windowRows = dataRows.slice(start, end);

  // Read-only lookups for the whole window, in one pass each.
  const nids = windowRows
    .map((r) => nidDigits(cell(r, columns.national_id)))
    .filter((v): v is string => typeof v === 'string' && v.length === 14);
  const people = await findPeopleByNationalId([...new Set(nids)]);
  const accounts = await findAccountsByPerson(input.accountId, [...new Set([...people.values()].map((p) => p.personId))]);

  const builder = new WritePlanBuilder();
  const warnings: string[] = [];
  // A duplicate national ID is a property of the whole sheet, not of the window one
  // batch happens to cover: the first row that carries an ID keeps it and every later
  // row with the same ID goes to review, even when the two rows fall in different
  // batches. Reading the whole column once is cheaper than carrying state between
  // requests and cannot drift from the file.
  const firstRowByNid = new Map<string, number>();
  dataRows.forEach((r, i) => {
    const v = nidDigits(cell(r, columns.national_id));
    if (typeof v === 'string' && v.length === 14 && !firstRowByNid.has(v)) firstRowByNid.set(v, i);
  });

  windowRows.forEach((row, index) => {
    const rowNumber = headerRowIndex + start + index + 2;
    const sourceRowRef = builder.sourceRow({
      tabId: input.tabId,
      rowNumber,
      sourceRowIndex: start + index,
      cells: row.map((c) => String(c ?? '')),
    });

    const rawNid = cell(row, columns.national_id);
    const nid = nidDigits(rawNid);
    const code = String(cell(row, columns.employee_code) ?? '').trim();
    const name = String(cell(row, columns.employee_name) ?? '').trim();

    if (nid === null || nid.length !== 14) {
      builder.reviewEnqueue({
        sourceRowRef,
        reason: rawNid === '' ? 'no_nid_has_data' : 'nid_invalid_format',
        detail: rawNid === '' ? null : `الرقم القومي كما في الملف: ${String(rawNid)}`,
      });
      return;
    }

    const firstRowIndex = firstRowByNid.get(nid);
    if (firstRowIndex !== undefined && firstRowIndex < start + index) {
      // The same person twice in one sheet: keep the row, flag it, write no second record.
      builder.reviewEnqueue({ sourceRowRef, reason: 'nid_conflicts_with_master', detail: 'الرقم القومي مكرر داخل نفس الورقة' });
      return;
    }

    const known = people.get(nid);
    let personRef: string | null = null;
    let accountRef: string | null = null;
    let legacyRef: string | null = null;
    let personId: string | null = null;
    let employeeAccountId: string | null = null;

    if (known) {
      personId = known.personId;
      builder.linkStore({ sourceRowRef, basis: 'nid_current', nidSeen: nid, personId });
      const existingAccount = accounts.get(known.personId) ?? null;
      employeeAccountId = existingAccount;
      if (!existingAccount) {
        // Known person, first row in this account: the account is created in the plan.
        accountRef = builder.accountEnsure({ personId: known.personId, accountId: input.accountId });
        warnings.push(`صف ${rowNumber}: الشخص موجود لكن حسابه في الشركة غير موجود`);
      }
    } else {
      personRef = builder.personCreate();
      builder.identifierEnsure({
        personRef,
        kind: 'national_id',
        value: nid,
        accountId: input.accountId,
        reason: 'initial',
      });
      accountRef = builder.accountEnsure({ personRef, accountId: input.accountId });
      legacyRef = builder.legacyMappingEnsure({ accountRef, personRef, reason: 'import' });
      builder.profileUpsert({
        accountRef,
        legacyRef,
        employeeName: name || '(بدون اسم)',
        employeeCode: code || null,
        currentJobTitle: String(cell(row, columns.job_title) ?? '') || null,
        currentRegion: String(cell(row, columns.region) ?? '') || null,
        currentDepartment: String(cell(row, columns.department) ?? '') || null,
        insuranceNumber: String(cell(row, columns.insurance_number) ?? '') || null,
        lastImportId: input.importLogId,
        legacyRow: { row_number: rowNumber, code, name },
      });
      builder.linkStore({
        sourceRowRef,
        basis: 'nid_current',
        nidSeen: nid,
        personRef,
        employeeAccountRef: accountRef,
      });
    }

    if (code && codeKey(code) !== '') {
      builder.identifierEnsure({
        ...(personRef ? { personRef } : { personId }),
        kind: 'employee_code',
        value: code,
        accountId: input.accountId,
        reason: 'initial',
      });
    }

    // Destination row. A person known by national ID is written even before the
    // account exists; the account is created by account.ensure in the same batch.
    const base: Record<string, string | number | null> = {
      import_id: input.importLogId,
      account_id: input.accountId,
      person_id: personId,
      employee_account_id: employeeAccountId,
      employee_code: code || null,
      national_id: nid,
      employee_name: name || null,
      source_row: rowNumber,
      source_type: input.sourceType,
    };

    // A person or an account created by this same plan has no id yet, so the row names
    // the ref and the database resolves it while it executes the plan. Both monthly
    // tables carry employee_account_id (see 20261228000004_reconcile_employee_accounts_schema).
    if (personRef) base.person_ref = personRef;
    if (accountRef) base.employee_account_ref = accountRef;
    // The exact source row this record came from, so a monthly record can be traced back
    // to its row (and the row to the record) without guessing from row numbers.
    base.source_row_ref = sourceRowRef;

    if (input.kind === 'payroll' || input.kind === 'insurance') {
      base.period_year = input.periodYear;
      base.period_month = input.periodMonth;
      const numeric = (column: string): number | null => {
        const raw = String(cell(row, columns[column]) ?? '').replace(/[,\s]/g, '');
        if (raw === '') return null;
        const n = Number(raw);
        return Number.isFinite(n) ? n : null;
      };
      if (input.kind === 'payroll') {
        base.net_salary = numeric('net_salary');
        base.job_title = String(cell(row, columns.job_title) ?? '') || null;
        base.region = String(cell(row, columns.region) ?? '') || null;
        base.department = String(cell(row, columns.department) ?? '') || null;
        base.sap_code = String(cell(row, columns.sap_code) ?? '') || null;
        base.attendance_days = String(cell(row, columns.attendance_days) ?? '') || null;
      } else {
        base.insurance_wage = numeric('insurance_wage');
        base.insurance_number = String(cell(row, columns.insurance_number) ?? '') || null;
        base.job_title = String(cell(row, columns.job_title) ?? '') || null;
      }
    }

    builder.destination(input.kind === 'payroll' ? 'payroll.upsert' : input.kind === 'insurance' ? 'insurance.upsert' : input.kind === 'incoming' ? 'incoming.upsert' : 'resignation.upsert', base);
  });

  const plan = builder.toPlan();
  assertValidWritePlan(plan);

  return { plan, rowsRead: windowRows.length, done, warnings };
}

function cell(row: unknown[], index: number | undefined): unknown {
  if (index === undefined) return '';
  return row[index] ?? '';
}
