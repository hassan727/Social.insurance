/**
 * Who a row is about: its code, its national ID and its name, read from the file.
 *
 * The importer used to look for a code under three spellings it knew by heart
 * («الكود», «كود», «رقم الموظف»). A payroll file whose column is called «رقم الاداء
 * الجديد» therefore arrived with no code at all: every row was created without one, the
 * master never learned anybody's performance code, and the month whose file has no
 * national-ID column (May 2026) had nothing left to match on.
 *
 * The spelling is not decided here any more. lib/columnDictionary.ts binds the header row
 * against the dictionary learned from the uploaded sheets, and this module only reads the
 * three fields from the columns that binding named. A header the dictionary could not place
 * is not guessed at: the row simply has no value for that field, and the import reports it.
 */

import type { HeaderBinding } from './columnDictionary';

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
 * @param rowData   the row as the importer built it (its own field keys, when the sheet is registered)
 * @param bindings  the header bindings from the column dictionary (index -> field)
 * @param cells     the row's own cells, in header order
 */
export function readRowIdentity(
  rowData: Record<string, unknown> | null | undefined,
  bindings: HeaderBinding[] | null | undefined,
  cells: unknown[] | null | undefined
): RowIdentity {
  const row = Array.isArray(cells) ? cells : [];
  const columnOf = new Map<string, number>();
  for (const b of bindings ?? []) {
    if (b.field && !columnOf.has(b.field)) columnOf.set(b.field, b.index);
  }
  // A registered sheet already carries the field under its own key: that value is the value.
  const direct = (field: string): string | null => {
    const v = text(rowData?.[field]);
    if (v !== null) return v;
    const index = columnOf.get(field);
    return index === undefined ? null : text(row[index]);
  };

  return {
    code: direct('employee_code'),
    nationalId: direct('national_id'),
    name: direct('employee_name'),
  };
}
