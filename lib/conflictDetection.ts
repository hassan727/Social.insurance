import { normCode } from './monthLighting';

/**
 * Tonight's disagreements turned into rows the conflicts page can show and he
 * can settle: the code differing between two sources, a duplicate person under
 * a mistyped national id, and a person with no code anywhere. Nothing here
 * resolves anything: every row starts open for him.
 */
export type DetectedConflictType = 'code_source_disagreement' | 'duplicate_person_variant' | 'no_code_anywhere';

export interface ConflictSource {
  value: string | null;
  source: string;
  sheet?: string | null;
  row?: number | null;
  lastImport?: string | null;
}

export interface DetectedConflict {
  type: DetectedConflictType;
  dedupeKey: string;
  nationalId: string;
  employeeName: string | null;
  companyAccount: string | null;
  masterCode: string | null;
  otherCode: string | null;
  note: string;
  sources: ConflictSource[];
  /** Extra facts the page reads straight out of conflict_data (the second id, its code, where the other value lives). */
  data?: Record<string, unknown>;
}

const where = (s: ConflictSource): string => {
  const bits = [s.source];
  if (s.sheet) bits.push(s.sheet);
  if (s.row) bits.push(`صف ${s.row}`);
  if (s.lastImport) bits.push(`آخر استيراد ${s.lastImport}`);
  return bits.join(' · ');
};

/** The code a person's master row carries differs from the code another source carries for the same id. */
export function detectCodeDisagreement(input: {
  nationalId: string;
  employeeName: string | null;
  companyAccount: string | null;
  masterCode: string | null;
  other: ConflictSource;
}): DetectedConflict | null {
  const master = normCode(input.masterCode);
  const other = normCode(input.other.value);
  if (!master || !other || master === other) return null;
  return {
    type: 'code_source_disagreement',
    dedupeKey: `code_source_disagreement:${input.nationalId}:${master}:${other}`,
    nationalId: input.nationalId,
    employeeName: input.employeeName,
    companyAccount: input.companyAccount,
    masterCode: master,
    otherCode: other,
    note: `السجل الأساسي للموظف يحمل ${master}، و${where(input.other)} يحمل ${other} — لم يُختر واحد`,
    sources: [
      { value: master, source: 'السجل الأساسي للموظف' },
      input.other,
    ],
    data: {
      other_source: input.other.source,
      other_sheet: input.other.sheet ?? null,
      other_row: input.other.row ?? null,
      other_last_import: input.other.lastImport ?? null,
    },
  };
}

/** The same man registered under a near-identical id that carries nothing. */
export function detectDuplicateVariant(input: {
  variantNationalId: string;
  variantName: string | null;
  companyAccount: string | null;
  keepNationalId: string;
  keepCode: string | null;
  keepSource: ConflictSource;
  digitDistance: number;
}): DetectedConflict {
  return {
    type: 'duplicate_person_variant',
    dedupeKey: `duplicate_person_variant:${input.variantNationalId}:${input.keepNationalId}`,
    nationalId: input.variantNationalId,
    employeeName: input.variantName,
    companyAccount: input.companyAccount,
    masterCode: null,
    otherCode: normCode(input.keepCode) || null,
    note: `الرقم ${input.variantNationalId} يختلف عن ${input.keepNationalId} في ${input.digitDistance} رقم، ولا يحمل بيانات. الرقم الذي يحمل البيانات: ${input.keepNationalId}${input.keepCode ? ` بكود ${input.keepCode}` : ''} (${where(input.keepSource)})`,
    sources: [
      { value: null, source: 'الرقم المكرر', sheet: null, row: null },
      input.keepSource,
    ],
    data: {
      keep_national_id: input.keepNationalId,
      keep_code: normCode(input.keepCode) || null,
      digit_distance: input.digitDistance,
    },
  };
}

/** A person with no code in any source. */
export function detectNoCode(input: {
  nationalId: string;
  employeeName: string | null;
  companyAccount: string | null;
}): DetectedConflict {
  return {
    type: 'no_code_anywhere',
    dedupeKey: `no_code_anywhere:${input.nationalId}`,
    nationalId: input.nationalId,
    employeeName: input.employeeName,
    companyAccount: input.companyAccount,
    masterCode: null,
    otherCode: null,
    note: 'لا يوجد رقم وظيفي لهذا الرقم القومي في السجل الأساسي للموظف ولا في وارد التأمينات ولا في ورقة الريزاين ولا في المرتبات',
    sources: [],
  };
}
