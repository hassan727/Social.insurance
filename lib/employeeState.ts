// One state per employee. Resignation wins over everything else.
export type EmployeeStateKey = 'resigned' | 'uninsured' | 'insured' | 'unknown';
export interface EmployeeState {
  key: EmployeeStateKey;
  label: string;
  tone: 'danger' | 'warn' | 'success' | 'neutral';
}

const NEG = /غير|ملغ|منته|not|inactive|no\b/i;

export function insuredFromText(v?: string | null): boolean | null {
  const s = (v || '').trim();
  if (!s || s === '—') return null;
  if (NEG.test(s)) return false;
  if (/مؤمن|active|مشترك|نشط|مستمر/i.test(s)) return true;
  return null;
}

export function resolveEmployeeState(input: {
  resigned?: boolean | null;
  insuranceStatus?: string | null;
  hasInsuranceNumber?: boolean | null;
  inInsurance?: boolean | null;
}): EmployeeState {
  if (input.resigned) return { key: 'resigned', label: 'استقالة', tone: 'danger' };
  const t = insuredFromText(input.insuranceStatus);
  const insured = t ?? (input.inInsurance === true || input.hasInsuranceNumber === true ? true : input.inInsurance === false ? false : null);
  if (insured === true) return { key: 'insured', label: 'مؤمن عليه', tone: 'success' };
  if (insured === false) return { key: 'uninsured', label: 'غير مؤمن عليه', tone: 'warn' };
  return { key: 'unknown', label: '—', tone: 'neutral' };
}

export const stateColors: Record<EmployeeState['tone'], { fg: string; bg: string; border: string }> = {
  danger: { fg: 'var(--danger)', bg: 'rgba(244,63,94,0.15)', border: 'rgba(244,63,94,0.5)' },
  warn: { fg: 'var(--warn)', bg: 'rgba(251,191,36,0.15)', border: 'rgba(251,191,36,0.5)' },
  success: { fg: 'var(--success)', bg: 'rgba(16,185,129,0.13)', border: 'rgba(16,185,129,0.4)' },
  neutral: { fg: 'var(--ink-3)', bg: 'rgba(15,23,42,0.05)', border: 'rgba(15,23,42,0.08)' },
};
