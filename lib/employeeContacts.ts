// Loading every phone a person has, from the sheet rows that carry one
// (Hassan, 2026-12-16). The rules themselves — which value is shown, which two are
// the same number, how many lines a card gets — live in lib/sheetFields.ts and are
// pure, so they can be checked without a database.
import { supabaseService } from './supabaseServer';
import { displayPhone, mergePhones, type PhoneValue } from './sheetFields';

export { mergePhones, phonesAsText, type PhoneValue } from './sheetFields';

/** The phones of a page of people, in one read. Keyed by national id. */
export async function loadPhonesForNids(nids: string[]): Promise<Map<string, PhoneValue[]>> {
  const out = new Map<string, PhoneValue[]>();
  const clean = [...new Set(nids.map((n) => String(n ?? '').trim()).filter((n) => /^\d{14}$/.test(n)))];
  if (!clean.length) return out;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = supabaseService;
    const { data, error } = await sb
      .from('employee_contacts')
      .select('national_id, value, source_sheet')
      .eq('kind', 'phone')
      .in('national_id', clean)
      .limit(5000);
    if (error || !data) return out;
    const grouped = new Map<string, Array<{ value: string; source_sheet: string | null }>>();
    for (const r of data as Array<{ national_id: string; value: string; source_sheet: string | null }>) {
      const nid = String(r.national_id ?? '').trim();
      if (!nid) continue;
      const list = grouped.get(nid) ?? [];
      list.push({ value: r.value, source_sheet: r.source_sheet });
      grouped.set(nid, list);
    }
    for (const [nid, rows] of grouped) out.set(nid, mergePhones(rows));
  } catch {
    /* no contacts table or no rows: the card falls back to the master's one number */
  }
  return out;
}

/** The phones of one person, with the master's own number added when it is not already there. */
export async function loadPhonesForPerson(
  nid: string | null,
  masterPhone?: string | null
): Promise<PhoneValue[]> {
  const map = await loadPhonesForNids(nid ? [nid] : []);
  const list = map.get(String(nid ?? '').trim()) ?? [];
  const master = displayPhone(masterPhone);
  if (!master) return list;
  const at = list.findIndex((p) => p.value === master);
  if (at === -1) return [...list, { value: master, sources: ['السجل الأساسي للموظف'] }];
  if (!list[at].sources.includes('السجل الأساسي للموظف')) list[at].sources.push('السجل الأساسي للموظف');
  return list;
}
