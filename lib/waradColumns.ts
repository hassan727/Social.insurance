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

export interface WaradColumn {
  /** the stored column, or `raw:<header>` for a column the import kept only in raw_data */
  key: string;
  label: string;
}

export const WARAD_COLUMNS: readonly WaradColumn[] = [
  { key: 'employee_code', label: 'الكود' },
  { key: 'employee_name', label: 'الاسم' },
  { key: 'national_id', label: 'الرقم القومى' },
  { key: 'job_title', label: 'الوظيفه' },
  { key: 'status', label: 'الحاله' },
  { key: 'company_account', label: 'الشركه' },
  { key: 'insurance_number', label: 'الرقم التاميني' },
  { key: 'insurance_status', label: 'الحاله التامينية' },
  { key: 'termination_reason', label: 'سبب الانتهاء' },
  { key: 'form_type', label: 'نوع الاستماره' },
  { key: 'insurance_job_title', label: 'الوظيفه في التامينات' },
  { key: 'subscription_start_date', label: 'تاريخ بدايه الاشتراك' },
  { key: 'subscription_end_date', label: 'تاريخ نهاية الاشتراك' },
  { key: 'supply_method', label: 'طريقه التوريد' },
  { key: 'crm_number', label: 'رقم ال CRM' },
  { key: 'record_date', label: 'التاريخ' },
  { key: 'note', label: 'note' },
  { key: 'raw:المصدر', label: 'المصدر' },
  { key: 'raw:ملاحظة', label: 'ملاحظة' },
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
