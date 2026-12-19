// Two independent chips, each coloured by its own value.
//   insurance chip: مؤمن عليه (green) / غير مؤمن (red) / مش موجود في البرنت (neutral)
//   The words echo the sheet's «الحاله التامينية» cell, which says «غير مؤمن» (2026-12-08).
//   activity chip : أكتيف (green) / نوت أكتيف (red) / استقالة (red)
import { resignationChipLabel } from './sheetDates';

export type Tone = 'danger' | 'success' | 'neutral';
export interface Chip { label: string; tone: Tone }
export interface EmployeeChips { insurance: Chip | null; activity: Chip | null; resigned: boolean }

/**
 * The insurance chip shows the sheet's own word. It is NOT classified by a list of
 * words in the code (Hassan, 2026-12-15): the sheets say «تم التامين», «تم التوريد»,
 * «غير مؤمن», «مؤمن عليه», and a list like Active/Not Active/نشط/مستمر refused every
 * one of them. Meaning comes from the two axes (lib/statusAxes.ts), never from a
 * vocabulary written here.
 */
export function insuredFromText(v?: string | null): boolean | null {
  const s = (v || '').trim();
  return !s || s === '—' ? null : null;
}

/** Activity comes from payroll presence in the account's last imported payroll months. */
export type Activity = 'active' | 'not_active' | 'resigned' | 'unknown';

export function activityFromText(v?: string | null): Activity {
  const s = (v || '').trim();
  if (!s || s === '—') return 'unknown';
  if (/غير|not active|inactive|منته|ملغ/i.test(s)) return 'not_active';
  if (/active|نشط|مستمر|أكتيف/i.test(s)) return 'active';
  return 'unknown';
}

export type InsuranceState = 'insured' | 'not_insured' | 'unknown';

export interface InsuranceInput {
  state: InsuranceState;
  source?: 'print' | 'warad' | null;
  sourceLabel?: string;
  printAvailable?: boolean;
}

export function resolveChips(input: {
  resigned?: boolean | null;
  insuranceStatus?: string | null;
  // A monthly insurance row is not evidence of insurance (Hassan, 2026-12-09):
  // the status comes from the official status and the برنت only. There is
  // deliberately no field here for "he has a row this month".
  /** resolved from the print, then وارد التأمين — wins when present */
  insurance?: InsuranceInput | null;
  activity?: Activity | null;
  activityText?: string | null;
  /** the resignation date the resignation sheet records for him (ISO), when it records one */
  resignationDate?: string | null;
}): EmployeeChips {
  let insurance: Chip | null;
  if (input.insurance) {
    if (input.insurance.state === 'insured') insurance = { label: 'مؤمن عليه', tone: 'success' };
    else if (input.insurance.state === 'not_insured') insurance = { label: 'غير مؤمن', tone: 'danger' };
    // No print row and nothing in وارد التأمين: never a verdict.
    else insurance = input.insurance.printAvailable === false ? { label: 'غير موجود في بيان التأمينات الاجتماعية', tone: 'neutral' } : null;
  } else {
    // No axis value: show the sheet's word as it is, with a neutral tone. The program
    // does not decide insured / not insured from a word list.
    const written = (input.insuranceStatus || '').trim();
    insurance = written && written !== '—' ? { label: written, tone: 'neutral' } : null;
  }
  let activity: Chip | null = null;
  // «استقالة» alone when the sheet records no date, and «استقالة dd/mm/yyyy»
  // when it records exactly one (Hassan, 2026-12-09).
  if (input.resigned || input.activity === 'resigned') activity = { label: resignationChipLabel(input.resignationDate), tone: 'danger' };
  else if (input.activity === 'active') activity = { label: 'Active', tone: 'success' };
  else if (input.activity === 'not_active') activity = { label: 'Not Active', tone: 'danger' };
  // Classification sets the color; it must not rewrite a value from the source.
  const rawInsurance = (input.insuranceStatus || '').trim();
  // The value shown is the source's own word, whatever the axis tone says.
  if (insurance && rawInsurance && rawInsurance !== '—') insurance = { ...insurance, label: rawInsurance };
  const rawActivity = input.activityText;
  if (activity && rawActivity && /^(active|not active)$/i.test(rawActivity.trim()) && input.activity !== 'resigned' && !input.resigned) {
    activity = { ...activity, label: rawActivity };
  }
  return { insurance, activity, resigned: !!input.resigned };
}

export const chipColors: Record<Tone, { fg: string; bg: string; border: string }> = {
  danger: { fg: 'var(--danger)', bg: 'var(--pink-a15)', border: 'var(--pink-a5-3)' },
  success: { fg: 'var(--success)', bg: 'var(--success-a13)', border: 'var(--success-a4)' },
  neutral: { fg: 'var(--ink-3)', bg: 'var(--ink-wash-4)', border: 'var(--ink-wash-6)' },
};

/** Whole-card status colour (Hassan, 2026-12-17): a resigned employee's card and a
 *  Not active employee's card are red end to end — background, border and text —
 *  not a strip or a chip inside a normal card, so the eye catches them at once.
 *  The words stay the approved ones: «استقالة» and «Not active». */
export const DANGER_CARD_CLASS = 'card-status-danger';

export function isDangerCard(input: { resigned?: boolean | null; activity?: Activity | null }): boolean {
  return !!input.resigned || input.activity === 'resigned' || input.activity === 'not_active';
}
