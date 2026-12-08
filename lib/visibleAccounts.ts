/**
 * The two accounts the app shows: غاز مصر (1, "EG") and مودرن جاز (2, "MG").
 *
 * Hassan's rule (2026-12-07 23:33): DMC, JASCO and INT are out of scope, and GASCO
 * is a separate account rather than part of غاز مصر. Their rows stay in the
 * database; this module is the single place that decides what the app shows, so no
 * screen has to hard-code an account again.
 */
export const VISIBLE_ACCOUNT_IDS = [1, 2] as const;

export type VisibleAccount = 'EG' | 'MG';

/** The account a company cell names, or null when it names one we do not show. */
export function visibleAccountOf(companyAccount: string | null | undefined): VisibleAccount | null {
  const k = String(companyAccount ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (k === 'EG' || k === 'EGYPTGAS') return 'EG';
  if (k === 'MG' || k === 'MODERNGAS') return 'MG';
  return null;
}

/** Whether an account id is one of the two the app shows. */
export function isVisibleAccountId(id: number | null | undefined): boolean {
  return id === 1 || id === 2;
}

/** Whether a company label names one of the two the app shows. */
export function isVisibleAccountLabel(label: string | null | undefined): boolean {
  return visibleAccountOf(label) !== null;
}
