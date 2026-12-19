import { supabaseService } from './supabaseServer';
import { familyOf, normalizeTitle, type JobFamily, type JobFamilyClass } from './jobFamilies';

// The job-title dictionary lives in the app's data, not in the code: one row per
// title that actually appears in the payroll sheets, the employee master or the
// insurance print, with the family its own wording puts it in. A title that
// appears later is classified by the same wording rules and lands in the table
// on the next refresh; a title whose wording fits nothing is «غير مصنف» and is
// reported, never guessed into a match or a conflict.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseService as any;

export type DictionaryEntry = {
  title: string;
  title_norm: string;
  family_key: string;
  family_label: string;
  klass: JobFamilyClass;
  canonical: string | null;
  occurrences: number;
};

export type JobDictionary = Map<string, DictionaryEntry>;

export async function loadJobDictionary(): Promise<JobDictionary> {
  const map: JobDictionary = new Map();
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await db
      .from('job_title_dictionary')
      .select('title, title_norm, family_key, family_label, klass, canonical, occurrences')
      .order('title_norm', { ascending: true })
      .range(from, from + page - 1);
    if (error) throw new Error(`قراءة قاموس المهن فشلت: ${error.message}`);
    const rows = (data ?? []) as DictionaryEntry[];
    for (const r of rows) map.set(r.title_norm, r);
    if (rows.length < page) break;
  }
  return map;
}

/**
 * The family a title belongs to, from the dictionary first and from the title's
 * own wording second. Null means the wording fits no family: unclassified.
 */
export function familyForTitle(
  title: string,
  dict: JobDictionary
): { key: string; label: string; klass: JobFamilyClass; source: 'dictionary' | 'wording' | 'unclassified' } {
  const norm = normalizeTitle(title);
  if (!norm) return { key: '', label: '', klass: 'غير مصنف', source: 'unclassified' };
  const hit = dict.get(norm);
  if (hit) return { key: hit.family_key, label: hit.family_label, klass: hit.klass, source: 'dictionary' };
  const fam = familyOf(title);
  if (fam.key) return { ...fam, source: 'wording' };
  return { key: '', label: '', klass: 'غير مصنف', source: 'unclassified' };
}

export type DictionaryVerdict = {
  status: 'متطابق' | 'تعارض مسميات' | 'غير محدد' | 'غير مصنف';
  details: string;
  actualFamily: string;
  insuranceFamily: string;
  actualSource: 'dictionary' | 'wording' | 'unclassified' | 'none';
  insuranceSource: 'dictionary' | 'wording' | 'unclassified' | 'none';
};

export function compareTitles(
  actualTitle: string,
  insuranceTitle: string,
  dict: JobDictionary
): DictionaryVerdict {
  const a = (actualTitle || '').trim();
  const b = (insuranceTitle || '').trim();
  if (!a || !b) {
    return {
      status: 'غير محدد',
      details: !b ? 'المهنة غير مسجلة ببيان التأمينات الاجتماعية التأمينات' : 'الوظيفة غير محددة بالمرتبات',
      actualFamily: '', insuranceFamily: '',
      actualSource: a ? 'dictionary' : 'none', insuranceSource: b ? 'dictionary' : 'none',
    };
  }
  const fa = familyForTitle(a, dict);
  const fb = familyForTitle(b, dict);
  if (fa.source === 'unclassified' || fb.source === 'unclassified') {
    return {
      status: 'غير مصنف',
      details: `مسمى غير مصنف: ${[fa.source === 'unclassified' ? a : '', fb.source === 'unclassified' ? b : ''].filter(Boolean).join(' و ')}`,
      actualFamily: fa.label, insuranceFamily: fb.label,
      actualSource: fa.source, insuranceSource: fb.source,
    };
  }
  if (fa.key === fb.key) {
    return {
      status: 'متطابق',
      details: `نفس العائلة المهنية (${fa.label}): ${a} ↔ ${b}`,
      actualFamily: fa.label, insuranceFamily: fb.label,
      actualSource: fa.source, insuranceSource: fb.source,
    };
  }
  return {
    status: 'تعارض مسميات',
    details: `مسمّى فعلي (${a} — ${fa.label}) ضد مهنة تأمينية (${b} — ${fb.label})`,
    actualFamily: fa.label, insuranceFamily: fb.label,
    actualSource: fa.source, insuranceSource: fb.source,
  };
}

/** Every family with the titles and rows that land in it. */
export function familiesFromDictionary(dict: JobDictionary): JobFamily[] {
  const byKey = new Map<string, JobFamily>();
  for (const e of dict.values()) {
    const cur = byKey.get(e.family_key) ?? {
      key: e.family_key, label: e.family_label, klass: e.klass, titles: [], count: 0,
    };
    if (!cur.titles.includes(e.title)) cur.titles.push(e.title);
    cur.count += e.occurrences;
    byKey.set(e.family_key, cur);
  }
  return [...byKey.values()].sort((x, y) => y.count - x.count);
}

/**
 * Rebuild the dictionary from the titles the payroll sheets, the master and the
 * print actually carry right now. New titles are added with their family; a
 * title that fits no family is stored as «غير مصنف» so it can be reported.
 */
export async function refreshJobDictionary(): Promise<{ titles: number; families: number; unclassified: number }> {
  const counts = new Map<string, number>();
  const add = (title: string | null | undefined) => {
    const t = String(title ?? '').trim();
    if (!t || ['null', 'undefined', '0', '-', '—'].includes(t.toLowerCase())) return;
    counts.set(t, (counts.get(t) ?? 0) + 1);
  };

  // Payroll: every month, every account.
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('monthly_payroll_records')
      .select('id, job_title, raw_data')
      .order('id', { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(`قراءة المرتبات فشلت: ${error.message}`);
    const rows = (data ?? []) as Array<{ job_title: string | null; raw_data: Record<string, string> | null }>;
    for (const r of rows) {
      // The stored column first (2026-12-20); raw_data is the fallback for older rows.
      add(r.job_title);
      add(r.raw_data?.['الوظيفة نهائي']);
      add(r.raw_data?.['الوظيفة']);
    }
    if (rows.length < 1000) break;
  }
  // Master and print.
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('employees_master')
      .select('id, current_job_title')
      .order('id', { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(`قراءة السجل الأساسي للموظف فشلت: ${error.message}`);
    const rows = (data ?? []) as Array<{ current_job_title: string | null }>;
    for (const r of rows) add(r.current_job_title);
    if (rows.length < 1000) break;
  }
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('official_print_rows')
      .select('id, insurance_job_title')
      .order('id', { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(`قراءة البيان التأمينات الاجتماعية فشلت: ${error.message}`);
    const rows = (data ?? []) as Array<{ insurance_job_title: string | null }>;
    for (const r of rows) add(r.insurance_job_title);
    if (rows.length < 1000) break;
  }

  const byNorm = new Map<string, { title: string; count: number }>();
  for (const [title, count] of counts) {
    const norm = normalizeTitle(title);
    const cur = byNorm.get(norm);
    if (cur) cur.count += count;
    else byNorm.set(norm, { title, count });
  }

  const rows = [...byNorm.entries()].map(([norm, { title, count }]) => {
    const fam = familyOf(title);
    return {
      title,
      title_norm: norm,
      family_key: fam.key || `غير مصنف:${norm}`,
      family_label: fam.key ? fam.label : 'غير مصنف',
      klass: fam.klass,
      canonical: fam.key ? title : null,
      occurrences: count,
      updated_at: new Date().toISOString(),
    };
  });

  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db
      .from('job_title_dictionary')
      .upsert(rows.slice(i, i + 200), { onConflict: 'title_norm' });
    if (error) throw new Error(`حفظ قاموس المهن فشل: ${error.message}`);
  }

  const families = new Set(rows.map((r) => r.family_key));
  return {
    titles: rows.length,
    families: families.size,
    unclassified: rows.filter((r) => r.klass === 'غير مصنف').length,
  };
}
