/**
 * Smart Import Service
 * Purpose: Intelligently import multi-sheet Excel files with automatic matching and update logic
 */

import { dateOnly } from '@/lib/dateOnly';
import { supabaseService } from './supabaseServer';
import { accountIdOfText } from './accountIdResolver';
import type { WriteTally } from './dryRunClient';
import { fetchAllRows, fetchAllRowsByKey } from './pagedSelect';
import * as XLSX from 'xlsx';
import { checkNationalId } from '@/lib/nationalId';
import { findHeaderRowIndex } from '@/lib/headerRow';
import { buildCodeNationalIdIndex, resolveNationalIdFromCode, normCode, type CodeNationalIdIndex } from '@/lib/codeNationalIdIndex';
import { resolveNationalIdForRow, type NationalIdResolution } from '@/lib/nationalIdResolution';
import { invalidateReportsCache } from './reportsEngine';
import { decideIdentity, buildIdentityIndexes, codeKey as identityCodeKey, nidKey } from './identityMatching';
import { flushEmployeeUpdates } from './employeeUpdateBatch';
import { writeRowsInBatches } from './importWriteGateway';
import { isTotalsRow } from './totalsRow';
import type { Json, Database } from '@/types/supabase';
import type { SourceType } from './excelParser';

// Type aliases for clarity
type IncomingInsertRow = Database['public']['Tables']['incoming_insurance_records']['Insert'];
type ResignationInsertRow = Database['public']['Tables']['resignation_records']['Insert'];
type PayrollInsertRow = Database['public']['Tables']['monthly_payroll_records']['Insert'];
type InsuranceInsertRow = Database['public']['Tables']['monthly_insurance_records']['Insert'];
type EmployeeMasterInsert = Database['public']['Tables']['employees_master']['Insert'];
type EmployeeHistoryInsert = Database['public']['Tables']['employee_history']['Insert'];
type SheetDataInsert = Database['public']['Tables']['sheet_data']['Insert'];

// Lightweight type for in-memory employee lookup (from partial .select())
interface EmployeeLookup {
  id: string;
  company_account: string;
  account_id?: number | null;
  employee_code: string | null;
  national_id: string | null;
  employee_name: string;
  consolidated_data: Json;
  person_uid?: string | null;
  operating_no?: string | null;
  account_employee_uid?: string | null;
  [key: string]: unknown; // allow extra fields from new inserts
}

/** Safely cast any JS value to Supabase Json (all rowData is serializable) */
function toJson(value: unknown): Json {
  return value as Json;
}

// ═══════════════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════════════

export interface SheetDefinition {
  id: string;
  sheet_name: string;
  display_name: string;
  column_definitions: ColumnDefinition[];
  matching_keys: string[];
  primary_key_field: string | null;
  update_strategy: 'merge' | 'replace' | 'append';
}

export interface ColumnDefinition {
  key: string;
  label: string;
  type: string;
  aliases: string[];
}

export interface ImportedRow {
  row_data: Record<string, unknown>;
  row_number: number;
  row_code: string | null;
  row_national_id: string | null;
  row_name: string | null;
}

export interface MatchResult {
  matched: boolean;
  employee_id: string | null;
  // 'code_needs_account' = a code arrived with no account to hold it: no match,
  // the row goes to review (codes repeat across accounts).
  match_type: 'code' | 'code_needs_account' | 'code_needs_all_three' | 'national_id' | 'insurance_number' | 'name' | 'name_needs_all_three' | 'new' | 'code_name_nid' | 'needs_all_three';
  confidence: number;
}

export interface ImportResult {
  success: boolean;
  // Exact-copy report for this tab: rows stored, linked, in review by reason, columns, dash cells kept.
  exact_report?: Record<string, unknown>;
  total_rows: number;
  new_employees: number;
  updated_employees: number;
  skipped_rows: number;
  /** Rows this tab actually loaded (total_rows minus skipped_rows). */
  imported_rows?: number;
  /** Monthly rows this tab actually wrote (payroll + insurance), committed only. */
  monthly_rows_written?: number;
  /** Monthly rows the database refused (payroll + insurance): never counted as written. */
  monthly_rows_refused?: number;
  /** Monthly rows whose write got no answer: may or may not be in the table. */
  monthly_rows_unconfirmed?: number;
  /** The tab loaded rows AND queued some for review: imported, not failed. */
  partial?: boolean;
  /** Padding rows (only blanks or placeholder dashes): ignored, in no count. */
  blank_rows?: number;
  /** Present on a windowed call: which slice of the sheet this request handled. */
  window?: { start: number; end: number; done: boolean };
  errors: string[];
  warnings?: string[];
  import_id: string;
  // Rows whose global identity match belongs to a DIFFERENT resolved account.
  // They are never silently re-attributed by an import: the master row stays
  // untouched and the row is listed here for review. Moving a master between
  // accounts is only ever an explicit, approved correction action.
  // What this tab WOULD write, per table, when the run is a dry run. Absent on a real import.
  write_tally?: WriteTally;
  // On a dry run, a few of the rows the tab would send to incoming_insurance_records,
  // so the form type and insurance status the engine derives can be checked as data.
  incoming_sample?: Array<{ form_type: string | null; insurance_status: string | null; national_id: string | null; employee_name: string | null }>;
  // Conflict rows this tab wrote (or would write, on a dry run) into matching_conflicts.
  conflicts_written?: number;
  cross_account_conflicts?: Array<{
    row_number: number;
    national_id: string | null;
    employee_name: string | null;
    existing_account: string;
    import_account: string;
    // Master row id of the matched employee — lets the review surface offer a
    // one-click explicit transfer confirmation without re-resolving identity.
    employee_id?: string | null;
  }>;
}

// ═══════════════════════════════════════════════════════════════════════════
// HELPER FUNCTIONS & DATA CLEANERS
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Clean and normalize National ID, handling scientific notation (e.g. 2.9603E+13)
 */
export function cleanNationalId(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  let str = '';
  if (typeof val === 'number') {
    str = BigInt(Math.round(val)).toString();
  } else {
    str = String(val).trim();
    // Conservative normalization only: Arabic-Indic digits map 1:1 to ASCII.
    // No padding, no digit invention.
    str = str.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    if (/^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/.test(str)) {
      try {
        const num = Number(str);
        if (!isNaN(num)) {
          str = BigInt(Math.round(num)).toString();
        }
      } catch { /* noop */ }
    }
  }
  // Trailing ".0" float artifact from Excel numeric cells (e.g. "301...055.0").
  if (/^\d+\.0+$/.test(str)) str = str.slice(0, str.indexOf('.'));
  // Conservative: permit only digits with spaces/hyphens as documented Excel
  // grouping separators. Anything else (letters, punctuation) is INVALID —
  // the row goes to review; we never blind-strip characters into a fake ID.
  if (!/^\d[\d\s-]*$/.test(str)) return null;
  const digits = str.replace(/[\s-]/g, '');
  // Never invent digits: wrong length stays wrong; callers require exactly 14.
  return digits.length >= 7 ? digits : null;
}

/**
 * Clean employee code, preventing scientific notation and stripping unwanted symbols
 */
export function cleanCode(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  let str = '';
  if (typeof val === 'number') {
    str = Math.round(val).toString();
  } else {
    str = String(val).trim();
    if (/^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/.test(str)) {
      try {
        const num = Number(str);
        if (!isNaN(num)) {
          str = Math.round(num).toString();
        }
      } catch { /* noop */ }
    }
  }
  const cleaned = str.replace(/[^\w-]/g, '').trim();
  return cleaned || null;
}

/**
 * Clean Egyptian phone number, handling scientific notation and leading zero
 */
export function cleanPhoneNumber(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  let str = '';
  if (typeof val === 'number') {
    str = BigInt(Math.round(val)).toString();
  } else {
    str = String(val).trim();
    if (/^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/.test(str)) {
      try {
        const num = Number(str);
        if (!isNaN(num)) {
          str = BigInt(Math.round(num)).toString();
        }
      } catch { /* noop */ }
    }
  }
  const digits = str.replace(/\D/g, '').trim();
  if (!digits) return null;
  if (digits.length === 10 && /^(10|11|12|15)/.test(digits)) {
    return '0' + digits;
  }
  return digits;
}

/** Performance code as a comparable key: text, trimmed, leading zeros dropped. */
function codeKey(value: unknown): string {
  const t = String(value ?? '').trim();
  if (!t) return '';
  const stripped = t.replace(/^0+/, '');
  return (stripped || '0').toLowerCase();
}

/**
 * Normalize text for comparison (remove diacritics, extra spaces, etc.)
 */
function normalizeText(text: string): string {
  return text
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Auto-map Excel columns to expected fields with exact column indices
 */
function autoMapColumns(
  rawHeaders: string[],
  columnDefinitions: ColumnDefinition[],
  sheetName?: string
): Record<string, number> {
  const mapping: Record<string, number> = {};
  const serialAliases = ['#', 'م', 'مسلسل', 'seq', 'بلب', 'م.', 'serial'];

  // Special heuristic for Medical:
  // In Medical, column 0 has no header but contains employee_code (e.g. 31003), and column 1 is الاسم
  if (sheetName && (normalizeText(sheetName).includes('medical') || normalizeText(sheetName).includes('كشف'))) {
    if (!rawHeaders[0] || serialAliases.map(normalizeText).includes(normalizeText(rawHeaders[0]))) {
      const col1Norm = normalizeText(rawHeaders[1] || '');
      if (col1Norm.includes('اسم') || col1Norm.includes('قوم')) {
        mapping['employee_code'] = 0;
      }
    }
  }

  for (let idx = 0; idx < rawHeaders.length; idx++) {
    const rawH = rawHeaders[idx];
    if (!rawH) continue;
    const normH = normalizeText(rawH);

    for (const colDef of columnDefinitions) {
      if (mapping[colDef.key] !== undefined) continue;

      // Never map serial columns to employee_code
      if (colDef.key === 'employee_code' && serialAliases.map(normalizeText).includes(normH)) {
        continue;
      }

      const normalizedAliases = colDef.aliases.map((a) => normalizeText(a));
      if (normalizedAliases.includes(normH) || normalizeText(colDef.label) === normH) {
        mapping[colDef.key] = idx;
        break;
      }
    }
  }

  return mapping;
}

/**
 * Format cell value based on type and column key
 */
function formatCellValue(value: unknown, type: string, key?: string): unknown {
  if (value === null || value === undefined || value === '') return null;

  if (key === 'national_id' || key?.includes('قومي') || key?.includes('قومى')) {
    return cleanNationalId(value);
  }
  if (key === 'employee_code' || key?.includes('كود')) {
    return cleanCode(value);
  }
  if (key === 'phone_number' || key?.includes('هاتف') || key?.includes('تليفون')) {
    return cleanPhoneNumber(value);
  }

  switch (type) {
    case 'text': {
      if (typeof value === 'number') {
        if (Number.isInteger(value) && Math.abs(value) > 1e9) {
          return BigInt(Math.round(value)).toString();
        }
      }
      const str = String(value).trim();
      if (/^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/.test(str)) {
        try {
          const num = Number(str);
          if (!isNaN(num)) {
            return BigInt(Math.round(num)).toString();
          }
        } catch { /* noop */ }
      }
      return str;
    }
    case 'number':
      return typeof value === 'number' ? value : parseFloat(String(value));
    case 'currency': {
      const numStr = String(value).replace(/[£$,\s\u062C.\u0645]/g, '');
      return parseFloat(numStr) || null;
    }
    case 'date':
      // The cell's own text, stored as it is (Hassan, 2026-12-15). A Date object is
      // the one case where the text is already lost, so its Cairo day is kept.
      return value instanceof Date ? (dateOnly(value) ?? String(value)) : String(value).trim();
    default:
      return value;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// MATCHING ENGINE
// ═══════════════════════════════════════════════════════════════════════════

/**
 * FROZEN — NO LIVE CALLERS (call-graph proven 2026-11-25: not imported by any
 * route, page, component, or lib module; the live batch path matches inline).
 * This matcher is GLOBAL by identity and predates the cross-account guard;
 * if it is ever wired to a route it must first enforce the same fail-closed
 * cross-account rule as importSheet. Do not reuse as-is.
 *
 * Find matching employee in employees_master table
 */
export async function findMatchingEmployee(
  companyAccount: string,
  rowData: ImportedRow
): Promise<MatchResult> {
  const { row_code, row_national_id, row_name } = rowData;
  const innerData = (rowData.row_data || {}) as Record<string, unknown>;
  // Priority 1 — one identity, three keys together (owner rule, 2026-12-13):
  // the performance code AND the exact name AND the national id must all agree.
  // Two of the three is a hint for review, never a match: the national id alone
  // put Modern people under Gas, and a shifted invoice column renamed a man.
  if (row_national_id && row_national_id.length === 14) {
    const { data: byNationalId } = await supabaseService
      .from('employees_master')
      .select('id, company_account, employee_code, employee_name')
      .eq('national_id', row_national_id)
      .maybeSingle();

    if (byNationalId) {
      const sameCode = row_code ? String(byNationalId.employee_code ?? '').trim() === String(row_code).trim() : false;
      const sameName = row_name ? normalizeText(byNationalId.employee_name) === normalizeText(row_name) : false;
      if (sameCode && sameName) {
        return { matched: true, employee_id: byNationalId.id, match_type: 'code_name_nid', confidence: 100 };
      }
      // The national id is on file but the code or the name is not the same man.
      return { matched: false, employee_id: null, match_type: 'needs_all_three', confidence: 0 };
    }
  }

  // Priority 3: employee_code alone is a REVIEW HINT, never a match.
  // Codes repeat across accounts (1,685 of them, measured 2026-12-08), so a code
  // with no account is not an identity: the row goes to review instead.
  if (row_code) {
    // The account is matched by its id, so «E.G» and «EGYPT GAS» are one company.
    const accountId = await accountIdOfText(companyAccount);
    if (accountId === null) {
      return {
        matched: false,
        employee_id: null,
        match_type: 'code_needs_account',
        confidence: 0,
      };
    }
    const { data: byCodeList } = await supabaseService
      .from('employees_master')
      .select('id, company_account, employee_code, employee_name')
      .eq('employee_code', row_code)
      .eq('account_id', accountId)
      .limit(5);

    if (byCodeList && byCodeList.length >= 1) {
      // Code found but the name or the national id did not confirm him.
      return {
        matched: false,
        employee_id: null,
        match_type: 'code_needs_all_three',
        confidence: 0,
      };
    }
  }

  // Priority 4: name alone is a REVIEW HINT, never a match.
  if (row_name) {
    const normalizedInputName = normalizeText(row_name);
    const { data: byName } = await supabaseService
      .from('employees_master')
      .select('id, employee_name')
      .ilike('employee_name', `%${normalizedInputName.slice(0, 6)}%`)
      .limit(20);

    if (byName) {
      for (const emp of byName) {
        const normalizedDbName = normalizeText(emp.employee_name);
        if (normalizedDbName === normalizedInputName) {
          return {
            matched: false,
            employee_id: null,
            match_type: 'name_needs_all_three',
            confidence: 0,
          };
        }
      }
    }
  }

  // No match found - this is a new employee
  return {
    matched: false,
    employee_id: null,
    match_type: 'new',
    confidence: 0,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// UPDATE / INSERT LOGIC
// ═══════════════════════════════════════════════════════════════════════════

/**
 * FROZEN — NO LIVE CALLERS (call-graph proven 2026-11-25). Contains an
 * UNGUARDED cross-account transfer (rewrites company_account on any global
 * match) predating the fail-closed guard in importSheet. Do not wire to any
 * route without adding the same cross-account guard. Kept for reference only.
 *
 * Create or update employee in employees_master
 */
export async function upsertEmployee(
  companyAccount: string,
  rowData: ImportedRow,
  matchResult: MatchResult,
  importId: string
): Promise<{ success: boolean; employee_id: string; action: 'created' | 'updated' }> {
  const { row_data, row_code, row_national_id, row_name } = rowData;

  if (matchResult.matched && matchResult.employee_id) {
    // UPDATE existing employee
    const { data: existingEmp } = await supabaseService
      .from('employees_master')
      .select('*')
      .eq('id', matchResult.employee_id)
      .single();

    if (!existingEmp) {
      throw new Error(`Employee ${matchResult.employee_id} not found`);
    }

    // Merge consolidated_data. USER-APPROVED POLICY (11:04): a blank cell in
    // an import file means "this file has no data for this field" — it must
    // NEVER erase an existing value. null/undefined/'' entries are dropped
    // from the merge; meaningful zero / false / '0' values are preserved.
    // Clearing a value requires a deliberate user action, not an empty cell.
    const oldConsolidatedData = (existingEmp.consolidated_data as Record<string, unknown>) || {};
    const isBlankCell = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
    const nonBlankRowData = Object.fromEntries(
      Object.entries(row_data as Record<string, unknown>).filter(([, v]) => !isBlankCell(v))
    );
    const newConsolidatedData = {
      ...oldConsolidatedData,
      ...nonBlankRowData,
    };

    // Track changed fields
    const changedFields: string[] = [];
    const oldValues: Record<string, unknown> = {};
    const newValues: Record<string, unknown> = {};

    // Check for account transfer
    if (existingEmp.company_account !== companyAccount) {
      changedFields.push('company_account');
      oldValues.company_account = existingEmp.company_account;
      newValues.company_account = companyAccount;
    }

    // Check for code change
    if (row_code && existingEmp.employee_code !== row_code) {
      changedFields.push('employee_code');
      oldValues.employee_code = existingEmp.employee_code;
      newValues.employee_code = row_code;
    }

    // Update employee
    const { error: updateError } = await supabaseService
      .from('employees_master')
      .update({
        company_account: companyAccount,
        employee_code: row_code || existingEmp.employee_code,
        national_id: row_national_id || existingEmp.national_id,
        employee_name: row_name || existingEmp.employee_name,
        consolidated_data: toJson(newConsolidatedData),
        last_updated_at: new Date().toISOString(),
        last_import_id: importId,
      })
      .eq('id', matchResult.employee_id);

    if (updateError) throw updateError;

    // Log changes to employee_history
    if (changedFields.length > 0) {
      await supabaseService.from('employee_history').insert({
        employee_id: matchResult.employee_id,
        change_type: changedFields.includes('company_account') ? 'account_transfer' : 'data_update',
        from_company_account: oldValues.company_account as string | undefined,
        to_company_account: newValues.company_account as string | undefined,
        from_employee_code: oldValues.employee_code as string | undefined,
        to_employee_code: newValues.employee_code as string | undefined,
        changed_fields: changedFields,
        old_values: toJson(oldValues),
        new_values: toJson(newValues),
        import_id: importId,
      });
    }

    return {
      success: true,
      employee_id: matchResult.employee_id,
      action: 'updated',
    };
  } else {
    // INSERT new employee
    const { data: newEmp, error: insertError } = await supabaseService
      .from('employees_master')
      .insert({
        company_account: companyAccount,
        employee_code: row_code,
        national_id: row_national_id,
        employee_name: row_name || 'بدون اسم',
        current_status: (row_data.status as string) || (row_data.الحاله as string) || null,
        current_job_title: (row_data.job_title as string) || (row_data.الوظيفه as string) || null,
        current_region: (row_data.region as string) || (row_data.المنطقه as string) || null,
        current_department: (row_data.department as string) || (row_data.الاداره as string) || null,
        consolidated_data: toJson(row_data),
        last_import_id: importId,
      })
      .select('id')
      .single();

    if (insertError) throw insertError;

    // Log to history
    await supabaseService.from('employee_history').insert({
      employee_id: newEmp.id,
      change_type: 'initial_import',
      to_company_account: companyAccount,
      to_employee_code: row_code,
      new_values: toJson(row_data),
      import_id: importId,
    });

    return {
      success: true,
      employee_id: newEmp.id,
      action: 'created',
    };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// MAIN IMPORT FUNCTION
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Import a single sheet from Excel file
 */
function snapshotTally(tally: WriteTally): WriteTally {
  const copy: WriteTally = {};
  for (const [table, counts] of Object.entries(tally)) copy[table] = { ...counts };
  return copy;
}

function diffTally(before: WriteTally, after: WriteTally): WriteTally {
  const delta: WriteTally = {};
  for (const [table, counts] of Object.entries(after)) {
    const b = before[table] ?? { insert: 0, update: 0, upsert: 0, delete: 0, rpc: 0 };
    const d = {
      insert: counts.insert - b.insert,
      update: counts.update - b.update,
      upsert: counts.upsert - b.upsert,
      delete: counts.delete - b.delete,
      rpc: counts.rpc - b.rpc,
    };
    if (d.insert || d.update || d.upsert || d.delete || d.rpc) delta[table] = d;
  }
  return delta;
}

/**
 * How one import run talks to the database.
 *
 * `db` lets the caller hand in the dry-run client, which counts every write and
 * writes nothing; `tally` collects those counts per table for the tab being read.
 */
export interface ImportRunOptions {
  db?: typeof supabaseService;
  tally?: WriteTally;
  dryRun?: boolean;
  /** Called when a tab starts and when it finishes, so callers can stream progress. */
  onTab?: (e: { phase: 'start' | 'done'; tab: string; index: number; total: number; rows_read?: number }) => void;
  /**
   * The source type the operator declared on the import screen. When set, it IS
   * the kind of this file: the tab name is never consulted. Absent means the
   * legacy /smart-import screen, which still reads the kind from the tab name.
   */
  sourceType?: SourceType | null;
  /** The declared period of a monthly source. Never defaulted from today's date. */
  periodYear?: number | null;
  periodMonth?: number | null;
  /**
   * Process only this window of the sheet's data rows (0-based, end exclusive).
   * A windowed call keeps the snapshot prune, the sheet statistics and the tab's
   * final status for the window that reaches the end of the sheet, so a request
   * that is cut off can never leave a half-pruned snapshot behind.
   */
  rowWindow?: { start: number; end: number };
}

/**
 * A tab's outcome is structural, not per-row (Hassan, 2026-12-15): a sheet that
 * loaded its rows is a success even when some rows were refused and queued for
 * review. Only a sheet that loaded nothing while having rows, or that broke
 * before it could read/write, is a failure. Skipped rows are reported as their
 * own count and stay in the review queue, never as "the sheet failed".
 */
export function tabOutcome(
  dataRows: number,
  skippedRows: number
): { success: boolean; partial: boolean; imported_rows: number } {
  const imported = Math.max(0, dataRows - skippedRows);
  return { success: imported > 0 || dataRows === 0, partial: imported > 0 && skippedRows > 0, imported_rows: imported };
}

/**
 * Group monthly rows by (account_id, period_year, period_month).
 * import_month_atomic takes one triple; the batch may hold rows from several
 * months and several accounts in the same array (a sheet can carry more than one
 * month, and the row's own company cell can resolve to another account).
 */
type MonthGroup<T> = {
  accountId: number | null;
  year: number;
  month: number;
  rows: T[];
};

function groupByMonth<T extends {
  account_id?: number | null;
  period_year: number;
  period_month: number;
}>(rows: T[]): Map<string, MonthGroup<T>> {
  const groups = new Map<string, MonthGroup<T>>();
  for (const r of rows) {
    const acc = (r.account_id ?? null) as number | null;
    const key = `${acc ?? 'null'}|${r.period_year}|${r.period_month}`;
    const g = groups.get(key) ?? { accountId: acc, year: r.period_year, month: r.period_month, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }
  return groups;
}

export async function importSheet(
  companyAccount: string,
  sheetName: string,
  workbook: XLSX.WorkBook,
  importLogId: string,
  accountId: number | null = null,
  // NID -> account id, approved by the user for rows whose company cell is blank/unknown.
  // Used ONLY for those rows; a row with a valid company cell ignores it.
  accountOverrides?: Map<string, number>,
  options: ImportRunOptions = {}
): Promise<ImportResult> {
  const db = options.db ?? supabaseService;
  const errors: string[] = [];
  const warnings: string[] = [];
  // Rows the engine refuses to load go to the conflict queue as well as the
  // run report, so the review screen sees them (the queue is matching_conflicts).
  let conflictsWritten = 0;
  const recordConflict = async (conflictType: string, data: Record<string, unknown>) => {
    // The conflict carries the account and the import it came from, so the
    // review queue can attribute it instead of dropping it from every
    // per-account filter (2026-12-15: a skipped row was invisible there).
    const { error } = await db.from('matching_conflicts').insert({
      conflict_type: conflictType,
      conflict_data: { source_type: 'import', sheet: sheetName, import_id: importLogId, company_account: companyAccount, ...data },
      resolved: false,
    });
    if (error) {
      // A row the engine refused must never disappear silently: a rejected
      // queue write (for example a conflict_type outside the declared list)
      // is reported in the run instead of being counted as queued.
      errors.push(`صف لم يُستورد وتعذّر تسجيله في قائمة المراجعة (${error.message}) — يحتاج مراجعة يدوية.`);
      return false;
    }
    conflictsWritten++;
    return true;
  };
  // A phone cell that only holds a zero (an empty Excel cell read as 0) is NOT a
  // phone number: it is stored empty, never as «0» (Hassan, 2026-12-19).
  const cleanPhone = (v: unknown): string | null => {
    const t = String(v ?? '').trim();
    if (!t) return null;
    const digits = t.replace(/[^0-9]/g, '');
    if (!digits || /^0+$/.test(digits)) return null;
    return t;
  };
  // EVERY REJECTED ROW LEAVES A STATE BEHIND (Hassan, 2026-12-19): a refused row
  // is never just a number in «صفوف للمراجعة». It is queued in matching_conflicts
  // with its own row number and reason, so «حالات للمراجعة» equals the rejected
  // rows one for one and no row disappears between the sheet and the queue.
  // A rejected row must not leave half its writes behind: the monthly bridge rows
  // already queued for the current row are dropped together with the rejection, so
  // «صفوف للمراجعة» and the payroll rows written are the same story.
  let rowWriteMark = { payroll: 0, insurance: 0 };
  let dropQueuedWrites: (() => void) | null = null;
  const rejectRow = async (rowNumber: number, message: string, extra: Record<string, unknown> = {}) => {
    if (dropQueuedWrites) dropQueuedWrites();
    errors.push(message);
    processingFailures++;
    skippedRows++;
    await recordConflict('import_unmatched_person', {
      row_number: rowNumber,
      reason: message,
      ...extra,
      action_required: 'الصف لم يُستورد — راجع السبب في الملف أو في السجل الأساسي ثم أعد رفع الصف',
    });
  };
  // A failing national id is a search signal, not a wall (Hassan, 2026-12-15):
  // look the same performance code up in every source that carries a national id
  // for this account and use the id that passes and repeats most. One lookup per
  // code per run, never one per row.
  const nidByCodeCache = new Map<string, NationalIdResolution>();
  // The national id a code stands for, read from this account's own records
  // (Hassan, 2026-12-23). Built once, on the first row that has no id of its own.
  let codeNidIndex: CodeNationalIdIndex | null = null;
  let codeNidIndexBuilding: Promise<CodeNationalIdIndex> | null = null;
  const codeNidIndexFor = async (): Promise<CodeNationalIdIndex> => {
    if (codeNidIndex) return codeNidIndex;
    if (!codeNidIndexBuilding) codeNidIndexBuilding = buildCodeNationalIdIndex(db, accountId);
    codeNidIndex = await codeNidIndexBuilding;
    return codeNidIndex;
  };
  // national id -> the account its master row belongs to, so a code search never
  // borrows an id from another company (account is the boundary, 2026-12-19).
  const nidAccountId = new Map<string, number | null>();
  const resolveNationalIdByCode = async (code: string, readValue: string | null): Promise<NationalIdResolution> => {
    const key = code.trim();
    const cached = nidByCodeCache.get(key);
    if (cached) return cached;
    const candidates: Array<{ nationalId: string | null; source: string }> = [];
    const { data: sheetRows } = await db
      .from('sheet_data')
      .select('row_national_id, dynamic_sheets(sheet_name)')
      .eq('row_code', key)
      .limit(500);
    for (const r of (sheetRows ?? []) as Array<{ row_national_id: string | null; dynamic_sheets?: { sheet_name?: string } | { sheet_name?: string }[] }>) {
      const rel = Array.isArray(r.dynamic_sheets) ? r.dynamic_sheets[0] : r.dynamic_sheets;
      candidates.push({ nationalId: r.row_national_id, source: rel?.sheet_name || 'ورقة' });
    }
    const { data: payRows } = await db
      .from('monthly_payroll_records')
      .select('national_id')
      .eq('employee_code', key)
      .limit(500);
    for (const r of (payRows ?? []) as Array<{ national_id: string | null }>) {
      candidates.push({ nationalId: r.national_id, source: 'بيان المرتبات' });
    }
    const { data: incRows } = await db
      .from('incoming_insurance_records')
      .select('national_id')
      .eq('employee_code', key)
      .limit(500);
    for (const r of (incRows ?? []) as Array<{ national_id: string | null }>) {
      candidates.push({ nationalId: r.national_id, source: 'وارد التأمينات' });
    }
    const inScope = accountId === null ? candidates : candidates.filter((c) => {
      const nid = c.nationalId ? String(c.nationalId).trim() : '';
      if (!nid) return false;
      const acc = nidAccountId.get(nid);
      return acc === undefined || acc === null || acc === accountId;
    });
    const resolution = resolveNationalIdForRow(readValue, inScope);
    nidByCodeCache.set(key, resolution);
    return resolution;
  };

  const crossAccountConflicts: NonNullable<ImportResult['cross_account_conflicts']> = [];
  const seenInFile = new Map<string, Record<string, unknown>>(); // employee id -> first row_data in this file
  let newEmployees = 0;
  let updatedEmployees = 0;
  let skippedRows = 0;
  let blankRows = 0;
  let ignoredRows = 0;         // rows that are not people at all: a pasted list of codes, a totals line
  let nonEmptyRows = 0;        // rows with any identity content (trailing blank rows are benign)
  let processingFailures = 0;  // parse/write failures: block snapshot prune (fail closed)
  let threeKeyHolds = 0;       // rows held for review: national id on file, code or name not the same man
  // What the month tables actually took (Hassan, 2026-12-24): the import log used to
  // count employees only, so a refused monthly chunk read as a successful import.
  let monthlyRowsWritten = 0;
  let monthlyRowsRefused = 0;
  // A refusal and an unanswered write are not the same thing: the database refusing a
  // row means it is not there, while a timeout or a dropped connection means we do not
  // know. An unknown row is never reported as refused, because re-uploading it as if it
  // had failed is how a row lands twice (Hassan, 2026-12-24).
  let unconfirmedRows = 0;
  /** Monthly rows only (payroll + insurance) whose write got no answer. */
  let monthlyUnconfirmedRows = 0;
  // One way to name a row in a message: its Excel line when it has one, else its person.
  const rowLabel = (row: { source_row?: number | null; employee_name?: string | null; national_id?: string | null }) =>
    row.source_row ? `صف ${row.source_row}` : (row.employee_name || row.national_id || 'صف بدون رقم');
  const noteUnconfirmed = (row: { source_row?: number | null; employee_name?: string | null; national_id?: string | null }, message: string, what: string) => {
    unconfirmedRows++;
    warnings.push(`${rowLabel(row)}: نتيجة غير مؤكدة على ${what} (${message}) — الصف مش محسوب مرفوض؛ راجع إن كان اتكتب قبل إعادة الرفع`);
  };
  // The database's own words when a national ID already belongs to another person:
  // 20261128000001 raises identity_conflict with ERRCODE 23505. The row is not written
  // either way; this only makes the message say what actually happened.
  const identityTakenMessage = (message: string) =>
    /identity_conflict|23505|duplicate key/i.test(message)
      ? 'الرقم القومي مأخوذ لشخص تاني — يحتاج مراجعة'
      : message;

  try {
    // The run is visibly in progress from its first moment: a log that stops here
    // stays 'running', not 'completed' (تقييم a2085df، البند ٤).
    // In a dry run nothing is written: the log stays 'pending' — a preview is not
    // an import, and 'running' would read as if a real write had started.
    if (!options.dryRun) {
      await db.from('import_logs').update({ status: 'running' }).eq('id', importLogId);
    }

    // 1. Get sheet definition from database (flexible matching for spaces and dots).
    // Source identity is (account, worksheet name): prefer a sheet registered
    // for THIS account; legacy global (account_id NULL) sheets are a fallback
    // and are claimed or split only with grounding, never by guessing.
    // Matching is deterministic: an exact name match always wins its tier, and
    // a tier with no exact match and more than one candidate is AMBIGUOUS —
    // the import fails closed for review instead of picking by arrival order.
    const { data: allActiveSheets } = await db
      .from('dynamic_sheets')
      .select('*')
      .eq('is_active', true);

    const flexNorm = (v: string) => normalizeText(v);
    const flexTight = (v: string) => normalizeText(v).replace(/[\s.]/g, '');
    const matches = (allActiveSheets || []).filter((s) =>
      s.sheet_name === sheetName || flexNorm(s.sheet_name) === flexNorm(sheetName) || flexTight(s.sheet_name) === flexTight(sheetName));
    const scopedMatches = matches.filter((s) => s.account_id !== null && s.account_id !== undefined && s.account_id === accountId);
    const legacyMatches = matches.filter((s) => s.account_id === null || s.account_id === undefined);
    // A sheet scoped to a DIFFERENT account is never this import's source.
    const exactTier = <T extends { sheet_name: string }>(cands: T[]) => cands.filter((s) => s.sheet_name === sheetName);

    let sheetDef: (NonNullable<typeof allActiveSheets>)[number] | null = null;
    if (scopedMatches.length > 0) {
      const exact = exactTier(scopedMatches);
      if (exact.length === 1) {
        sheetDef = exact[0];
      } else if (exact.length === 0 && scopedMatches.length === 1) {
        sheetDef = scopedMatches[0];
      } else {
        return {
          success: false,
          total_rows: 0,
          new_employees: 0,
          updated_employees: 0,
          skipped_rows: 0,
          errors: [`ورقة "${sheetName}" لها أكثر من تعريف محتمل لهذا الشركة (${scopedMatches.map((a) => `"${a.sheet_name}"`).join('، ')}) — لم تُستورد حتى تُراجع التعريفات. لم يُختر أي تعريف تلقائيًا.`],
          import_id: importLogId,
        };
      }
    } else if (legacyMatches.length > 0) {
      const exact = exactTier(legacyMatches);
      const legacyShared = exact.length === 1 ? legacyMatches.find((m) => m.id === exact[0].id)! : (exact.length === 0 && legacyMatches.length === 1 ? legacyMatches[0] : null);
      if (!legacyShared) {
        // Ambiguous legacy definitions (e.g. "RES" vs "RES."): never claim by
        // arrival order — fail closed for manual review.
        return {
          success: false,
          total_rows: 0,
          new_employees: 0,
          updated_employees: 0,
          skipped_rows: 0,
          errors: [`ورقة "${sheetName}" تطابق أكثر من تعريف قديم مشترك (${legacyMatches.map((a) => `"${a.sheet_name}"`).join('، ')}) — لم تُستورد ولم يُطالب بأي تعريف حتى تُراجع يدويًا.`],
          import_id: importLogId,
        };
      }
      // Grounding check: who actually uses this legacy sheet?
      const usageRows = await fetchAllRows<unknown>((from, to) =>
        db
          .from('sheet_data')
          .select('id, employees_master!inner(account_id)')
          .eq('sheet_id', legacyShared.id)
          .order('id')
          .range(from, to) as unknown as PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>
      ).catch(() => null);
      if (usageRows === null) {
        return {
          success: false, total_rows: 0, new_employees: 0, updated_employees: 0, skipped_rows: 0,
          errors: [`تعذّرت قراءة استخدام ورقة "${sheetName}" كاملة — لم تُستورد حتى لا يُنسب مصدر مشترك بالغلط.`],
          import_id: importLogId,
        };
      }
      const usageAccs = new Set(
        (usageRows || [])
          .map((r) => (r as unknown as { employees_master: { account_id: number | null } }).employees_master?.account_id)
          .filter((a): a is number => a !== null && a !== undefined)
      );
      if (usageAccs.size <= 1 && (usageAccs.size === 0 || accountId === null || usageAccs.has(accountId))) {
        // No data, or only this account's data: grounded to claim for this account.
        if (accountId !== null) {
          // Guarded claim: only if still unclaimed, then VERIFY the stamp
          // landed. A unique-index conflict or a lost race must never leave
          // the import attached to an unscoped shared row.
          const { error: claimErr } = await db
            .from('dynamic_sheets')
            .update({ account_id: accountId })
            .eq('id', legacyShared.id)
            .is('account_id', null);
          let claimed = false;
          if (options.dryRun) {
            // A dry run reports what the import WOULD do, so the claim it would
            // make counts as made. Verifying it against the database would always
            // fail there: the dry-run client turns the update into a counted
            // no-op, so the row still reads account_id NULL. That false failure
            // used to make a first-ever upload into a fresh database look broken
            // (12 of 13 tabs "failed" on 2026-12-15 while the real import worked).
            claimed = !claimErr;
          } else if (!claimErr) {
            const { data: verify } = await db
              .from('dynamic_sheets')
              .select('account_id')
              .eq('id', legacyShared.id)
              .maybeSingle();
            claimed = !!verify && verify.account_id === accountId;
          }
          if (!claimed) {
            return {
              success: false,
              total_rows: 0,
              new_employees: 0,
              updated_employees: 0,
              skipped_rows: 0,
              errors: [`تعذر تثبيت تعريف ورقة "${sheetName}" لهذا الشركة (تعارض مع تعريف آخر أو مطالبة متزامنة) — لم تُستورد ولم تُربط بمصدر مشترك حتى تُراجع.`],
              import_id: importLogId,
            };
          }
        }
        sheetDef = legacyShared;
      } else {
        // Multi-account (or other-account) legacy sheet: do NOT attach this
        // import to it and do NOT split it. Create a private account-scoped
        // source and leave the shared row for review.
        sheetDef = null; // falls through to auto-register (account-scoped)
        warnings.push(`الورقة "${sheetName}" كانت مسجلة كمصدر مشترك قديم بين الشركات — أُنشئ مصدر خاص بهذا الشركة، والمصدر المشترك يحتاج مراجعة يدوية.`);
      }
    }

    // 2. Read sheet from workbook
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) {
      return {
        success: false,
        total_rows: 0,
        new_employees: 0,
        updated_employees: 0,
        skipped_rows: 0,
        errors: [`Sheet "${sheetName}" not found in Excel file`],
        import_id: importLogId,
      };
    }

    // 3. Parse sheet data
    const rawData = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });

    if (rawData.length === 0) {
      return {
        success: true,
        total_rows: 0,
        new_employees: 0,
        updated_employees: 0,
        skipped_rows: 0,
        errors: [`Sheet "${sheetName}" is empty`],
        // Fail closed: an empty sheet is never a delete-snapshot. Prior
        // latest rows are kept; full-sheet deletion needs explicit intent.
        warnings: ['الورقة بدون صفوف بيانات فعلية — لم تُعتبر لقطة حذف؛ اللقطة السابقة محفوظة كما هي. حذف بيانات ورقة كاملة يحتاج تأكيدًا صريحًا.'],
        import_id: importLogId,
      };
    }

    // Smart header row finder — one implementation, shared with the preview
    // (lib/headerRow.ts): scan the first 15 rows for the one that carries the most
    // known column words and cells.
    const headerRowIndex = findHeaderRowIndex(rawData as unknown[][]);

    const rawHeaders = (rawData[headerRowIndex] as unknown[] || []).map((h) => String(h || '').trim());
    // The exact-copy tab store is deliberately NOT called from the import path.
    // exact_store_tab deletes the tab's stored rows and exact_relink TRUNCATEs the
    // whole link layer (row_link + review_queue) before rebuilding it from
    // employees_master. Any import run would therefore destroy the existing links.
    // The import writes only its own tables; the exact copy is never a side effect.
    const dataRows = rawData.slice(headerRowIndex + 1);
    // A windowed call (the batch path) owns one slice of the sheet. The request
    // that reaches the last row also owns the snapshot prune and the final status,
    // so an interrupted request leaves the sheet's own state untouched.
    const winStart = Math.max(0, Math.min(options.rowWindow?.start ?? 0, dataRows.length));
    const winEnd = Math.max(winStart, Math.min(options.rowWindow?.end ?? dataRows.length, dataRows.length));
    const windowed = options.rowWindow !== undefined;
    const workRows = windowed ? dataRows.slice(winStart, winEnd) : dataRows;
    const isLastWindow = !windowed || winEnd >= dataRows.length;
    // Confirmed mixed-source model: a sheet WITH a company column routes each
    // row by its explicit cell; blank/unknown cells are fail-closed review.
    const sheetHasCompanyColumn = rawHeaders.some((h) => h === 'الشركه' || h === 'الشركة');

    // 4. Auto-map columns (use definition if available, else smart guess)
    let columnDefs: ColumnDefinition[];
    let mapping: Record<string, number>;
    let currentSheetId = sheetDef?.id;
    let incompleteMapping = false;

    if (sheetDef && sheetDef.column_definitions) {
      // Use registered column definitions
      columnDefs = sheetDef.column_definitions as unknown as ColumnDefinition[];
      mapping = autoMapColumns(rawHeaders, columnDefs, sheetName);
      // A registered sheet keeps its own column list, but a file can carry columns it
      // has never seen — «صافي المرتب», «اجمالى عدد ايام عمل الموظف». Dropping them
      // left the month with no net and no attendance in the row (2026-12-23), so they
      // are kept under their own header exactly as an unregistered sheet keeps them.
      const known = new Set(columnDefs.map((d) => d.key));
      rawHeaders.forEach((header, idx) => {
        if (!header || known.has(header) || mapping[header] !== undefined) return;
        columnDefs.push({ key: header, label: header, type: 'text', aliases: [header] });
        mapping[header] = idx;
        known.add(header);
      });
    } else {
      // Auto-detect columns for unregistered sheets
      const nonBlankHeaders = rawHeaders.filter(Boolean);
      columnDefs = nonBlankHeaders.map((header) => ({
        key: header,
        label: header,
        type: 'text',
        aliases: [header],
      }));
      mapping = {};
      rawHeaders.forEach((h, idx) => {
        if (h) mapping[h] = idx;
      });

      // Auto-register this sheet for future use, SCOPED TO THIS ACCOUNT.
      // (No global upsert: a same-named sheet of another account is a
      // different source.) On the rare race where the scoped unique index
      // rejects the insert, re-read the winner.
      const { data: insertedSheet, error: insSheetErr } = await db.from('dynamic_sheets').insert({
        sheet_name: sheetName,
        display_name: sheetName,
        description: `ورقة "${sheetName}" - تم التسجيل التلقائي`,
        column_definitions: toJson(columnDefs),
        matching_keys: ['employee_code', 'national_id', 'employee_name'],
        primary_key_field: 'employee_code',
        is_active: true,
        is_master_source: false,
        update_strategy: 'merge',
        total_columns: nonBlankHeaders.length,
        account_id: accountId,
      }).select('id').maybeSingle();

      if (insertedSheet) {
        currentSheetId = insertedSheet.id;
      } else if (insSheetErr && accountId !== null) {
        const { data: winner } = await db.from('dynamic_sheets')
          .select('id').eq('account_id', accountId).eq('sheet_name', sheetName).maybeSingle();
        if (winner) currentSheetId = winner.id;
      }
    }

    // Per-account source catalog (confirmed mixed-source model): the source
    // identity is (workbook sheet, ACCOUNT). Rows resolved to a different
    // account write their contribution to that account's own catalog entry,
    // never into the operator-selected account's sheet.
    const sheetIdByAccount = new Map<number | null, string>();
    if (currentSheetId) sheetIdByAccount.set(accountId, currentSheetId);
    const sheetIdForAccount = async (acct: number | null): Promise<string | undefined> => {
      const hit = sheetIdByAccount.get(acct);
      if (hit) return hit;
      if (acct === null) return currentSheetId;
      const { data: existing } = await db.from('dynamic_sheets')
        .select('id').eq('account_id', acct).eq('sheet_name', sheetName).maybeSingle();
      if (existing?.id) {
        sheetIdByAccount.set(acct, existing.id as string);
        return existing.id as string;
      }
      const { data: inserted } = await db.from('dynamic_sheets').insert({
        sheet_name: sheetName,
        display_name: sheetName,
        description: `ورقة "${sheetName}" - تم التسجيل التلقائي`,
        column_definitions: toJson(columnDefs),
        matching_keys: ['employee_code', 'national_id', 'employee_name'],
        primary_key_field: 'employee_code',
        is_active: true,
        is_master_source: false,
        update_strategy: 'merge',
        total_columns: columnDefs.length,
        account_id: acct,
      }).select('id').maybeSingle();
      if (inserted?.id) {
        sheetIdByAccount.set(acct, inserted.id as string);
        return inserted.id as string;
      }
      const { data: winner } = await db.from('dynamic_sheets')
        .select('id').eq('account_id', acct).eq('sheet_name', sheetName).maybeSingle();
      if (winner?.id) {
        sheetIdByAccount.set(acct, winner.id as string);
        return winner.id as string;
      }
      return undefined;
    };

    // Unmapped-column guard: a column present in the file but absent from the
    // registered mapping is INVISIBLE to the importer. If such a column holds
    // any data, the import is partial: say so visibly and never run the
    // snapshot prune as if this were a full sync. No semantic auto-guessing —
    // extending the mapping is a deliberate user decision.
    {
      const mappedIdx = new Set(Object.values(mapping));
      const unmappedHeaders: string[] = [];
      const personNoHeaderNorms = ['الرقم الموحد', 'رقم موحد', 'الرقم الموحد للموظف', 'رقم الشخص', 'person_uid', 'operating_no'].map((h) => normalizeText(h));
      rawHeaders.forEach((h, idx) => {
        // The permanent-number column is read directly by the matcher below.
        if (h && !mappedIdx.has(idx) && !personNoHeaderNorms.includes(normalizeText(h))) unmappedHeaders.push(h);
      });
      const withData = unmappedHeaders.filter((h) => {
        const idx = rawHeaders.indexOf(h);
        return dataRows.some((row) => {
          const v = (row as unknown[])[idx];
          return v !== null && v !== undefined && String(v).trim() !== '';
        });
      });
      if (withData.length > 0) {
        incompleteMapping = true;
        warnings.push(`أعمدة غير مسجلة بها بيانات ولم تُستورد: ${withData.join('، ')} — الاستيراد جزئي لهذه الورقة، ولم تُعتبر لقطة كاملة (لم تُحذف أي صفوف قديمة). تحديث تسجيل الأعمدة يحتاج مراجعتك.`);
      }
    }

    // 5. Pre-load existing employees into memory for high-speed matching (1 single query instead of thousands)
    // Paged read of ALL employees (the API caps one request at 1000 rows; a
    // single select silently saw only the first 1000 of 6322). Any read error
    // aborts the import: matching against a partial list would create
    // duplicates, so we never continue on a partial view.
    let existingEmps: EmployeeLookup[];
    try {
      existingEmps = await fetchAllRowsByKey<EmployeeLookup>((after, limit) => {
        const q = db
          .from('employees_master')
          .select('id, company_account, account_id, employee_code, national_id, employee_name, insurance_number, consolidated_data, account_employee_uid, person_uid, operating_no')
          .order('id')
          .limit(limit);
        return (after ? q.gt('id', after) : q) as unknown as PromiseLike<{ data: EmployeeLookup[] | null; error: { message: string } | null }>;
      // 250 rows a page: a page of 1,000 fat consolidated_data rows is itself
      // heavy enough to hit the API's statement timeout on a 10k-row master.
      }, 250);
    } catch (e) {
      return {
        success: false,
        total_rows: 0,
        new_employees: 0,
        updated_employees: 0,
        skipped_rows: 0,
        errors: [`تعذّرت قراءة قائمة الموظفين الحالية كاملة (${e instanceof Error ? e.message : String(e)}) — لم يُستورد شيء. المطابقة على قائمة ناقصة ممنوعة.`],
        import_id: importLogId,
      };
    }

    // Row-account resolution (shared with the bridge phase below).
    const { data: rowAccounts } = await db
      .from('company_accounts')
      .select('id, account_code, aliases')
      .eq('is_active', true);
    const resolveRowAccount = (txt: unknown): number | null => {
      const t = String(txt || '').trim().toLowerCase();
      if (!t) return null;
      const m = (rowAccounts || []).find(
        (a) => a.account_code.toLowerCase() === t ||
          (Array.isArray(a.aliases) && a.aliases.some((al: string) => al.trim().toLowerCase() === t))
      );
      return m ? (m.id as number) : null;
    };
    // Canonical stored form per account: the dotted alias (E.G / M.G), falling
    // back to the code — same convention as the import route canonicalization.
    const accountCodeById = new Map<number, string>();
    (rowAccounts || []).forEach((a) => {
      const dotted = Array.isArray(a.aliases) ? a.aliases.find((al: string) => /^[A-Za-z]\.[A-Za-z]/.test(String(al).trim())) : null;
      accountCodeById.set(a.id as number, String(dotted || a.account_code).trim());
    });

    // Identity matching is by 14-digit national ID ONLY (user rule): no
    // insurance-number / employee-code / name fallback maps.
    for (const emp of existingEmps) {
      const n = emp.national_id ? String(emp.national_id).trim() : '';
      if (n) nidAccountId.set(n, (emp.account_id ?? null) as number | null);
    }
    const byNatIdMap = new Map<string, EmployeeLookup>();

    // Permanent identity lookups (person number P-xxxxxxx or this account's
    // operating number EG-xxxxxx), used only when a sheet carries that column.
    const byPersonNoMap = new Map<string, EmployeeLookup>();
    const byUidMap = new Map<string, EmployeeLookup>();
    for (const emp of existingEmps) {
      if (emp.national_id && String(emp.national_id).trim().length === 14) {
        byNatIdMap.set(String(emp.national_id).trim(), emp);
      }
      if (emp.person_uid) byPersonNoMap.set(String(emp.person_uid).trim().toUpperCase(), emp);
      if (emp.operating_no) byPersonNoMap.set(String(emp.operating_no).trim().toUpperCase(), emp);
      if (emp.account_employee_uid) byUidMap.set(String(emp.account_employee_uid), emp);
    }
    const PERSON_NO_HEADERS = ['الرقم الموحد', 'رقم موحد', 'الرقم الموحد للموظف', 'رقم الشخص', 'person_uid', 'operating_no'].map((h) => normalizeText(h));
    const personNoColIdx = rawHeaders.findIndex((h) => PERSON_NO_HEADERS.includes(normalizeText(h)));

    // UID collision tracking (mirror of the resolve_employee_account_uid
    // trigger): a new row whose account-code+employee-code uid already
    // belongs to a DIFFERENT national ID is an identity conflict for review —
    // never an NID-fallback merge, never a silent master reassignment, and it
    // must not take its whole insert chunk down with it.
    const accountRealCodeById = new Map<number, string>();
    (rowAccounts || []).forEach((a) => accountRealCodeById.set(a.id as number, String(a.account_code).trim()));
    const existingUids = new Set<string>(
      (existingEmps || []).map((e) => String((e as { account_employee_uid?: string }).account_employee_uid || '')).filter(Boolean)
    );
    // The identity rules in one place (lib/identityMatching.ts): the national ID decides,
    // the code is a value that may repeat, the name is a warning. Kept next to the uid set
    // so a row inserted earlier in the same file is matched by the same rules.
    // When one national id exists under more than one account, the row of the
    // SELECTED account is the one a row of this file matches; the index keeps the
    // last entry per id, so in-account rows are sorted last.
    const orderedForIndex = accountId === null
      ? (existingEmps || [])
      : [...(existingEmps || [])].sort((a, b) => Number(a.account_id === accountId) - Number(b.account_id === accountId));
    const identityIndex = buildIdentityIndexes(
      orderedForIndex.map((e) => ({
        id: e.id,
        person_uid: e.person_uid ?? null,
        operating_no: e.operating_no ?? null,
        national_id: e.national_id,
        employee_code: e.employee_code,
        employee_name: e.employee_name,
        account_id: e.account_id ?? null,
        company_account: e.company_account,
      }))
    );
    const queuedUids = new Set<string>();
    // Committed-write accounting: counters move only on successful flush.
    const empKindById = new Map<string, 'new' | 'update'>();
    const empRowNumberById = new Map<string, number>();

    const normSheet = normalizeText(sheetName).replace(/[\s.]/g, '');
    // WHAT THIS FILE IS. When the operator declared the source type on the import
    // screen, that declaration decides and the tab name is never read: a tab called
    // Sheet1 in a payroll file is payroll, not a sheet of people. Without a
    // declaration (legacy /smart-import) the tab-name rules below still apply.
    const declared = options.sourceType ?? null;
    const declaredMonthlyKind: 'payroll' | 'insurance' | null =
      declared === 'monthly_payroll' ? 'payroll' : declared === 'monthly_insurance' ? 'insurance' : null;
    // The official insurance print (برنت) is an incoming-insurance source in its
    // own right: its rows carry «برنت تأمينات رسمي», and the print itself states
    // the person is insured. Same behaviour the old single-tab importer had.
    const isOfficialPrintSheet = declared
      ? declared === 'official_insurance_print'
      : normSheet.includes('بيان التأمينات الاجتماعية');
    const isIncomingSheet = declared
      ? declared === 'official_insurance_print' || declared === 'incoming_insurance'
      : isOfficialPrintSheet || normSheet.includes('وارد') || normSheet.includes('ارقاموارد') || normSheet === 'socialinsurance';
    const isResignationSheet = declared
      ? declared === 'res'
      : normSheet.includes('res') || normSheet.includes('استقال');
    // «شغل تامينات» is NOT a payroll source (Hassan, 2026-12-17): its «شهر 1..12»
    // columns describe insurance work, and reading them as payroll months
    // fabricated monthly_payroll/monthly_insurance rows for that tab. Only the
    // payroll tabs feed the monthly bridge.
    const isMonthlyWorkSheet = declared
      ? declaredMonthlyKind !== null
      : normSheet.includes('مرتبات') || normSheet.includes('رواتب') || normSheet.includes('payroll') || normSheet.includes('اجور');

    const incomingBatch: IncomingInsertRow[] = [];
    const resignationBatch: ResignationInsertRow[] = [];
    const payrollBatch: PayrollInsertRow[] = [];
    const insuranceBatch: InsuranceInsertRow[] = [];
    dropQueuedWrites = () => {
      payrollBatch.length = rowWriteMark.payroll;
      insuranceBatch.length = rowWriteMark.insurance;
    };

    const employeesToInsert: EmployeeMasterInsert[] = [];
    const employeesToUpdate: { id: string; data: Partial<EmployeeMasterInsert> }[] = [];
    const historyToInsert: EmployeeHistoryInsert[] = [];
    const sheetDataToInsert: SheetDataInsert[] = [];

    // Process each row in memory (ultra-fast: ~15ms for 3,000 rows)
    for (let i = 0; i < workRows.length; i++) {
      const row = workRows[i] as unknown[];
      const rowNumber = headerRowIndex + winStart + i + 2; // Excel row number

      try {
        // Build row data object using direct indices
        const rowData: Record<string, unknown> = {};
        for (const colDef of columnDefs) {
          const colIndex = mapping[colDef.key];
          if (colIndex !== undefined && colIndex >= 0 && colIndex < row.length) {
            const rawValue = row[colIndex];
            rowData[colDef.key] = formatCellValue(rawValue, colDef.type, colDef.key);
          }
        }

        // Auto-Shift Detection & Correction Heuristic:
        if (
          rowData.national_id &&
          /[\u0600-\u06FF]/.test(String(rowData.national_id)) &&
          rowData.job_title &&
          /^[23]\d{13}$/.test(String(rowData.job_title).trim())
        ) {
          const shiftedCode = String(rowData.employee_name || '').trim();
          const shiftedName = String(rowData.national_id || '').trim();
          const shiftedNationalId = String(rowData.job_title || '').trim();
          const shiftedJobTitle = String(rowData.region || '').trim();
          const shiftedRegion = String(rowData.department || '').trim();
          const shiftedDepartment = String(rowData.hire_date || '').trim();

          rowData.employee_code = shiftedCode;
          rowData.employee_name = shiftedName;
          rowData.national_id = shiftedNationalId;
          rowData.job_title = shiftedJobTitle;
          rowData.region = shiftedRegion;
          rowData.department = shiftedDepartment;
        }

        const rawCode = cleanCode(
          rowData.employee_code ||
          rowData['الكود'] ||
          rowData['كود'] ||
          rowData['رقم الموظف'] ||
          // A registered sheet stores the cell under its own header text, so the
          // performance code arrives under these names, not under employee_code.
          rowData['رقم الاداء الجديد'] ||
          rowData['رقم الاداء'] ||
          rowData['كود الاداء']
        );

        let rawNatId = cleanNationalId(
          rowData.national_id ||
          rowData['الرقم القومي'] ||
          rowData['الرقم القومى'] ||
          rowData['رقم قومي'] ||
          rowData['رقم قومى'] ||
          rowData['بطاقة']
        );

        const rawName = (
          rowData.employee_name ||
          rowData['الاسم'] ||
          rowData['اسم الموظف'] ||
          rowData['اسم']
        ) ? String(
          rowData.employee_name ||
          rowData['الاسم'] ||
          rowData['اسم الموظف'] ||
          rowData['اسم']
        ).trim() : null;

        // A list of codes pasted under the table is not a payroll row, and neither
        // is the totals line (Hassan, 2026-12-23: July 2,791 such rows, October 231).
        // They are ignored, not sent to review as if they were people.
        const rowValues = (row as unknown[]).map((v) => String(v ?? '').trim()).filter(Boolean);
        if (rawCode && !rawName) {
          const distinctCodes = [...new Set(rowValues.map((v) => normCode(v)).filter(Boolean))];
          if (distinctCodes.length === 1 && distinctCodes[0] === normCode(rawCode)) { ignoredRows++; continue; }
        }
        // The totals line is not a person either (Hassan: the totals row at the end of
        // a payroll sheet exists to check the numbers). It is recognised by its label
        // anywhere in the row: a totals line usually carries that label in the NAME
        // column, so requiring the code and name cells to be empty let it through as
        // a person and sent it to review as a bad national id.
        if (isTotalsRow(rowValues)) {
          ignoredRows++;
          continue;
        }

        // Skip rows without a valid 14-digit national ID. User-steered rule
        // (2026-11-25 14:43): identity matching is by NATIONAL ID ONLY — no
        // employee-code, insurance-number, or name fallback. A content row
        // without a valid NID is an identity failure: fail closed to review
        // and block the snapshot prune (never guess a person).
        // 14 digits is the shape; whether they hold together is the check. A
        // failing id is a search signal (resolve by code), never a silent skip.
        const hasValidNid = !!rawNatId && rawNatId.length === 14 && checkNationalId(rawNatId).ok;
        if (!hasValidNid) {
          // Inspect the RAW row, not rowData: columns not present in the
          // registered mapping never reach rowData, but their content still
          // makes this a data row whose owner we cannot identify.
          // A cell that is blank or only a placeholder dash (" - ", a formula
          // filler in the code column) is not content: a row made only of those
          // is padding at the end of a tab and is ignored, not counted anywhere.
          const hasAnyContent = (row as unknown[]).some(
            (v) => v !== null && v !== undefined && !/^[\s\-\u2013\u2014]*$/.test(String(v))
          );
          if (!hasAnyContent) { blankRows++; continue; }
          // No id in the row itself: read the one the code stands for from this
          // account's own records (Hassan, 2026-12-23). One person behind the code
          // gives the id; several are settled by the name; an unsettled code is a
          // review row, never a guess.
          let resolvedByCode = false;
          if (rawCode) {
            const index = await codeNidIndexFor();
            const byCode = resolveNationalIdFromCode(index, rawCode, rawName);
            if (byCode.kind === 'resolved') {
              rawNatId = byCode.nationalId;
              resolvedByCode = true;
              warnings.push(
                `صف ${rowNumber}: مفيش رقم قومي في الملف — اتقرأ من الكود ${rawCode} ${byCode.by === 'name' ? '(الكود لأكتر من شخص، والاسم حسم)' : '(الكود لشخص واحد في الأكونت)'}`
              );
            }
          }
          if (!resolvedByCode) {
            const check = checkNationalId(rawNatId);
            const resolution = rawCode ? await resolveNationalIdByCode(String(rawCode), rawNatId) : null;
            if (resolution && resolution.basis === 'majority' && resolution.chosen) {
              // The code carries a sound id elsewhere: use it and keep going.
              rawNatId = resolution.chosen;
              await recordConflict('code_nid_conflict', {
                employee_name: rawName || null,
                employee_code: rawCode || null,
                national_id_raw: check.digits || null,
                national_id_used: resolution.chosen,
                failing_reason: check.reason,
                sources: resolution.passing[0]?.sources ?? [],
                other_ids: resolution.conflicts,
                row_number: rowNumber,
                action_required: `الرقم القومي المقروء غير صالح (${check.reason ?? ''}). تم استخدام الرقم ${resolution.chosen} من السجلات المرتبطة بالكود نفسه.`,
              });
              warnings.push(`الصف ${rowNumber}: الرقم القومي المقروء (${check.digits}) غير صالح. تم استخدام الرقم ${resolution.chosen} للكود نفسه، وفقًا للمصدر: ${(resolution.passing[0]?.sources ?? []).join('، ') || 'مصادر الحساب'}.`);
            } else {
              // Nothing sound anywhere: keep the value as read, mark it, keep importing.
              await recordConflict('import_no_national_id', {
                employee_name: rawName || null,
                employee_code: rawCode || null,
                national_id_raw: check.digits || String(rowData.national_id ?? '') || null,
                failing_reason: check.reason,
                row_number: rowNumber,
                action_required: 'الرقم القومي لا يجتاز الفحص، ولا يوجد رقم صحيح مرتبط بالكود نفسه. تم حفظ الحالة للمراجعة.',
              });
              warnings.push(`صف ${rowNumber}: الرقم القومي (${check.digits || 'فاضي'}) لا يجتاز الفحص (${check.reason ?? ''}) ومفيش رقم صحيح لنفس الكود — لم يُستورد ويحتاج مراجعة`);
              // Never put an unsound national id into the master (Hassan,
              // 2026-12-15): the row is queued for review and the import moves on.
              skippedRows++;
              continue;
            }
          }
          if (!rawNatId) {
            await rejectRow(rowNumber, `صف ${rowNumber}: الصف فيه بيانات وبدون رقم قومي — لم يُستورد؛ يحتاج مراجعة`);
            continue;
          }
        }
        // ROW ACCOUNT (confirmed mixed-source model): an explicit
        // الشركه/الشركة cell wins over the operator-selected account. On a
        // sheet that HAS a company column, a blank or unknown cell is
        // fail-closed review — never the operator default, never guessed.
        // Registered sheets store the company cell under the mapped key
        // (company_account), not the raw header text — read both.
        const rowAccCell = String(rowData['company_account'] ?? rowData['الشركه'] ?? rowData['الشركة'] ?? '').trim();
        let rowAccountId: number | null = null;
        // User-approved account for a blank/unknown company cell (never overrides a valid cell).
        const approvedAcc = accountOverrides?.get(rawNatId as string);
        const applyApproved = (): boolean => {
          if (approvedAcc === undefined) return false;
          const txt = accountCodeById.get(approvedAcc);
          if (!txt) return false;
          rowAccountId = approvedAcc;
          rowData['الشركه'] = txt;
          rowData['company_account'] = txt;
          return true;
        };
        if (rowAccCell) {
          rowAccountId = resolveRowAccount(rowAccCell);
          if (rowAccountId === null && !applyApproved()) {
            await rejectRow(rowNumber, `صف ${rowNumber}: شركة الصف غير معروفة (${rowAccCell}) — لم يُستورد؛ يحتاج مراجعة`, { company_cell: rowAccCell });
            continue;
          }
        } else if (sheetHasCompanyColumn) {
          if (!applyApproved()) {
            await rejectRow(rowNumber, `صف ${rowNumber}: شركة الصف فارغة في ورقة مختلطة — لم يُستورد؛ يحتاج مراجعة ولا يُنسب تلقائيًا`);
            continue;
          }
        }
        // One clean file is one account (Hassan, 2026-12-08): the account comes
        // from the FILE, never from the row's company cell. A row whose cell names
        // another account is a row to review, not a row to believe — it is stored
        // under the file's account and flagged, and the cell stays visible in
        // raw_data as provenance.
        if (rowAccountId !== null && accountId !== null && rowAccountId !== accountId) {
          // The file decides the account, and a row that names another account is
          // NOT believed and NOT stored: it goes to review with both values, so a
          // man whose row sits in the wrong file is never re-labelled by it.
          await rejectRow(
            rowNumber,
            `صف ${rowNumber}: الشركه في الصف تقول «${rowAccCell}» بينما الملف يخص حساب «${accountCodeById.get(accountId) ?? accountId}» — لم يُستورد؛ يحتاج مراجعة`,
            { company_cell: rowAccCell }
          );
          continue;
        }
        const effectiveAccountId: number | null = accountId ?? rowAccountId;
        const effectiveAccText = (effectiveAccountId !== null && accountCodeById.get(effectiveAccountId)) || companyAccount.trim().toLowerCase();
        nonEmptyRows++;

        // ── Phase 1 Bridge Collection (Unifying the Two Worlds) ──
        if (isIncomingSheet) {
          incomingBatch.push({
            import_id: importLogId,
            employee_code: rawCode,
            employee_name: rawName,
            national_id: rawNatId,
            job_title: (rowData.job_title as string) || (rowData['الوظيفه'] as string) || (rowData['الوظيفة'] as string) || null,
            status: (rowData.status as string) || (rowData['الحاله'] as string) || (rowData['الحالة'] as string) || null,
            // The account comes from the file; the row's own company cell stays in
            // raw_data as provenance and is never the account (2026-12-08).
            company_account: effectiveAccText,
            insurance_number: (rowData.insurance_number as string) || (rowData['الرقم التاميني'] as string) || (rowData['الرقم التأميني'] as string) || (rowData['الرقم التامينى'] as string) || (rowData['الرقم التأمينى'] as string) || null,
            insurance_status: (rowData.insurance_status as string) || (rowData['الحاله التامينية'] as string) || (rowData['الحالة التأمينية'] as string) || (rowData['الحاله التامينيه'] as string) || (rowData['الحالة التأمينية'] as string) || (isOfficialPrintSheet ? 'مؤمن عليه' : null),
            termination_reason: (rowData.termination_reason as string) || (rowData['سبب الانتهاء'] as string) || null,
            form_type: (rowData.form_type as string) || (rowData['نوع الاستماره'] as string) || (rowData['نوع الاستمارة'] as string) || (isOfficialPrintSheet ? 'بيان التأمينات الاجتماعية رسمي' : null),
            insurance_job_title: (rowData.insurance_job_title as string) || (rowData['الوظيفه في التامينات'] as string) || null,
            subscription_start_date: (rowData.subscription_start_date as string) || (rowData['تاريخ بدايه الاشتراك'] as string) || null,
            subscription_end_date: (rowData.subscription_end_date as string) || (rowData['تاريخ نهاية الاشتراك'] as string) || null,
            supply_method: (rowData.supply_method as string) || (rowData['طريقه التوريد'] as string) || null,
            crm_number: (rowData.crm_number as string) || (rowData['رقم ال CRM'] as string) || null,
            record_date: (rowData.record_date as string) || (rowData['التاريخ'] as string) || null,
            note: (rowData.note as string) || (rowData['NOTE'] as string) || null,
            raw_data: toJson(rowData),
          });
        } else if (isResignationSheet) {
          resignationBatch.push({
            import_id: importLogId,
            employee_code: rawCode,
            employee_name: rawName,
            national_id: rawNatId,
            // The row's account, so the resignation lands in its own account's
            // uniqueness key instead of the unattributed one (2026-12-24).
            account_id: effectiveAccountId,
            resignation_date: (rowData.resignation_date as string) || (rowData['تاريخ الاستقاله'] as string) || (rowData['تاريخ الاستقالة'] as string) || null,
            last_working_day: (rowData.last_working_day as string) || (rowData['اخر يوم عمل'] as string) || (rowData['آخر يوم عمل'] as string) || null,
            resignation_type: (rowData.resignation_type as string) || (rowData['نوع الاستقاله'] as string) || (rowData['نوع الاستقالة'] as string) || null,
            insurance_supply_type: (rowData.insurance_supply_type as string) || (rowData['نوع توريد تامينات'] as string) || null,
            supply_date: (rowData.supply_date as string) || (rowData['تاريخ التوريد'] as string) || null,
            raw_data: toJson(rowData),
          });
        } else if (isMonthlyWorkSheet) {
          const totalWage = rowData['الاجر الشامل'] ?? rowData['الاجر الشامل '] ?? rowData['الراتب'] ?? rowData['اجمالي المستحق'];
          const insWage = rowData['الاجر التامينى'] ?? rowData['الاجر التاميني'] ?? rowData['الاجر التأميني'];
          const insNum = rowData.insurance_number || rowData['الرقم التاميني'] || rowData['الرقم التأميني'];

          // THE PERIOD COMES FROM THE OPERATOR, NOT FROM TODAY. The declared year
          // wins over the row; a row year is used only when nothing was declared.
          // With neither, the row is refused visibly — it is never stamped with
          // today's year, because that would file a 2025 payroll as this year's.
          const declaredYear = options.periodYear ?? null;
          const rowYearCell = Number(rowData['السنة'] ?? rowData.year ?? rowData.period_year);
          const rowYear = declaredYear ?? (Number.isFinite(rowYearCell) && rowYearCell >= 2000 && rowYearCell <= 2100 ? rowYearCell : null);
          if (rowYear === null) {
            errors.push(`صف ${rowNumber}: لا توجد سنة للملف — لا في الصف ولا في الاختيار. اختر سنة الملف قبل الرفع؛ لم يُستورد الصف ولم تُكتب سنة من تاريخ اليوم.`);
            processingFailures++;
            skippedRows++;
            continue;
          }
          const declaredMonth = options.periodMonth ?? null;
          const hasDays = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== '';
          // Days for the declared month come from that month's own column; a sheet
          // that carries one plain attendance column uses it instead. Nothing is
          // assumed: an empty cell is a visible review row, never a silent zero.
          const daysForMonth = (m: number): unknown => {
            const cell = rowData[`شهر ${m}`] ?? rowData[`شهر${m}`] ?? rowData[`M${m}`] ?? rowData[`شهر_${m}`];
            if (hasDays(cell)) return cell;
            // A registered sheet stores the attendance column under its own header
            // text, so the exact spelling never matches: «عدد ايام  الحضور» carries
            // two spaces, and the company statement calls the same thing «اجمالى عدد
            // ايام عمل الموظف». Compared on one spelling, spaces removed.
            const wanted = (k: string) => k.replace(/\s+/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
            for (const [key, value] of Object.entries(rowData)) {
              const k = wanted(key);
              if (
                (k.includes('عددايامالحضور') || k.includes('ايامالحضور') || k.includes('عددايامعمل') || k === 'attendance_days') &&
                hasDays(value)
              ) {
                return value;
              }
            }
            return rowData['عدد ايام الحضور'] ?? rowData['عدد أيام الحضور'] ?? rowData['ايام الحضور'] ?? rowData['attendance_days'];
          };
          const monthEntries: Array<{ m: number; days: unknown; wage?: unknown }> = [];
          if (declaredMonth !== null) {
            const days = daysForMonth(declaredMonth);
            const specificWage = rowData[`مرتب شهر ${declaredMonth}`] ?? rowData[`راتب_${declaredMonth}`];
            // NO DAY COUNT IS A ZERO, NEVER A REJECTION (Hassan, 2026-12-19):
            // «لو مفيش أيام حضور حط زيرو». The month is recorded for the man with
            // 0 days — an insurance month is a contribution record anyway — so the
            // question «اشتغل وأخد مرتب ولا لأ» is answered from the record instead
            // of the row disappearing into a review queue.
            monthEntries.push({ m: declaredMonth, days: hasDays(days) ? days : 0, wage: specificWage || totalWage });
          } else {
            // No declared month (legacy screen): the sheet's own month columns decide.
            for (let m = 1; m <= 12; m++) {
              const days = rowData[`شهر ${m}`] ?? rowData[`شهر${m}`] ?? rowData[`M${m}`] ?? rowData[`شهر_${m}`];
              const specificWage = rowData[`مرتب شهر ${m}`] ?? rowData[`راتب_${m}`];
              if (hasDays(days) && String(days).trim() !== '0') {
                monthEntries.push({ m, days, wage: specificWage || totalWage });
              }
            }
          }
          if (monthEntries.length === 0) {
            // Only reachable without a declared month: the sheet carries no month
            // column at all, so which month the row belongs to is unknown — that is
            // a month question, not an attendance one.
            await rejectRow(
              rowNumber,
              `صف ${rowNumber}: لا يوجد عمود شهر (شهر 1 … شهر 12) ولا «عدد أيام الحضور»، ولم يُحدَّد شهر في الملف — الشهر المطلوب غير معروف؛ لم يُستورد الصف.`
            );
            continue;
          }

          rowWriteMark = { payroll: payrollBatch.length, insurance: insuranceBatch.length };
          for (const item of monthEntries) {
            if (declaredMonthlyKind !== 'insurance') {
              payrollBatch.push({
                import_id: importLogId,
                period_year: rowYear,
                period_month: item.m,
                employee_code: rawCode,
                national_id: rawNatId,
                employee_name: rawName,
                attendance_days: String(item.days).trim(),
                // The row's own line in the file, so a problem can be pointed at
                // the sheet itself (Hassan, 2026-12-13).
                source_row: rowNumber,
                // Part of row_key: the same person on the same line of two different
                // sources is two rows, not one (تقييم a2085df، البند ٢).
                source_type: 'monthly_payroll',
                job_title: (rowData.job_title as string) || (rowData['الوظيفه'] as string) || (rowData['الوظيفة'] as string) || null,
                raw_data: toJson({ ...rowData, wage: item.wage || totalWage, month: item.m }),
              });
            }
            if (declaredMonthlyKind === 'insurance' || insNum || insWage) {
              insuranceBatch.push({
                import_id: importLogId,
                period_year: rowYear,
                period_month: item.m,
                employee_code: rawCode,
                employee_name: rawName,
                national_id: rawNatId,
                insurance_number: insNum ? String(insNum).trim() : null,
                job_title: (rowData.insurance_job_title as string) || (rowData['الوظيفه في التامينات'] as string) || null,
                source_row: rowNumber,
                source_type: 'monthly_insurance',
                raw_data: toJson({ ...rowData, ins_wage: insWage, month: item.m }),
              });
            }
          }
        }

        // Fast in-memory matching — NATIONAL ID ONLY (user-steered rule
        // 2026-11-25 14:43: identity matching is by national ID, not the
        // employee/performance code). No insurance-number, employee-code, or
        // name fallback: those collide across companies and time; only a
        // 14-digit NID identifies a person. (Account scope enforced by the
        // cross-account guard below.)
        let matchedEmp: EmployeeLookup | null = null;
        let promotion = false;
        // OWNER RULES (2026-12-15): «الكود مش معرف والاسم مش مفتاح».
        // The national ID, compared after its format is unified, decides who the row is
        // about. The code is a value: it may repeat, a changed code does not stop the
        // match, and a code for a person who has none yet is the PROMOTION of a new
        // employee («النيو») on his own record. The name only warns. A row whose national
        // ID is unknown while its code belongs to someone else goes to review — never
        // merged, never inserted as a second person.
        {
          const decision = decideIdentity(
            { national_id: rawNatId, employee_code: rawCode, employee_name: rawName },
            effectiveAccountId,
            identityIndex
          );
          if (decision.kind === 'match') {
            matchedEmp = decision.employee as unknown as EmployeeLookup;
            promotion = decision.promotion;
            const shownMasterName = (() => {
              const t = String(matchedEmp.employee_name ?? '').trim();
              return !t || /^[-\u2013\u2014]+$/.test(t) ? 'غير مسجل' : t;
            })();
            const shownMasterCode = (() => {
              const t = String(matchedEmp.employee_code ?? '').trim();
              return !t || /^[-\u2013\u2014]+$/.test(t) ? 'غير مسجل' : t;
            })();
            if (decision.codeDiffers) {
              warnings.push(`صف ${rowNumber}: الكود في الورقة (${rawCode}) مختلف عن السجل الأساسي للموظف (${shownMasterCode}) لنفس الرقم القومي — الكود قيمة والسجل الأساسي لا يتغير من الرفع؛ إذا كان الرقم الجديد هو الصحيح فعدّله من السجل الأساسي للموظف`);
            }
            if (decision.nameDiffers) {
              warnings.push(`الصف ${rowNumber}: الاسم في الورقة (${rawName}) يختلف عن الاسم في السجل الأساسي (${shownMasterName}) للرقم القومي نفسه. اختلاف الاسم تنبيه للمراجعة وليس شرطًا لرفض المطابقة.`);
            }
          } else if (decision.kind === 'review') {
            const holders = decision.holders
              .map((h) => `${h.employee_name} (${h.person_uid || '—'}، كود ${h.employee_code || '—'})`)
              .join(' / ');
            await recordConflict(decision.basis === 'code_belongs_to_another_national_id' ? 'code_nid_conflict' : 'identity_review', {
              employee_name: rawName || null,
              national_id: rawNatId || null,
              employee_code: rawCode || null,
              import_account: effectiveAccText,
              row_number: rowNumber,
              holders: decision.holders.map((h) => ({
                employee_id: h.id, employee_name: h.employee_name,
                person_uid: h.person_uid, employee_code: h.employee_code,
              })),
              action_required:
                decision.basis === 'code_belongs_to_another_national_id'
                  ? 'الكود مسجل لموظف آخر يحمل رقمًا قوميًا مختلفًا. الرقم القومي هو أساس المطابقة؛ يجب مراجعة السجل دون دمج الموظفين أو إنشاء سجل جديد.'
                  : 'لا يحتوي الصف على رقم قومي صالح. لا يُستخدم الكود أ',
            });
            const nidCheck = rawNatId ? checkNationalId(rawNatId) : null;
            const nidNote = nidCheck && !nidCheck.ok ? ` (الرقم المقروء لا يجتاز الفحص: ${nidCheck.reason ?? 'غير صالح'})` : '';
            errors.push(
              decision.basis === 'code_belongs_to_another_national_id'
                ? `صف ${rowNumber}: الرقم القومي ${rawNatId}${nidNote} غير موجود في السجل الأساسي للموظف، والكود ${rawCode || '—'} مسجّل في نفس الحساب لـ ${holders || 'شخص آخر'} — لم يُستورد؛ يحتاج مراجعة`
                : `صف ${rowNumber}: مفيش رقم قومي صحيح${rawCode ? ` والكود ${rawCode} مسجّل لـ ${holders || 'شخص آخر'}` : ''} — لم يُستورد؛ يحتاج مراجعة`
            );
            threeKeyHolds++;
            // The row is refused: its queued month rows go with it.
            if (dropQueuedWrites) dropQueuedWrites();
            skippedRows++;
            continue;
          }
        }

        // Permanent number in the sheet (P-xxxxxxx / EG-xxxxxx): second key,
        // after the national ID. It is what lets a CORRECTED national ID stay
        // the same person instead of becoming a new one. Never guessed: an
        // unknown number, or a number that points to a different person than
        // the national ID does, stops the row and is reported.
        if (personNoColIdx >= 0) {
          const cell = (row as unknown[])[personNoColIdx];
          const rowPersonNo = cell === null || cell === undefined ? '' : String(cell).trim().toUpperCase();
          if (rowPersonNo) {
            const byNo = byPersonNoMap.get(rowPersonNo);
            if (!byNo) {
              await rejectRow(rowNumber, `صف ${rowNumber}: الرقم الموحد ${rowPersonNo} غير موجود في النظام — لم يُستورد؛ يحتاج مراجعة`, { person_no: rowPersonNo });
              continue;
            }
            if (matchedEmp && matchedEmp.id !== byNo.id) {
              await rejectRow(
                rowNumber,
                `صف ${rowNumber}: الرقم القومي يخص موظفًا (${matchedEmp.person_uid || matchedEmp.employee_name}) والرقم الموحد ${rowPersonNo} يخص موظفًا آخر — لم يُستورد؛ يحتاج مراجعة`,
                { person_no: rowPersonNo, matched_employee: matchedEmp.person_uid || null }
              );
              continue;
            }
            if (!matchedEmp) {
              matchedEmp = byNo; // linked by the permanent number; the master national ID is NOT changed by an upload
              warnings.push(`صف ${rowNumber}: الرقم القومي في الورقة (${rawNatId || '--'}) مختلف عن السجل الأساسي للموظف (${byNo.national_id || '--'}) للرقم الموحد ${rowPersonNo} (${byNo.employee_name}). اتربط الصف بالرقم الموحد، والسجل الأساسي للموظف ما اتغيرش. تغيير الرقم القومي يتم من السجل الأساسي للموظف فقط.`);
            }
          }
        }

        // ACCOUNT IS THE BOUNDARY (Hassan, 2026-12-19): «انا مختار الأكونت …
        // يبقى الناس دي موجودة في غاز مصر». A row whose national ID matches a
        // master row is imported; the account it is filed under comes from the
        // file. It no longer blocks the row and no longer files a review case when
        // the master row's company text differs — the update below never touches
        // identity, code, company or account (MASTER PROTECTION), so nothing is
        // re-attributed either. Code conflicts stay same-account only
        // (byCodeInAccount), which is the rule the owner asked for.

        if (matchedEmp) {
          // Existing employee — counted only when its update COMMITS (flush
          // phase below), so reported counts equal persisted writes.
          const oldConsolidated = (matchedEmp.consolidated_data as Record<string, unknown>) || {};
          // USER-APPROVED POLICY (11:04): blank/null/'' cells never erase
          // existing values; meaningful zero/false survive. Missing column =
          // key absent = untouched. Clearing is a deliberate action only.
          const isBlankCell2 = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
          const newConsolidated = {
            ...oldConsolidated,
            ...Object.fromEntries(Object.entries(rowData as Record<string, unknown>).filter(([, v]) => !isBlankCell2(v))),
          };
          matchedEmp.consolidated_data = toJson(newConsolidated);

          // Extract all enriched fields for a complete employees_master update
          const rawInsuranceNumber = (rowData.insurance_number as string) || (rowData['\u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u062a\u0627\u0645\u064a\u0646\u064a'] as string) || (rowData['\u0627\u0644\u0631\u0642\u0645 \u0627\u0644\u062a\u0627\u0645\u064a\u0646\u0649'] as string) || null;
          const rawInsuranceStatus = (rowData.insurance_status as string) || (rowData['\u0627\u0644\u062d\u0627\u0644\u0647 \u0627\u0644\u062a\u0627\u0645\u064a\u0646\u064a\u0647'] as string) || null;
          const rawInsuranceJobTitle = (rowData.insurance_job_title as string) || (rowData['\u0627\u0644\u0648\u0638\u064a\u0641\u0647 \u0641\u064a \u0627\u0644\u062a\u0627\u0645\u064a\u0646\u0627\u062a'] as string) || null;
          const rawInsuranceSalaryRaw = (rowData.insurance_salary as string) || (rowData['\u0627\u0644\u0627\u062c\u0631 \u0627\u0644\u062a\u0627\u0645\u064a\u0646\u0649'] as string) || null;
          const rawInsuranceSalary = rawInsuranceSalaryRaw ? parseFloat(String(rawInsuranceSalaryRaw).replace(/[^0-9.]/g, '')) || null : null;
          const rawInsuranceStartDate = (rowData.subscription_start_date as string) || (rowData['\u062a\u0627\u0631\u064a\u062e \u0628\u062f\u0627\u064a\u0647 \u0627\u0644\u0627\u0634\u062a\u0631\u0627\u0643'] as string) || null;
          const rawJobTitle = (rowData.job_title as string) || (rowData['\u0627\u0644\u0648\u0638\u064a\u0641\u0647'] as string) || (rowData['\u0627\u0644\u0648\u0638\u064a\u0641\u0629'] as string) || null;
          const rawRegion = (rowData.region as string) || (rowData['\u0627\u0644\u0645\u0646\u0637\u0642\u0647'] as string) || null;
          const rawDept = (rowData.department as string) || (rowData['\u0627\u0644\u0627\u062f\u0627\u0631\u0647'] as string) || null;
          const rawHireDate = (rowData.hire_date as string) || (rowData['\u062a\u0627\u0631\u064a\u062e \u0627\u0633\u062a\u0644\u0627\u0645 \u0627\u0644\u0639\u0645\u0644'] as string) || null;
          const rawPhone = cleanPhone(rowData.phone_number ?? rowData['\u0631\u0642\u0645 \u0627\u0644\u0647\u0627\u062a\u0641']);
          const rawAddress = (rowData.address as string) || (rowData['\u0627\u0644\u0639\u0646\u0648\u0627\u0646'] as string) || null;
          const rawEmpStatus = (rowData.status as string) || (rowData['\u0627\u0644\u062d\u0627\u0644\u0647'] as string) || null;

          // MASTER PROTECTION: an upload never changes identity or any master field
          // (name, national ID, code, phone, insurance number, jobs, status, account).
          // Master edits are made only by hand in the master. The sheet row itself is
          // stored exactly as read (sheetDataToInsert below); only the import bookkeeping
          // and the blended consolidated_data are touched here.
          // PROMOTION (owner rule 2026-12-15): a new employee («النيو») who has just been
          // given his code keeps his record — the empty master code is filled on the SAME
          // row and the database writes it to the person's history (code_assigned). An
          // upload can never overwrite a code that already has a value; the identity
          // trigger puts the old value back, so this stays a one-way fill.
          const updateData: Partial<EmployeeMasterInsert> = {
            consolidated_data: toJson(newConsolidated),
            last_updated_at: new Date().toISOString(),
            last_import_id: importLogId,
          };
          if (promotion && rawCode) {
            updateData.employee_code = rawCode;
            matchedEmp.employee_code = rawCode;
            warnings.push(`صف ${rowNumber}: ترقية — الموظف ${matchedEmp.employee_name} (${matchedEmp.person_uid || matchedEmp.operating_no || '—'}) أخد الكود ${rawCode} على نفس السجل`);
          }
          employeesToUpdate.push({ id: matchedEmp.id, data: updateData });
          empKindById.set(matchedEmp.id, 'update');
          empRowNumberById.set(matchedEmp.id, rowNumber);

          {
            const prev = seenInFile.get(matchedEmp.id);
            if (prev) {
              const diffKeys = Object.keys(rowData).filter((k) => {
                const a = (rowData as Record<string, unknown>)[k];
                const b = prev[k];
                const blank = (x: unknown) => x === undefined || x === null || String(x).trim() === '';
                return !blank(a) && !blank(b) && String(a) !== String(b);
              });
              if (diffKeys.length > 0) {
                warnings.push(`صف مكرر لنفس الموظف (${rawName || rawNatId || rawCode}) في نفس الملف بقيم مختلفة في: ${diffKeys.join('، ')} — اعتُمد أحدث صف بالترتيب ويحتاج مراجعة، لم تُعتمد كقيمة موثقة`);
              }
            } else {
              seenInFile.set(matchedEmp.id, rowData as Record<string, unknown>);
            }
          }
          const matchedRowSheetId = await sheetIdForAccount(effectiveAccountId);
          if (matchedRowSheetId) {
            sheetDataToInsert.push({
              sheet_id: matchedRowSheetId,
              employee_id: matchedEmp.id,
              row_data: toJson(rowData),
              row_code: rawCode,
              row_national_id: rawNatId,
              row_name: rawName,
              import_id: importLogId,
              row_number: rowNumber,
              is_latest: true,
            });
          }
        } else {
          // New employee — counted only when its insert COMMITS (flush below).
          const newId = crypto.randomUUID();
          // Identity-collision gate (fail closed to review): if this row's
          // account-code+code uid already exists for a different national ID
          // (in the DB or earlier in this same batch), do NOT insert and do
          // NOT fall back to any other identifier — route to explicit review.
          {
            const accCodeForUid = (effectiveAccountId !== null && accountRealCodeById.get(effectiveAccountId)) || 'UNASSIGNED';
            const cleanCodeForUid = String(rawCode || '').replace(/[^0-9a-zA-Z]/g, '');
            const cleanNidForUid = String(rawNatId || '').replace(/[^0-9]/g, '');
            const rowUid = cleanCodeForUid
              ? `${accCodeForUid}-${cleanCodeForUid}`
              : `${accCodeForUid}-NID${cleanNidForUid}`;
            if (existingUids.has(rowUid) || queuedUids.has(rowUid)) {
              const holder = byUidMap.get(rowUid);
              await recordConflict('code_nid_conflict', {
                employee_name: rawName || null,
                employee_code: rawCode || null,
                national_id: rawNatId || null,
                held_by_person_uid: holder?.person_uid || null,
                held_by_national_id: holder?.national_id || null,
                row_number: rowNumber,
                action_required: 'نفس الكود برقم قومي مختلف في نفس الحساب — لم يُستورد ويحتاج مراجعة',
              });
              errors.push(`صف ${rowNumber}: الكود ${rawCode || '--'} مستخدم بالفعل${holder ? ` للموظف ${holder.employee_name} (${holder.person_uid || '--'}، رقم قومي ${holder.national_id || '--'})` : ' لموظف آخر'} برقم قومي مختلف في نفس الشركة — لم يُستورد. إذا كان هذا تصحيحًا لرقمه القومي: أضف عمود "الرقم الموحد" بقيمة ${holder?.person_uid || 'رقمه'} أو اعتمد التصحيح صراحةً؛ لا توجد مطابقة بالكود ولا نقل تلقائي`);
              processingFailures++;
              skippedRows++;
              // A refused row must not leave its monthly rows queued for writing
              // (2026-12-24 workflow, ChatGPT priority 1): the row was queued at
              // rowWriteMark above, and a continue here would still write them.
              if (dropQueuedWrites) dropQueuedWrites();
              continue;
            }
            queuedUids.add(rowUid);
          }
          empKindById.set(newId, 'new');
          empRowNumberById.set(newId, rowNumber);
            const newEmpRecord: EmployeeMasterInsert = {
              id: newId,
              company_account: effectiveAccText,
              account_id: effectiveAccountId,
              employee_code: rawCode,
              national_id: rawNatId,
              employee_name: rawName || 'بدون اسم',
              current_status: (rowData.status as string) || (rowData['الحاله'] as string) || null,
              current_job_title: (rowData.job_title as string) || (rowData['الوظيفه'] as string) || null,
              current_region: (rowData.region as string) || (rowData['المنطقه'] as string) || null,
              current_department: (rowData.department as string) || (rowData['الاداره'] as string) || null,
              insurance_number: (rowData.insurance_number as string) || (rowData['الرقم التاميني'] as string) || (rowData['الرقم التأميني'] as string) || (rowData['الرقم التامينى'] as string) || (rowData['الرقم التأمينى'] as string) || null,
              insurance_status: (rowData.insurance_status as string) || (rowData['الحاله التامينيه'] as string) || (rowData['الحالة التأمينية'] as string) || null,
              insurance_job_title: (rowData.insurance_job_title as string) || (rowData['الوظيفه في التامينات'] as string) || null,
              insurance_salary: (rowData.insurance_salary as number) || (rowData['الاجر التامينى'] ? parseFloat(String(rowData['الاجر التامينى']).replace(/[^0-9.]/g, '')) : null),
              insurance_start_date: (rowData.subscription_start_date as string) || (rowData['تاريخ بدايه الاشتراك'] as string) || null,
              hire_date: (rowData.hire_date as string) || (rowData['تاريخ استلام العمل'] as string) || null,
              phone_number: cleanPhone(rowData.phone_number ?? rowData['رقم الهاتف']),
              address: (rowData.address as string) || (rowData['العنوان'] as string) || null,
              consolidated_data: toJson(rowData),
              last_import_id: importLogId,
            };

            employeesToInsert.push(newEmpRecord);

            // Update memory index maps so subsequent rows in this file match immediately
            const lookupRecord = newEmpRecord as unknown as EmployeeLookup;
            // Same-file duplicate tracking for NEW employees too: without this,
            // a duplicate row only warns from the second import onward.
            seenInFile.set(newId, rowData as Record<string, unknown>);
            if (rawNatId && rawNatId.length === 14) byNatIdMap.set(rawNatId, lookupRecord);
            {
              const newNid = nidKey(rawNatId);
              if (newNid) identityIndex.byNatId.set(newNid, lookupRecord as never);
              const newCode = identityCodeKey(rawCode);
              if (newCode && effectiveAccountId !== null) {
                const key = `${effectiveAccountId}:${newCode}`;
                const list = identityIndex.byCodeInAccount.get(key);
                if (list) list.push(lookupRecord as never);
                else identityIndex.byCodeInAccount.set(key, [lookupRecord as never]);
              }
            }

            historyToInsert.push({
              employee_id: newId,
              change_type: 'initial_import',
              to_company_account: companyAccount,
              to_employee_code: rawCode,
              new_values: toJson(rowData),
              import_id: importLogId,
            });

            const newRowSheetId = await sheetIdForAccount(effectiveAccountId);
            if(newRowSheetId) {
              sheetDataToInsert.push({
                sheet_id: newRowSheetId,
                employee_id: newId,
                row_data: toJson(rowData),
                row_code: rawCode,
                row_national_id: rawNatId,
                row_name: rawName,
                import_id: importLogId,
                row_number: rowNumber,
                is_latest: true,
              });
            }
          }
        } catch (rowError) {
          // Same rule in the exception path: a row that blew up must not leave the
          // monthly rows it queued behind (2026-12-24 workflow, ChatGPT priority 1).
          if (dropQueuedWrites) dropQueuedWrites();

          const errorMsg = `Row ${rowNumber}: ${
            rowError instanceof Error ? rowError.message : 'Unknown error'
          }`;

          errors.push(errorMsg);
          skippedRows++;
          processingFailures++;
        }
      }

    // 5a. Phase 1 Bridge Batches (Bridging the Two Worlds):
    // Row Account wins (confirmed mixed-source model): a row whose own company cell
    // resolves is stamped with THAT account; rows without a company cell take the
    // import's validated account. Blank/unknown cells on company-column sheets never
    // reach this phase (reviewed out in the row loop above).
    payrollBatch.forEach((r) => {
      const rd = (r.raw_data || {}) as Record<string, unknown>;
      const rowAcc = resolveRowAccount(rd['الشركه'] ?? rd['الشركة']);
      r.account_id = rowAcc ?? accountId;
    });
    insuranceBatch.forEach((r) => {
      const rd = (r.raw_data || {}) as Record<string, unknown>;
      const rowAcc = resolveRowAccount(rd['الشركه'] ?? rd['الشركة']);
      r.account_id = rowAcc ?? accountId;
    });

    // One way to call a database function from this import, declared here because
    // both the month gate below and the incoming batch use it.
      const rpc = (db as unknown as {
        rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
      }).rpc.bind(db);

    // 5b. The month check (Hassan's decision, 2026-12-24): a month is replaced by
    // deleting it first, or not imported at all. Landing a second copy of the same
    // month beside the first is the duplicate this whole change exists to stop, so
    // the tab STOPS here, before its first write.
    //
    // This is a read, so it is not atomic on its own: another import could write the
    // same month between this read and the inserts below. It is a guard, not a lock.
    // What stops two simultaneous imports of one month is the delete-first rule the
    // operator follows, not this read.
    {
      const targets = new Map<
        string,
        { table: 'monthly_payroll_records' | 'monthly_insurance_records'; year: number; month: number; account: number | null }
      >();
      const addTargets = (
        table: 'monthly_payroll_records' | 'monthly_insurance_records',
        batch: Array<{ period_year: number; period_month: number; account_id?: number | null }>
      ) => {
        for (const r of batch) {
          const account = (r.account_id ?? accountId ?? null) as number | null;
          targets.set(`${table}|${account ?? 'null'}|${r.period_year}|${r.period_month}`, {
            table,
            year: r.period_year,
            month: r.period_month,
            account,
          });
        }
      };
      addTargets('monthly_payroll_records', payrollBatch);
      addTargets('monthly_insurance_records', insuranceBatch);

      // Step 4 of the 2026-12-24 workflow: the gate itself is one call per
      // (account, month) into the database, where `lock_month_if_empty` takes an
      // advisory lock and answers whether the month is empty. The lock lives for
      // that call's own transaction, so it does not cover the inserts below: this
      // is a guard, not one atomic import. The atomic version needs a single RPC
      // that locks, checks and inserts together, which does not exist yet.
      // The RPC keys on the account, so an unresolved account (null) keeps the
      // read below as its only check.
      const gateMonths = new Map<string, { year: number; month: number; account: number | null }>();
      for (const t of targets.values()) {
        gateMonths.set(`${t.account ?? 'null'}|${t.year}|${t.month}`, { year: t.year, month: t.month, account: t.account });
      }
      for (const m of gateMonths.values()) {
        if (m.account === null) continue;
        const { data: monthFree, error: gateErr } = await rpc('lock_month_if_empty', {
          p_account: m.account,
          p_year: m.year,
          p_month: m.month,
        });
        if (gateErr) {
          errors.push(`تعذّر قفل شهر ${m.month}/${m.year} قبل الرفع (${gateErr.message}) — لم يُكتب أي صف في هذه الورقة`);
          await db.from('import_logs').update({ status: 'stopped' }).eq('id', importLogId);
          return {
            success: false,
            total_rows: 0,
            new_employees: 0,
            updated_employees: 0,
            skipped_rows: 0,
            errors,
            import_id: importLogId,
          };
        }
        if (monthFree === false) {
          errors.push(
            `شهر ${m.month}/${m.year} موجود بالفعل — حساب ${companyAccount}: امسح الشهر الأول قبل الرفع. لم يُكتب أي صف في هذه الورقة.`
          );
          await db.from('import_logs').update({ status: 'stopped' }).eq('id', importLogId);
          return {
            success: false,
            total_rows: 0,
            new_employees: 0,
            updated_employees: 0,
            skipped_rows: 0,
            errors,
            import_id: importLogId,
          };
        }
      }

      for (const t of targets.values()) {
        let q = db
          .from(t.table)
          .select('id', { count: 'exact', head: true })
          .eq('period_year', t.year)
          .eq('period_month', t.month)
          .eq('is_archived', false);
        if (t.account !== null) q = q.eq('account_id', t.account);
        const { count, error: checkErr } = await q;
        if (checkErr) {
          errors.push(`تعذّر فحص شهر ${t.month}/${t.year} قبل الرفع (${checkErr.message}) — لم يُكتب أي صف في هذه الورقة`);
          await db.from('import_logs').update({ status: 'stopped' }).eq('id', importLogId);
          return {
            success: false,
            total_rows: 0,
            new_employees: 0,
            updated_employees: 0,
            skipped_rows: 0,
            errors,
            import_id: importLogId,
          };
        }
        if ((count ?? 0) > 0) {
          const kind = t.table === 'monthly_payroll_records' ? 'مرتبات' : 'تأمينات';
          const who = t.account === null ? 'بدون حساب محدد' : `حساب ${companyAccount}`;
          errors.push(
            `شهر ${t.month}/${t.year} موجود بالفعل — ${who} (${kind}): امسح الشهر الأول قبل الرفع. لم يُكتب أي صف في هذه الورقة.`
          );
          await db.from('import_logs').update({ status: 'stopped' }).eq('id', importLogId);
          return {
            success: false,
            total_rows: 0,
            new_employees: 0,
            updated_employees: 0,
            skipped_rows: 0,
            errors,
            import_id: importLogId,
          };
        }
      }
    }

    // 6. Execute high-speed batch operations in parallel chunks
    // A) Batch Insert New Employees (chunks of 150)
    // Counters reflect COMMITTED writes only. A failed chunk falls back to
    // per-row inserts so one bad row never takes down valid unrelated rows;
    // rows that still fail become review errors, never phantom "new" counts,
    // and their dependent sheet_data/history rows are dropped below.
    const failedEmpIds = new Set<string>();
    await writeRowsInBatches({
        rows: employeesToInsert,
        batchSize: 150,
        label: 'employees_master',
        write: async (chunk) => ({ error: (await db.from('employees_master').insert(chunk)).error?.message ?? null }),
        onRowFailed: async (row, message, refused) => {
          const rn = empRowNumberById.get(row.id as string);
          if (!refused) { noteUnconfirmed({ source_row: rn ?? null }, message, 'إدراج الموظف الجديد'); return; }
          // A duplicate key can be the echo of a write that landed while its answer was lost.
          // employees_master.id is on the row (newId), so the first check is that id: if the
          // row is there, it is written, not refused.
          if (/duplicate key|unique constraint/i.test(message)) {
            const id = row.id as string;
            const { data: byId } = await db.from('employees_master').select('id').eq('id', id).maybeSingle();
            if (byId) { return; } // the row is there — written, not refused
            // The 23505 came from one of the natural-key indexes. Report the real cause
            // rather than the raw constraint message. Check national_id per account first,
            // then person_id per account, then person_uid per account.
            const nid = row.national_id as string | null;
            const acc = row.account_id as number | null;
            if (nid && acc !== null && acc !== undefined) {
              const { data: byNid } = await db.from('employees_master')
                .select('id').eq('account_id', acc).eq('national_id', nid).maybeSingle();
              if (byNid) {
                errors.push(`صف ${rn ?? '?'}: الرقم القومي ${nid} مسجل بالفعل لموظف آخر في نفس الحساب (${byNid.id}) — لم يُستورد؛ يحتاج مراجعة`);
                processingFailures++;
                skippedRows++;
                failedEmpIds.add(id);
                return;
              }
            }
            if (/identity_conflict/i.test(message)) {
              errors.push(`صف ${rn ?? '?'}: الرقم القومي ${nid ?? '—'} مسجل بالفعل لشخص آخر — لم يُستورد؛ يحتاج مراجعة`);
              processingFailures++;
              skippedRows++;
              failedEmpIds.add(id);
              return;
            }
          }
          errors.push(`صف ${rn ?? '?'}: تعذّر إدراج الموظف الجديد (${identityTakenMessage(message)}) — لم يُستورد؛ يحتاج مراجعة`);
          processingFailures++;
          skippedRows++;
          failedEmpIds.add(row.id as string);
        },
        onBatchFailed: (n, message) => warnings.push(`دفعة ${n} موظف جديد فشلت كاملة (${message}) — تم تقسيمها وتحديد الصفوف المرفوضة`),
      });

      // B) Batch Update Existing Employees
      // One request per row was the import's whole cost. The same rows and the
      // same values now go out in batches of 200, keyed on the primary key and
      // checked against the ids that exist first, so a batch can only touch a
      // row that is already there — never insert one. A failed batch falls back
      // to the original one-row write for its own rows only.
      let batchFallbackReported = false;
      await flushEmployeeUpdates(employeesToUpdate, {
        fetchExistingRows: async (ids) => {
          // Only the columns the batch's INSERT side must not leave empty
          // (NOT NULL, no default); they go back with their own current values.
          const { data: existing, error: existErr } = await db
            .from('employees_master')
            .select('id, company_account, employee_name')
            .in('id', ids);
          if (existErr) return { rows: null, error: existErr.message };
          const rows = new Map<string, Record<string, unknown>>();
          for (const r of existing || []) {
            rows.set(r.id as string, { company_account: r.company_account, employee_name: r.employee_name });
          }
          return { rows };
        },
        // UPDATE صريح، مش upsert: upsert بيرجّع الصف لو اتحذف بين الفحص والكتابة
        // (تقييم a2085df، البند ١). الصفوف اللي مش موجودة بترجع في missing.
        upsertBatch: async (rows) => {
          const { data, error: upErr } = await rpc('update_employees_batch', { p_rows: rows });
          if (upErr) return { error: upErr, refused: true };
          // A dry run answers every write with { data: null, error: null } — nothing is
          // written, so there is no result to read (lib/dryRunClient.ts). That is the
          // dry-run signature, not a lost answer: the rows are the rows the run WOULD
          // update, and they are counted as such.
          if (options.dryRun) return { error: undefined };
          const result = data as { updated: number; missing: string[] } | null;
          if (!result) {
            // No error and no result in a real run: the write got no verdict. It is
            // never read as a refusal — the rows may well have landed.
            return {
              error: { message: 'update_employees_batch رجّع بدون نتيجة — مفيش حكم على الكتابة' },
              refused: false,
            };
          }
          if (result.missing.length > 0) {
            return {
              error: { message: `صفوف اتحذفت بين الفحص والكتابة: ${result.missing.join(', ')}` },
              refused: true,
            };
          }
          return { error: undefined };
        },
        updateOne: async (item) => {
          const { error: upErr } = await db
            .from('employees_master')
            .update(item.data as Partial<EmployeeMasterInsert>)
            .eq('id', item.id);
          return { error: upErr ?? undefined };
        },
        onUpdated: (count) => { updatedEmployees += count; },
        onRowFailed: (id, message, refused) => {
          const rn = empRowNumberById.get(id);
          if (!refused) { noteUnconfirmed({ source_row: rn ?? null }, message, 'تحديث الموظف'); return; }
          errors.push(`صف ${rn ?? '?'}: تعذّر تحديث الموظف (${identityTakenMessage(message)}) — لم يُحدَّث؛ يحتاج مراجعة`);
          processingFailures++;
          skippedRows++;
          failedEmpIds.add(id);
        },
        onBatchFallback: (count, message) => {
          if (batchFallbackReported) return;
          batchFallbackReported = true;
          warnings.push(`تحديث دفعة من ${count} موظف لم ينجح كاملة (${message}) — تم تقسيمها وتحديد الصفوف المرفوضة.`);
        },
      });

      // C) Batch Insert Sheet Data (chunks of 250)
      // One-latest-per-(sheet, employee): re-filed rows supersede the same
      // employee's previous latest row in the same catalog sheet.
      // Rows whose employee never committed must not reach sheet_data: their
      // FK failure would otherwise kill a whole chunk of valid rows. Their old
      // latest rows must NOT be superseded either (nothing replaces them).
      const sheetDataFiltered = sheetDataToInsert.filter((r) => !failedEmpIds.has(r.employee_id as string));
      const empIdsBySheet = new Map<string, Set<string>>();
      sheetDataFiltered.forEach((r) => {
        const sid = r.sheet_id;
        const eid = r.employee_id;
        if (!sid || !eid) return;
        const set = empIdsBySheet.get(sid) || new Set<string>();
        set.add(eid);
        empIdsBySheet.set(sid, set);
      });
      for (const [sid, empSet] of Array.from(empIdsBySheet.entries())) {
        const ids = Array.from(empSet);
        // Same gateway: an UPDATE that drops a flag cannot be refused per row by a
        // constraint, but a chunk that fails on transport used to be lost with one
        // message. Split-retry recovers it, and a genuinely stuck id is named alone.
        await writeRowsInBatches({
          rows: ids,
          batchSize: 200,
          label: 'sheet_data.supersede',
          write: async (chunk) => {
            const { error: supErr } = await db
              .from('sheet_data')
              .update({ is_latest: false })
              .eq('sheet_id', sid)
              .eq('is_latest', true)
              .in('employee_id', chunk);
            return { error: supErr?.message ?? null };
          },
          onRowFailed: async (_id, message, refused) => {
            if (!refused) { unconfirmedRows++; warnings.push(`نتيجة غير مؤكدة على تحديث صفوف الورقة السابقة (${message}) — راجع اللقطة قبل الاعتماد عليها`); return; }
            errors.push(`Snapshot supersede error: ${message}`);
            processingFailures++;
          },
          onBatchFailed: (n, message) => warnings.push(`تحديث ${n} صف ورقة دفعة واحدة لم ينجح (${message}) — تم تقسيمها`),
        });
      }
      const counterAdjusted = new Set<string>();
      // The employee write already committed and was counted; a lost dependent row
      // (sheet_data, history) means the import for that employee did NOT fully
      // persist, so his count moves to skipped — counters stay committed-only, and
      // one employee is adjusted once however many of his dependent rows are lost.
      const noteLostRow = (employeeId: string | null | undefined) => {
        const eid = employeeId ?? '';
        if (eid && counterAdjusted.has(eid)) return;
        if (eid) counterAdjusted.add(eid);
        const kind = eid ? empKindById.get(eid) : undefined;
        if (kind === 'new') newEmployees--;
        else if (kind === 'update') updatedEmployees--;
        skippedRows++;
      };
      const noteSheetDataFailure = (r: SheetDataInsert, msg: string) => {
        const rn = empRowNumberById.get(r.employee_id as string);
        errors.push(`صف ${rn ?? '?'}: تعذّر حفظ صف الورقة (${msg}) — فُقد؛ يحتاج مراجعة`);
        processingFailures++;
        noteLostRow(r.employee_id as string);
      };
      await writeRowsInBatches({
        rows: sheetDataFiltered,
        batchSize: 250,
        label: 'sheet_data',
        write: async (chunk) => ({ error: (await db.from('sheet_data').insert(chunk)).error?.message ?? null }),
        onRowFailed: async (row, message, refused) => {
          if (!refused) { noteUnconfirmed({ source_row: empRowNumberById.get(row.employee_id as string) ?? null }, message, 'صف الورقة'); return; }
          noteSheetDataFailure(row, message);
        },
        onBatchFailed: (n, message) => warnings.push(`دفعة ${n} صف في لقطة الورقة فشلت كاملة (${message}) — تم تقسيمها وتحديد الصفوف الفاشلة`),
      });

      // D) Batch Insert History (chunks of 250)
      const historyFiltered = historyToInsert.filter((h) => !failedEmpIds.has(h.employee_id as string));
      await writeRowsInBatches({
        rows: historyFiltered,
        batchSize: 250,
        label: 'employee_history',
        write: async (chunk) => ({ error: (await db.from('employee_history').insert(chunk)).error?.message ?? null }),
        onRowFailed: async (row, message, refused) => {
          if (!refused) { noteUnconfirmed({ source_row: empRowNumberById.get(row.employee_id as string) ?? null }, message, 'سجل التاريخ'); return; }
          errors.push(`خطأ في حفظ سجل التاريخ: ${message}`);
          processingFailures++;
          // A lost history row counts like any other row of this import that did not
          // fully persist (Hassan, 2026-12-24): it moves to skipped, not to success.
          noteLostRow(row.employee_id as string);
        },
        onBatchFailed: (n, message) => warnings.push(`دفعة ${n} صف في سجل التاريخ فشلت كاملة (${message}) — تم تقسيمها`),
      });

      // E) Phase 1 Bridge Batches (Bridging the Two Worlds):
      // The account stamping happens above, before the month check, so both the check
      // and the write see the same account on every row. Nothing here rewrites it.
      // Incoming insurance has ONE write path in the database (migration 20261215000009):
      // upsert_incoming_batch() keys each row by its OPERATION (process_id, which does not
      // include the status), updates the current row of an existing operation, and writes a
      // status event only when the status really changes. Re-importing the same status writes
      // no event, and two people who share a code stay two operations.
      // The RPC keys every row by its operation, so re-sending a half that already
      // landed is an update, not a duplicate. A transport failure is therefore split
      // by the same gateway as every other write instead of losing its 150 rows
      // behind one message (Hassan, 2026-12-24). Per-row refusals the RPC reports
      // itself are recorded one by one, exactly as before.
      const incomingWrite = await writeRowsInBatches({
        rows: incomingBatch,
        batchSize: 150,
        label: 'incoming_insurance_records',
        write: async (chunk) => {
          const { data, error } = await rpc('upsert_incoming_batch', {
            p_import_id: importLogId,
            p_rows: chunk,
            p_source: 'import',
          });
          if (error) return { error: error.message, refused: true };
          const result = data as { errors?: { employee_name?: string; national_id?: string; error: string }[] } | null;
          const rowErrors = result?.errors ?? [];
          if (rowErrors.length > 0) {
            return { error: rowErrors.map((e) => `${e.employee_name || e.national_id || '—'}: ${e.error}`).join('; '), refused: true };
          }
          return { error: null };
        },
        onRowFailed: async (row, message, refused) => {
          if (!refused) { noteUnconfirmed(row, message, 'صف وارد التأمين'); return; }
          errors.push(`${rowLabel(row)}: تعذّر حفظ صف وارد التأمين (${message}) — لم يُستورد؛ يحتاج مراجعة`);
          processingFailures++;
          skippedRows++;
        },
        onBatchFailed: (n, message) => warnings.push(`دفعة ${n} صف وارد تأمين فشلت كاملة (${message}) — تم تقسيمها وتحديد الصفوف المرفوضة`),
      });
      void incomingWrite;
      const resignationWrite = await writeRowsInBatches({
        rows: resignationBatch,
        batchSize: 150,
        label: 'resignation_records',
        write: async (chunk) => ({ error: (await db.from('resignation_records').insert(chunk)).error?.message ?? null }),
        onRowFailed: async (row, message, refused) => {
          if (!refused) { noteUnconfirmed(row, message, 'الاستقالة'); return; }
          // The row has no id on it; the duplicate is on row_key — either
          // uq_resignation_one_per_event_per_account (account_id IS NOT NULL) or
          // uq_resignation_one_per_event_unattributed (account_id IS NULL).
          // Rebuild the key the DB generated:
          //   COALESCE(person_id::text, 'nid:' || national_id, 'nm:' || code || '|' || name, 'row:' || id)
          //   || '|' || resignation_date || '|' || last_working_day
          //   || '|' || resignation_type || '|' || supply_date
          // The row carries no id and no person_id at insert time; the key the DB computes
          // uses 'nid:' when national_id is present, else 'nm:' + code + name. If both are
          // empty the DB falls back to 'row:' || id — that key cannot be reproduced here,
          // and the row is reported as refused with the database's own words.
          if (/duplicate key|unique constraint/i.test(message)) {
            const nid = row.national_id ? String(row.national_id).replace(/\D/g, '') : '';
            const code = row.employee_code ? String(row.employee_code) : '';
            const name = row.employee_name ? String(row.employee_name) : '';
            const identity = nid
              ? `nid:${nid}`
              : (code || name)
                ? `nm:${code}|${name}`
                : null;
            if (identity) {
              const rowKey = [
                identity,
                row.resignation_date ?? '',
                row.last_working_day ?? '',
                row.resignation_type ?? '',
                row.supply_date ?? '',
              ].join('|');
              // The account: the row's own (set by resignationBatch.push), else the
              // import's account. The unique index is on (account_id, row_key) when the
              // account is not null, and on (row_key) alone when it is null.
              const acc = (row as { account_id?: number | null }).account_id ?? accountId ?? null;
              let q = db.from('resignation_records').select('id').eq('row_key', rowKey);
              if (acc !== null) q = q.eq('account_id', acc);
              else q = q.is('account_id', null);
              const { data: existing } = await q.maybeSingle();
              if (existing) {
                // The row is there — an echo of a write whose answer was lost.
                return;
              }
            }
          }
          errors.push(`${rowLabel(row)}: تعذّر حفظ الاستقالة (${message}) — لم يُستورد؛ يحتاج مراجعة`);
          processingFailures++;
          skippedRows++;
          // Same trail as payroll and insurance: a refused row goes to the review
          // queue with its own line and the database's own words.
          await recordConflict('import_unmatched_person', {
            row_number: (row as { source_row?: number | null }).source_row ?? null,
            national_id: row.national_id ?? null,
            employee_name: row.employee_name ?? null,
            reason: `تعذّر حفظ الاستقالة: ${message}`,
            action_required: 'الصف لم يُكتب في الاستقالات — راجع سبب رفض قاعدة البيانات ثم أعد رفع الصف',
          });
        },
        onBatchFailed: (n, message) => warnings.push(`دفعة ${n} صف استقالات فشلت كاملة (${message}) — تم تقسيمها وتحديد الصفوف المرفوضة`),
      });
      /**
       * Write one monthly table. In a real run the rows go through import_month_atomic
       * when the group has a resolved account (locks, checks and inserts inside one
       * transaction, 20261224000005); rows whose account is null are refused here with
       * the trigger's own words (aa_require_account, 20261128000013). In a dry run the
       * RPC is never called: the dry-run client answers every rpc with { data: null,
       * error: null } (lib/dryRunClient.ts lines 70-73), so a null result there is the
       * dry-run signature, not a lost answer. A dry run counts the rows it would write
       * through the gateway (writeRowsInBatches → db.from(table).insert), which is the
       * same path the tally records as 'insert'.
       */
      const runMonthGroups = async (
        table: 'monthly_payroll_records' | 'monthly_insurance_records',
        rows: PayrollInsertRow[] | InsuranceInsertRow[],
        label: 'صف المرتب الشهري' | 'صف التأمينات الشهري',
      ): Promise<{ written: number; refused: number; unconfirmed: number }> => {
        const isDryRun = Boolean(options.dryRun);
        let written = 0;
        let refused = 0;
        const unconfirmed = 0;
        const groups = groupByMonth(rows);

        // In a dry run every group goes through the gateway: nothing is written, the
        // tally counts the rows as 'insert', and no row is reported as unconfirmed
        // (a dry run has no verdict to lose).
        if (isDryRun) {
          const gw = await writeRowsInBatches({
            rows,
            batchSize: 150,
            label,
            write: async (chunk) => ({ error: (await db.from(table).insert(chunk)).error?.message ?? null }),
            onRowFailed: async (row, message, refusedFlag) => {
              if (!refusedFlag) { noteUnconfirmed(row, message, label); return; }
              errors.push(`${rowLabel(row)}: تعذّر حفظ ${label} (${message}) — لم يُستورد؛ يحتاج مراجعة`);
              processingFailures++;
              skippedRows++;
            },
            onBatchFailed: (n, message) => warnings.push(`دفعة ${n} صف ${label} فشلت كاملة (${message}) — تم تقسيمها`),
          });
          return { written: gw.written, refused: gw.failed, unconfirmed: gw.unconfirmed };
        }

        // Real run: one atomic month per (account, year, month) group.
        for (const g of groups.values()) {
          if (g.accountId === null) {
            // No account on the row: the DB trigger aa_require_account (20261128000013)
            // raises 23502. Refuse with the same words; the row never reaches the insert.
            for (const r of g.rows) {
              errors.push(`${rowLabel(r)}: الصف الشهري لا يمكن حفظه بدون حساب (الشركة) — اختر الحساب قبل الرفع`);
              processingFailures++;
              skippedRows++;
            }
            refused += g.rows.length;
            continue;
          }
          const { data, error } = await rpc('import_month_atomic', {
            p_table: table,
            p_import_id: importLogId,
            p_rows: g.rows,
            p_account: g.accountId,
            p_year: g.year,
            p_month: g.month,
          });
          if (error) {
            // Transport failure: the RPC never gave a verdict. Do NOT resend the group
            // through the gateway: the atomic insert may have landed. Count unconfirmed.
            for (const r of g.rows) {
              monthlyUnconfirmedRows++;
              noteUnconfirmed(r, error.message, label);
            }
            continue;
          }
          const result = data as {
            status: 'ok' | 'month_exists';
            inserted?: number;
            refused?: Array<{ source_row?: string | number | null; national_id?: string | null; employee_name?: string | null; error: string }>;
          } | null;
          if (!result) {
            // In a real run a null result with no error is the absence of a verdict.
            for (const r of g.rows) {
              monthlyUnconfirmedRows++;
              noteUnconfirmed(r, 'import_month_atomic returned no data', label);
            }
            continue;
          }
          if (result.status === 'month_exists') {
            const accLabel = (g.accountId !== null && accountCodeById.get(g.accountId)) || companyAccount;
            errors.push(
              `شهر ${g.month}/${g.year} موجود بالفعل — حساب ${accLabel}: امسح الشهر الأول قبل الرفع. لم يُكتب أي صف في هذه الدفعة.`
            );
            processingFailures++;
            skippedRows += g.rows.length;
            refused += g.rows.length;
            continue;
          }
          // status === 'ok'
          written += result.inserted ?? 0;
          for (const r of result.refused ?? []) {
            refused += 1;
            const rn = r.source_row ?? '?';
            errors.push(`صف ${rn}: تعذّر حفظ ${label} (${r.error}) — لم يُستورد؛ يحتاج مراجعة`);
            processingFailures++;
            skippedRows++;
            await recordConflict('import_unmatched_person', {
              row_number: r.source_row ?? null,
              national_id: r.national_id ?? null,
              employee_name: r.employee_name ?? null,
              reason: `تعذّر حفظ ${label}: ${r.error}`,
              action_required: 'الصف لم يُكتب في الشهر — راجع سبب رفض قاعدة البيانات ثم أعد رفع الصف',
            });
          }
        }
        return { written, refused, unconfirmed };
      };

      const payrollAgg = await runMonthGroups('monthly_payroll_records', payrollBatch, 'صف المرتب الشهري');
      const insuranceAgg = await runMonthGroups('monthly_insurance_records', insuranceBatch, 'صف التأمينات الشهري');
      monthlyRowsWritten += payrollAgg.written + insuranceAgg.written;
      monthlyRowsRefused += payrollAgg.refused + insuranceAgg.refused;
      void resignationWrite;

      // C2) Per-worksheet snapshot semantics (user-approved 2026-11-25 12:05):
      // a re-upload of THIS worksheet for THIS account is a new snapshot of
      // that source. Rows whose employee is absent from the new file stop
      // being latest (this source's contribution is recomputed away by the
      // zz_sheet_data_contribution_removed trigger); rows for employees who
      // ARE in the file keep their history, so a blank cell still never
      // erases (newest non-blank wins within the source). A worksheet that
      // is simply not part of this upload is untouched. When the account is
      // unresolved (accountId null) the flip is skipped rather than guessed.
      // FAIL CLOSED: never prune on a partial/failed/empty sync. A prune is
      // only a verified full snapshot of this (worksheet, account).
      // A windowed run only saw its own rows. Before deciding what is absent from
      // the file, the last window collects the whole sheet's employee set from the
      // file itself (matching only, no writes) so the prune never treats an earlier
      // window's people as gone.
      if (windowed && isLastWindow && currentSheetId && accountId !== null && mapping.national_id !== undefined) {
        const nidCol = mapping.national_id;
        for (let i = 0; i < dataRows.length; i++) {
          const cell = (dataRows[i] as unknown[])[nidCol];
          const nid = cell === null || cell === undefined ? '' : String(cell).trim();
          if (!/^\d{14}$/.test(nid)) continue;
          const emp = byNatIdMap.get(nid);
          if (!emp) continue;
          const sid = String(currentSheetId);
          const set = empIdsBySheet.get(sid) || new Set<string>();
          set.add(emp.id);
          empIdsBySheet.set(sid, set);
        }
      }

      if (isLastWindow && currentSheetId && accountId !== null && processingFailures === 0 && nonEmptyRows > 0 && !incompleteMapping && crossAccountConflicts.length === 0) {
        // Per-source-worksheet prune across row accounts. Source identity is
        // the (OPERATOR account, worksheet name) stream, grounded in
        // import_logs.account_id (user-confirmed 2026-11-25: one workbook per
        // company, stable worksheet names, re-uploaded as-is). Each account's
        // catalog for this worksheet name flips only rows that (a) belong to
        // that account's absent employees AND (b) were written by THIS
        // stream's imports. Rows routed here from another company's workbook,
        // or with no import linkage, are never touched (fail closed).
        const { data: streamLogs } = await db
          .from('import_logs')
          .select('id')
          .eq('account_id', accountId);
        const streamLogIds = (streamLogs || []).map((l) => l.id as string);
        const { data: nameSheets } = await db
          .from('dynamic_sheets')
          .select('id, account_id')
          .eq('sheet_name', sheetName)
          .not('account_id', 'is', null);
        for (const cat of (nameSheets || []) as Array<{ id: string; account_id: number }>) {
          const acct = cat.account_id;
          const acctSheetId = cat.id;
          const importedEmpIds = empIdsBySheet.get(acctSheetId) || new Set<string>();
          let accEmps: Array<{ id: string }>;
          try {
            // Paged: a plain select returns at most 1000 rows, which would
            // make most of the account look "present" and skip the snapshot.
            accEmps = await fetchAllRows<{ id: string }>((from, to) =>
              db.from('employees_master').select('id').eq('account_id', acct).order('id').range(from, to) as unknown as PromiseLike<{ data: Array<{ id: string }> | null; error: { message: string } | null }>
            );
          } catch (accErr) {
            warnings.push(`تعذر تحديد موظفي الشركة لتطبيق لقطة الورقة: ${accErr instanceof Error ? accErr.message : String(accErr)}`);
            continue;
          }
          const staleEmpIds = (accEmps || [])
            .map((e) => e.id as string)
            .filter((id) => !importedEmpIds.has(id));
          // Stream scoping only when the stream has logged imports; with no
          // logs there is nothing this stream could have written.
          if (streamLogIds.length > 0) {
            await writeRowsInBatches({
              rows: staleEmpIds,
              batchSize: 200,
              label: 'sheet_data.flip',
              write: async (chunk) => {
                const { error: flipErr } = await db
                  .from('sheet_data')
                  .update({ is_latest: false })
                  .eq('sheet_id', acctSheetId)
                  .eq('is_latest', true)
                  .in('employee_id', chunk)
                  .in('import_id', streamLogIds);
                return { error: flipErr?.message ?? null };
              },
              onRowFailed: async (_id, message, refused) => {
                if (!refused) { unconfirmedRows++; warnings.push(`نتيجة غير مؤكدة على إخفاء صفوف الورقة القديمة (${message}) — راجع اللقطة قبل الاعتماد عليها`); return; }
                errors.push(`Snapshot flip error: ${message}`);
              },
              onBatchFailed: (n, message) => warnings.push(`تحديث ${n} صف ورقة دفعة واحدة لم ينجح (${message}) — تم تقسيمها`),
            });
          }
        }
      } else if (currentSheetId && accountId === null) {
        warnings.push('تعذر تحديد الشركة بدقة — تم الاحتفاظ بلقطة الورقة السابقة دون حذف أي صفوف قديمة.');
      } else if (currentSheetId && processingFailures === 0 && nonEmptyRows > 0 && incompleteMapping) {
        // (warning already pushed above — keep this branch so no generic
        // message contradicts it)
      } else if (currentSheetId && crossAccountConflicts.length > 0) {
        // Blocked cross-account rows mean this import is NOT a verified full
        // snapshot of the sheet: never prune old rows on a partial sync.
        warnings.push(`${crossAccountConflicts.length} صف/صفوف محجوبة لتعارض الشركة — الاستيراد جزئي لهذه الورقة، ولم تُعتبر لقطة كاملة (لم تُحذف أي صفوف قديمة).`);
      } else if (currentSheetId && processingFailures > 0) {
        warnings.push(`المزامنة لم تكتمل: ${processingFailures} صف/عملية فشلت — تم الاحتفاظ بلقطة الورقة السابقة دون حذف أي صفوف قديمة، وراجع الأخطاء أعلاه.`);
      } else if (currentSheetId && nonEmptyRows === 0) {
        warnings.push('الورقة بدون صفوف بيانات فعلية — لم تُعتبر لقطة حذف؛ اللقطة السابقة محفوظة كما هي. حذف بيانات ورقة كاملة يحتاج تأكيدًا صريحًا.');
      }

      // 9. Update sheet statistics
      if (currentSheetId && isLastWindow) {
        await db
          .from('dynamic_sheets')
          .update({
            last_import_date: new Date().toISOString(),
            total_records_imported: (sheetDef?.total_records_imported || 0) + dataRows.length,
          })
          .eq('id', currentSheetId);
      }

      if (crossAccountConflicts.length > 0) {
        warnings.push(
          `${crossAccountConflicts.length} صف/صفوف تطابق موظفين مسجلين بـ الشركة آخر — لم يُعد إسنادهم تلقائيًا ولم تتغير بياناتهم؛ نقل الموظف بين الحسابات يتم فقط بقرار مراجعة صريح منك.`
        );
      }

      if (unconfirmedRows > 0) {
        warnings.push(
          `${unconfirmedRows} صف/صفوف لم تصل نتيجة مؤكدة على كتابتها (انقطاع أو مهلة) — مش محسوبة مرفوضة؛ راجعها قبل إعادة الرفع حتى لا تتكرر.`
        );
      }
      const outcome = tabOutcome(windowed ? workRows.length : dataRows.length, skippedRows);
      // The tab's own final state. A run that dies before this line stays 'running',
      // so an interrupted import never reads as completed (تقييم a2085df، البند ٤).
      // A dry run writes nothing and has no verdict: its log stays 'pending' — not
      // 'completed' (a preview is not an import), not 'running' (it has finished),
      // not 'stopped' (it did not stop on a gate). The notes say so in words.
      const finalStatus = options.dryRun
        ? 'pending'
        : outcome.success && skippedRows === 0 ? 'completed'
        : outcome.partial ? 'partial'
        : !outcome.success ? 'failed'
        : 'completed';
      if (isLastWindow) {
        await db.from('import_logs').update({ status: finalStatus }).eq('id', importLogId);
      }
      if (ignoredRows > 0) {
        warnings.push(
          `اتجاهل ${ignoredRows} صف مش صف موظف (قائمة أكواد ملزوقة تحت الجدول أو سطر الإجمالى) — مش محسوب في القراءة ولا في المراجعة`
        );
      }
      return {
        success: outcome.success,
        imported_rows: outcome.imported_rows,
        partial: outcome.partial,
        total_rows: dataRows.length,
        window: windowed ? { start: winStart, end: winEnd, done: isLastWindow } : undefined,
        new_employees: newEmployees,
        updated_employees: updatedEmployees,
        skipped_rows: skippedRows,
        monthly_rows_written: monthlyRowsWritten,
        monthly_rows_refused: monthlyRowsRefused,
        monthly_rows_unconfirmed: monthlyUnconfirmedRows,
        blank_rows: blankRows,
        errors: errors,
        warnings: warnings.length ? warnings : undefined,
        import_id: importLogId,
        cross_account_conflicts: crossAccountConflicts.length ? crossAccountConflicts : undefined,
        conflicts_written: conflictsWritten,
        incoming_sample: options.dryRun
          ? incomingBatch.slice(0, 3).map((r) => ({
              form_type: (r.form_type as string) ?? null,
              insurance_status: (r.insurance_status as string) ?? null,
              national_id: (r.national_id as string) ?? null,
              employee_name: (r.employee_name as string) ?? null,
            }))
          : undefined,
      };
    } catch (error) {
      return {
        success: false,
        total_rows: 0,
        new_employees: 0,
        updated_employees: 0,
        skipped_rows: 0,
        errors: [error instanceof Error ? error.message : 'Unknown error'],
        import_id: importLogId,
      };
    }
  }

/**
 * Import multiple sheets from Excel file
 */
export async function importMultiSheetExcel(
    companyAccount: string,
    workbook: XLSX.WorkBook,
    selectedSheets: string[],
    fileName: string,
    accountId?: number | null,
    accountOverrides?: Map<string, number>,
    options: ImportRunOptions = {}
  ): Promise<Record<string, ImportResult>> {
    const results: Record<string, ImportResult> = {};
    const db = options.db ?? supabaseService;

    // Create import log. The log records what the operator DECLARED (source type,
    // period, sheet) so the audit trail names the real source instead of a generic
    // "multi_sheet_import" that cannot be matched back to a month.
    const { data: importLog, error: logError } = await db
      .from('import_logs')
      .insert({
        source_type: options.sourceType ?? 'multi_sheet_import',
        file_name: fileName,
        account_id: accountId ?? null,
        sheet_name: selectedSheets.length === 1 ? selectedSheets[0] : null,
        period_year: options.periodYear ?? null,
        period_month: options.periodMonth ?? null,
        status: 'pending',
        notes: `Multi-sheet import for ${companyAccount}: ${selectedSheets.join(', ')}`,
      })
      .select('id')
      .single();

    if (logError || !importLog) {
      throw new Error('Failed to create import log');
    }

    // Import each selected sheet
    for (const [tabIndex, sheetName] of selectedSheets.entries()) {
      options.onTab?.({ phase: 'start', tab: sheetName, index: tabIndex, total: selectedSheets.length });
      // The tally is shared by the whole run (the dry client writes into it), so
      // each tab's own numbers are the difference it made.
      const before = options.tally ? snapshotTally(options.tally) : null;
      results[sheetName] = await importSheet(companyAccount, sheetName, workbook, importLog.id, accountId ?? null, accountOverrides, {
        ...options,
        db,
      });
      if (options.dryRun && options.tally) {
        results[sheetName].write_tally = diffTally(before ?? {}, options.tally);
      }
      options.onTab?.({ phase: 'done', tab: sheetName, index: tabIndex, total: selectedSheets.length, rows_read: results[sheetName].total_rows });
    }

    // Update import log with summary
    const totalNew = Object.values(results).reduce((sum, r) => sum + r.new_employees, 0);
    const totalUpdated = Object.values(results).reduce((sum, r) => sum + r.updated_employees, 0);
    const totalSkipped = Object.values(results).reduce((sum, r) => sum + r.skipped_rows, 0);
    const totalRead = Object.values(results).reduce((sum, r) => sum + r.total_rows, 0);
    // The month tables are what an insurance/payroll file is FOR: the log says how many
    // of those rows actually landed, not only how many employee records were touched
    // (Hassan, 2026-12-24). Absent on tabs that carry no monthly rows.
    const totalMonthlyRows = Object.values(results).reduce((sum, r) => sum + (r.monthly_rows_written ?? 0), 0);
    // What the month tables REFUSED is part of the same record: a tab whose month rows
    // were refused must not read as a clean import in the log (Hassan, 2026-12-24).
    const totalMonthlyRefused = Object.values(results).reduce((sum, r) => sum + (r.monthly_rows_refused ?? 0), 0);
    const totalMonthlyUnconfirmed = Object.values(results).reduce((sum, r) => sum + (r.monthly_rows_unconfirmed ?? 0), 0);

    await db
      .from('import_logs')
      .update({
        total_rows_read: totalRead,
        rows_accepted: totalNew + totalUpdated,
        rows_rejected: totalSkipped,
        notes: (options.dryRun
          ? `dry-run: ${selectedSheets.length} sheets, ${totalRead} rows read, ${totalNew + totalUpdated} would be written, ${totalSkipped} would be skipped`
          : `Imported ${selectedSheets.length} sheets: ${totalNew} new, ${totalUpdated} updated, ${totalSkipped} skipped`)
        + (totalMonthlyRows > 0 ? (options.dryRun ? ` · صفوف شهر هتتكتب: ${totalMonthlyRows}` : ` · صفوف الشهر المكتوبة: ${totalMonthlyRows}`) : '')
        + (totalMonthlyRefused > 0 ? ` · صفوف شهر مرفوضة: ${totalMonthlyRefused}` : '')
        + (totalMonthlyUnconfirmed > 0 ? ` · صفوف شهر غير مؤكدة: ${totalMonthlyUnconfirmed}` : ''),
      })
      .eq('id', importLog.id);

    // Invalidate reports cache immediately so reports reflect new data in real-time
    try {
      invalidateReportsCache();
    } catch {
      // ignore
    }

    // Run conflict detection after import (non-blocking — fires and forgets)
    // The Postgres function detect_all_field_conflicts() scans all employees
    // and inserts into field_conflicts for any field-level mismatch.
    (db.rpc('detect_all_field_conflicts') as unknown as Promise<unknown>).then(() => {
      console.log('[smartImport] Conflict detection complete after import');
    }).catch((e: unknown) => {
      console.warn('[smartImport] Conflict detection failed (non-critical):', e);
    });

    return results;
  }
