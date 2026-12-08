import { normCode } from './monthLighting';

/**
 * When two sources disagree about a person's employee code, the app shows both
 * codes with the source each came from and marks the row للمراجعة. It never
 * picks one and never hides one: the insurance-movement file and the
 * resignation file are filing records, and choosing between them is Hassan's
 * call, not the app's.
 */
export interface SourcedCode {
  source: string;
  code: string | null | undefined;
}

export interface CodeDisagreement {
  /** none = no source carries a code, single = one source, agree = several sources saying the same thing */
  status: 'none' | 'single' | 'agree' | 'disagree';
  /** every distinct code with the sources that carry it, in the order first seen */
  values: { code: string; sources: string[] }[];
}

export function compareSourcedCodes(entries: SourcedCode[]): CodeDisagreement {
  const values: { code: string; sources: string[] }[] = [];
  let sourcesWithCode = 0;
  for (const entry of entries) {
    const code = normCode(entry.code);
    if (!code) continue;
    sourcesWithCode++;
    const existing = values.find((v) => v.code === code);
    if (existing) {
      if (!existing.sources.includes(entry.source)) existing.sources.push(entry.source);
    } else {
      values.push({ code, sources: [entry.source] });
    }
  }
  const status: CodeDisagreement['status'] =
    values.length === 0 ? 'none' : values.length > 1 ? 'disagree' : sourcesWithCode > 1 ? 'agree' : 'single';
  return { status, values };
}
