import { supabaseService } from '@/lib/supabaseServer';

/**
 * The official labour print record: the file and the date printed on it.
 * The date is DATA (a row), never a constant in the code. Every rule that needs
 * the print's as-of date reads it from here.
 */
export interface OfficialPrintRecord {
  id: string;
  file_name: string;
  /** yyyy-mm-dd, the date printed on the print itself */
  print_date: string;
  imported_at: string | null;
  notes: string | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function getOfficialPrintRecord(): Promise<OfficialPrintRecord | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = supabaseService;
    const { data, error } = await sb
      .from('official_prints')
      .select('id, file_name, print_date, imported_at, notes')
      .order('print_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(1);
    if (error || !data?.length) return null;
    const r = data[0];
    const d = String(r.print_date || '').slice(0, 10);
    if (!DATE_RE.test(d)) return null;
    return {
      id: String(r.id),
      file_name: String(r.file_name || ''),
      print_date: d,
      imported_at: r.imported_at ?? null,
      notes: r.notes ?? null,
    };
  } catch {
    return null;
  }
}

/** '' when no print record exists. */
export async function getOfficialPrintDate(): Promise<string> {
  const rec = await getOfficialPrintRecord();
  return rec ? rec.print_date : '';
}

export async function updateOfficialPrintRecord(input: {
  id?: string | null;
  file_name?: string | null;
  print_date: string;
}): Promise<{ ok: boolean; error?: string }> {
  const d = String(input.print_date || '').trim();
  if (!DATE_RE.test(d)) return { ok: false, error: 'التاريخ لازم يكون بصيغة yyyy-mm-dd' };
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = supabaseService;
    const payload: Record<string, unknown> = { print_date: d, updated_at: new Date().toISOString() };
    const name = String(input.file_name || '').trim();
    if (name) payload.file_name = name;
    if (input.id) {
      const { error } = await sb.from('official_prints').update(payload).eq('id', input.id);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    }
    const existing = await getOfficialPrintRecord();
    if (existing) {
      const { error } = await sb.from('official_prints').update(payload).eq('id', existing.id);
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    }
    const { error } = await sb.from('official_prints').insert({ ...payload, file_name: name || 'بيان التأمينات الاجتماعية' });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'خطأ غير معروف' };
  }
}
