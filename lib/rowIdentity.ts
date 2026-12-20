/**
 * Who a row is about: its code, its national ID and its name, read from the file.
 *
 * The importer used to look for a code under three spellings it knew by heart
 * («الكود», «كود», «رقم الموظف»). A payroll file whose column is called «رقم الاداء
 * الجديد» therefore arrived with no code at all: every row was created without one, the
 * master never learned anybody's performance code, and the month whose file has no
 * national-ID column (May 2026) had nothing left to match on.
 *
 * The known spellings already live in one place — the synonym table in
 * lib/importMapping.ts, which the one-shot import uses for its preview. This module reads
 * the three identity fields through that same table, so a file's column is understood by
 * its name whatever the file calls it, and there is no second list to keep in step.
 *
 * It reads the row the way the sheet actually is: the raw header row and the raw cells
 * first (so a column the registered mapping never claimed is still visible), then the
 * values the importer already formatted, which win.
 */

import { readFieldValue } from './importMapping';

export interface RowIdentity {
  /** the performance code as the file wrote it, or null */
  code: string | null;
  /** the national ID as the file wrote it, or null */
  nationalId: string | null;
  /** the employee name as the file wrote it, or null */
  name: string | null;
}

const text = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};

/**
 * One row of a sheet -> the three fields identity is decided on.
 *
 * @param rowData   the row as the importer built it (mapped field keys and/or header names)
 * @param headers   the sheet's header row, as read
 * @param cells     the row's own cells, in header order
 */
export function readRowIdentity(
  rowData: Record<string, unknown> | null | undefined,
  headers: unknown[] | null | undefined,
  cells: unknown[] | null | undefined
): RowIdentity {
  // Header-named cells first; the importer's own values are laid on top so a formatted
  // value is what the decision sees.
  const view: Record<string, unknown> = {};
  const head = Array.isArray(headers) ? headers : [];
  const row = Array.isArray(cells) ? cells : [];
  head.forEach((h, i) => {
    const key = String(h ?? '').trim();
    if (!key) return;
    if (!(key in view)) view[key] = row[i];
  });
  for (const [k, v] of Object.entries(rowData ?? {})) view[k] = v;

  // A value the importer already put under the field's own key is the value to use; the
  // synonym read is what finds a column the mapping never claimed.
  const direct = (field: 'employee_code' | 'national_id' | 'employee_name') => text(rowData?.[field]);
  return {
    code: direct('employee_code') ?? text(readFieldValue(view, 'employee_code')),
    nationalId: direct('national_id') ?? text(readFieldValue(view, 'national_id')),
    name: direct('employee_name') ?? text(readFieldValue(view, 'employee_name')),
  };
}
