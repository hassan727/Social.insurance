/**
 * أرقام وارد التأمين — the columns of his own row, in the order the sheet has
 * them, exactly as the sheet writes them.
 *
 * Hassan, 2026-12-16: «أعمدة تاب أرقام وارد التامين (١٩ عمود) تتعرض على الكارت
 * زي ما هي بالحرف، والفاضي --. القيم تواريخ/نصوص تتعرض كما هي من غير تحويل.»
 *
 * So this list is the contract: the card prints these nineteen and nothing is
 * added, renamed or reformatted. A date keeps the text the sheet stored.
 */

import { sheetDateOrderOf, type DateOrder } from './sheetCellText';

export interface WaradColumn {
  /** the stored column, or `raw:<header>` for a column the import kept only in raw_data */
  key: string;
  label: string;
  /** how the sheet itself spells this header, for the exact copy of the tab */
  headers?: string[];
}

export const WARAD_COLUMNS: readonly WaradColumn[] = [
  { key: 'employee_code', label: 'الكود', headers: ['الكود', 'كود'] },
  { key: 'employee_name', label: 'الاسم', headers: ['الاسم', 'اسم الموظف'] },
  { key: 'national_id', label: 'الرقم القومى', headers: ['الرقم القومى', 'الرقم القومي', 'القومي', 'القومى'] },
  { key: 'job_title', label: 'الوظيفه', headers: ['الوظيفه', 'الوظيفة'] },
  { key: 'status', label: 'الحاله', headers: ['الحاله', 'الحالة'] },
  { key: 'company_account', label: 'الشركه', headers: ['الشركه', 'الشركة'] },
  { key: 'insurance_number', label: 'الرقم التاميني', headers: ['الرقم التاميني', 'الرقم التأميني', 'الرقم التامينى', 'الرقم التأمينى'] },
  { key: 'insurance_status', label: 'الحاله التامينية', headers: ['الحاله التامينية', 'الحالة التأمينية', 'الحاله التامينيه'] },
  { key: 'termination_reason', label: 'سبب الانتهاء', headers: ['سبب الانتهاء'] },
  { key: 'form_type', label: 'نوع الاستماره', headers: ['نوع الاستماره', 'نوع الاستمارة'] },
  { key: 'insurance_job_title', label: 'الوظيفه في التامينات', headers: ['الوظيفه في التامينات', 'الوظيفة في التأمينات'] },
  { key: 'subscription_start_date', label: 'تاريخ بدايه الاشتراك', headers: ['تاريخ بدايه الاشتراك', 'تاريخ بداية الاشتراك'] },
  { key: 'subscription_end_date', label: 'تاريخ نهاية الاشتراك', headers: ['تاريخ نهاية الاشتراك', 'تاريخ نهايه الاشتراك'] },
  { key: 'supply_method', label: 'طريقه التوريد', headers: ['طريقه التوريد', 'طريقة التوريد'] },
  { key: 'crm_number', label: 'رقم ال CRM', headers: ['رقم ال CRM', 'رقم CRM'] },
  { key: 'record_date', label: 'التاريخ', headers: ['التاريخ'] },
  { key: 'note', label: 'note', headers: ['note', 'NOTE', 'ملاحظة', 'ملاحظات'] },
  { key: 'raw:المصدر', label: 'المصدر', headers: ['المصدر'] },
  { key: 'raw:ملاحظة', label: 'ملاحظة', headers: ['ملاحظة'] },
] as const;

/** The cell a column shows, as stored: no conversion, no trimming of dates. */
export function waradValueOf(row: Record<string, unknown> | null | undefined, key: string): unknown {
  if (!row) return null;
  if (key.startsWith('raw:')) {
    const raw = row.raw_data as Record<string, unknown> | null | undefined;
    return raw ? raw[key.slice(4)] : null;
  }
  return row[key];
}

/**
 * One cell as the sheet writes it: the sheet's own text the importer saved in
 * raw_data first, then the exact copy of the tab, then the stored column. A date the importer stored as a calendar day (2026-12-03) shows
 * as the sheet's own text («12/3/2026») when the exact copy carries it, and as the
 * stored text otherwise — never reformatted (Hassan, 2026-12-16).
 */
export function waradDisplayValue(
  row: Record<string, unknown> | null | undefined,
  cells: Record<string, string> | null | undefined,
  col: WaradColumn
): unknown {
  const raw = (row?.raw_data ?? null) as Record<string, unknown> | null;
  for (const h of col.headers ?? [col.label]) {
    const v = raw?.[h];
    if (v !== undefined && v !== null && String(v).trim() !== '') return v;
  }
  for (const h of col.headers ?? [col.label]) {
    const v = cells?.[h];
    if (v !== undefined && String(v).trim() !== '') return v;
  }
  return waradValueOf(row, col.key);
}

/**
 * س١ as the card prints it, and where that value came from.
 *
 * A hand edit wins (it is the user's own correction). After it the sheet's own
 * text wins over the value-source layer, because that layer can hold the same date
 * as a stored calendar day (2026-12-03) while the row in the tab writes 12/3/2026
 * (Hassan, 2026-12-16: a date from a sheet is shown as the sheet writes it).
 */
export function recordedS1Value(parts: {
  manual?: unknown;
  waradText?: unknown;
  stored?: unknown;
}): { value: string; source: 'manual' | 'warad' | 'stored' | 'none' } {
  const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
  const manual = text(parts.manual);
  if (manual) return { value: manual, source: 'manual' };
  const warad = text(parts.waradText);
  if (warad) return { value: warad, source: 'warad' };
  const stored = text(parts.stored);
  if (stored) return { value: stored, source: 'stored' };
  return { value: '', source: 'none' };
}

/**
 * Which number comes first in this cell, from the format the import saved with the
 * text. Null when the sheet does not say, and then no label is printed.
 */
export function waradDateOrder(
  row: Record<string, unknown> | null | undefined,
  col: WaradColumn
): DateOrder | null {
  return sheetDateOrderOf(row, col.headers ?? [col.label]);
}
