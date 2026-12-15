// Review flags for a search result. Computed from live data at search time, so a flag disappears
// by itself once the source data is fixed. Nothing here links, merges or changes any record.

const WEIGHTS = [2, 7, 6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2];

/** Facts about a stored national ID: null when it is fine, otherwise a plain Arabic reason. */
export function nidProblem(nid: string | null | undefined): string | null {
  const v = String(nid ?? '').trim();
  if (!v) return null; // an empty NID is reported by the payroll side, not here
  if (!/^[0-9]{14}$/.test(v)) return 'الرقم القومي المسجل ليس 14 رقماً';
  const sum = WEIGHTS.reduce((s, w, i) => s + w * Number(v[i]), 0);
  const check = (11 - (sum % 11)) % 10;
  if (check !== Number(v[13])) return 'الرقم القومي المسجل لا يطابق رقم التحقق';
  return null;
}

const NOTE_TEXT: Record<string, string> = {
  hold_not_in_master_by_code: 'الرقم الوظيفي غير موجود في سجل الموظفين',
  hold_no_valid_nid: 'لا يوجد رقم قومي صالح في المصدر',
  hold_perf_not_in_any_transfer_tab: 'الرقم الوظيفي غير موجود في أي تبويب تحويل',
  hold_code_repeated_in_sheet: 'الرقم الوظيفي مكرر في الشيت',
  hold_transfer_vs_master: 'بيانات التحويل تخالف سجل الموظفين',
  hold_name_differs: 'الاسم يختلف بين المصدرين',
};

/** Reason text for a payroll row that is on hold for review. */
export function holdReason(note: string | null | undefined): string {
  const n = String(note ?? '').trim();
  return NOTE_TEXT[n] || (n ? `محجوز للمراجعة (${n})` : 'محجوز للمراجعة');
}
