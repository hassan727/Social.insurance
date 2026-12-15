// Reading job titles the way the data writes them.
//
// Nothing here is a list of the user's titles. The titles come from the
// payroll sheets, the employee master and the insurance print themselves. What
// this file holds is how a title's own wording places it in a family: the trade
// word inside it (براد، سائق، مساح، مشغل) or the qualified word inside it
// (مهندس، محاسب، محامي، أخصائي، كاتب). Two titles in one family are the same
// job for insurance purposes. Two different families are two different jobs.
// A title that carries no family word at all is «غير مصنف»: it is reported, not
// quietly counted as a match or a conflict.

export type JobFamilyClass = 'عام' | 'حرفي' | 'مؤهل' | 'غير مصنف';

export type JobFamily = {
  key: string;          // براد، سائق، محاسب، عام ...
  label: string;        // Arabic label for the screen
  klass: JobFamilyClass;
  titles: string[];     // every title seen in the data that lands here
  count: number;        // how many records carry one of those titles
};

// Words that describe the level or the seniority of a title, not the job.
const LEVEL_WORDS = [
  'مساعد', 'اول', 'أول', 'ثاني', 'ثالث', 'متقدم', 'رئيسي', 'رئيس', 'عام', 'عادى', 'عادي',
  'مبتدئ', 'خبير', 'اولى', 'منتدب', 'مؤقت', 'دائم', 'جزئي', 'كامل',
];

// Trade words: a title carrying one of these is a craft, and each craft is its
// own family (براد ≠ سائق ≠ مساح).
const TRADE_WORDS: Array<[string, string]> = [
  ['براد', 'برادة ولحام'],
  ['لحام', 'برادة ولحام'],
  ['حداد', 'حدادة وتشكيل معادن'],
  ['خراط', 'خراطة وتشغيل معادن'],
  ['صاج', 'أعمال صاج'],
  ['معادن', 'تشغيل معادن'],
  ['نجار', 'نجارة'],
  ['نقاش', 'نقاشة ودهانات'],
  ['دهان', 'نقاشة ودهانات'],
  ['سباك', 'سباكة'],
  ['محار', 'محارة وبناء'],
  ['بناء', 'محارة وبناء'],
  ['خرسان', 'خرسانة وإنشاءات'],
  ['عزل', 'عزل'],
  ['كهرب', 'كهرباء'],
  ['ميكانيك', 'ميكانيكا'],
  ['تكييف', 'تكييف وتبريد'],
  ['تبريد', 'تكييف وتبريد'],
  ['الوميتال', 'ألوميتال وزجاج'],
  ['زجاج', 'ألوميتال وزجاج'],
  ['مواسير', 'شبكات ومواسير'],
  ['شبكات', 'شبكات ومواسير'],
  ['سائق', 'قيادة وسيارات'],
  ['سواق', 'قيادة وسيارات'],
  ['قيادة', 'قيادة وسيارات'],
  ['ونش', 'معدات ثقيلة'],
  ['لودر', 'معدات ثقيلة'],
  ['حفار', 'معدات ثقيلة'],
  ['معدات', 'معدات ثقيلة'],
  ['جرار', 'معدات ثقيلة'],
  ['مشغل', 'تشغيل ماكينات'],
  ['ماكين', 'تشغيل ماكينات'],
  ['فورمان', 'إشراف مواقع'],
  ['مساح', 'أعمال المساحة'],
  ['قفاص', 'سقالات وقفص'],
  ['سقال', 'سقالات وقفص'],
  ['كلبس', 'كلبسات وشبكات'],
  ['منجد', 'تنجيد'],
  ['رسام', 'رسم هندسي'],
  ['تمديد', 'شبكات ومواسير'],
];

// Qualified and office words: university-level or desk jobs.
const QUALIFIED_WORDS: Array<[string, string]> = [
  ['مهندس', 'هندسة'],
  ['محاسب', 'محاسبة ومالية'],
  ['مالي', 'محاسبة ومالية'],
  ['محام', 'قانون'],
  ['قانون', 'قانون'],
  ['اخصا', 'أخصائي'],
  ['طبيب', 'طبي'],
  ['صيدل', 'صيدلة'],
  ['مبرمج', 'برمجة ونظم'],
  ['نظم', 'برمجة ونظم'],
  ['محلل', 'تحليل ونظم'],
  ['كاتب', 'أعمال كتابية'],
  ['ادار', 'إدارة'],
  ['مدير', 'إدارة'],
  ['مراجع', 'مراجعة'],
  ['مستشار', 'استشارات'],
  ['منسق', 'تنسيق'],
  ['سكرتير', 'سكرتارية'],
  ['موظف', 'وظائف مكتبية'],
  ['امين مخزن', 'مخازن'],
  ['مخازن', 'مخازن'],
  ['مشتريات', 'مشتريات'],
  ['جودة', 'جودة'],
  ['مدخل', 'إدخال بيانات'],
  ['كيميائ', 'كيمياء'],
  ['استورج', 'مخازن'],
  ['مندوب', 'مبيعات ومندوبين'],
  ['سلامة', 'سلامة وصحة مهنية'],
];

// Generic labour words: a title carrying one of these and no trade word is
// ordinary labour, the way the insurance print writes it.
const LABOUR_WORDS = ['عامل', 'عمال', 'ساعي', 'فراش', 'خدام', 'فني', 'مشرف', 'مراقب', 'حارس', 'امن', 'خدمات', 'نظافة', 'مساعد', 'تباع', 'بيع', 'حمال'];

export function normalizeTitle(value: string): string {
  return (value || '')
    .replace(/[ـًٌٍَُِّْ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\w\s\u0600-\u06FF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function stripLevel(normalized: string): string {
  let out = normalized;
  for (const w of LEVEL_WORDS) out = out.replace(new RegExp(`(^|\\s)${normalizeTitle(w)}(?=\\s|$)`, 'g'), ' ');
  return out.replace(/\s+/g, ' ').trim();
}

/** Where a title's own wording places it. */
export function familyOf(title: string): { key: string; label: string; klass: JobFamilyClass } {
  const normalized = normalizeTitle(title);
  if (!normalized) return { key: '', label: '', klass: 'غير مصنف' };
  const core = stripLevel(normalized) || normalized;

  // A bare supervisory title with no domain («مشرف» and nothing else) is the
  // insurance way of writing a specialist: similar, not a conflict.
  if (core === 'مشرف' || core === 'مشرفه') {
    return { key: normalizeTitle('أخصائي'), label: 'أخصائي', klass: 'مؤهل' };
  }

  // The family key is the family itself, so براد and لحام land in one family
  // (برادة ولحام) and قفاص and سقال in one (سقالات وقفص).
  for (const [word, label] of TRADE_WORDS) {
    if (core.includes(word)) return { key: normalizeTitle(label), label, klass: 'حرفي' };
  }
  for (const [word, label] of QUALIFIED_WORDS) {
    if (core.includes(word)) return { key: normalizeTitle(label), label, klass: 'مؤهل' };
  }
  for (const word of LABOUR_WORDS) {
    if (core.includes(normalizeTitle(word))) return { key: 'عام', label: 'عمالة عامة', klass: 'عام' };
  }
  return { key: '', label: '', klass: 'غير مصنف' };
}

/** Every family that the titles actually present in the data produce. */
export function buildFamilies(titles: Array<{ title: string; count: number }>): JobFamily[] {
  const byKey = new Map<string, JobFamily>();
  for (const { title, count } of titles) {
    const t = (title || '').trim();
    // Placeholders are an empty cell, not a title.
    if (!t || ['null', 'undefined', '0', '-', '—', '#n/a'].includes(t.toLowerCase())) continue;
    const fam = familyOf(t);
    const key = fam.key || `غير مصنف:${normalizeTitle(t)}`;
    const current = byKey.get(key) ?? {
      key,
      label: fam.key ? fam.label : 'غير مصنف',
      klass: fam.klass,
      titles: [],
      count: 0,
    };
    if (!current.titles.includes(t)) current.titles.push(t);
    current.count += count;
    byKey.set(key, current);
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count);
}

export type JobVerdict = {
  status: 'متطابق' | 'تعارض مسميات' | 'غير محدد' | 'غير مصنف';
  details: string;
  actualFamily: JobFamily | null;
  insuranceFamily: JobFamily | null;
};

/**
 * The comparison the audit uses: same family is the same job. Ordinary labour
 * against a craft, or ordinary labour against a qualified job, is a real
 * conflict. A title whose wording fits no family is «غير مصنف» and is counted
 * on its own, never as a silent match or a silent conflict.
 */
export function compareJobTitles(actualTitle: string, insuranceTitle: string): JobVerdict {
  const a = (actualTitle || '').trim();
  const b = (insuranceTitle || '').trim();
  if (!a || !b) {
    return {
      status: 'غير محدد',
      details: !b ? 'المهنة غير مسجلة ببيان التأمينات الاجتماعية' : 'الوظيفة غير محددة بالمرتبات',
      actualFamily: null,
      insuranceFamily: null,
    };
  }
  const fa = familyOf(a);
  const fb = familyOf(b);
  const mk = (f: ReturnType<typeof familyOf>): JobFamily | null =>
    f.key ? { key: f.key, label: f.label, klass: f.klass, titles: [], count: 0 } : null;
  if (!fa.key || !fb.key) {
    return {
      status: 'غير مصنف',
      details: `مسمى غير مصنف: ${!fa.key ? a : ''}${!fa.key && !fb.key ? ' و ' : ''}${!fb.key ? b : ''}`,
      actualFamily: mk(fa),
      insuranceFamily: mk(fb),
    };
  }
  if (fa.key === fb.key) {
    return {
      status: 'متطابق',
      details: `نفس العائلة المهنية (${fa.label}): ${a} ↔ ${b}`,
      actualFamily: mk(fa),
      insuranceFamily: mk(fb),
    };
  }
  return {
    status: 'تعارض مسميات',
    details: `مسمّى فعلي (${a} — ${fa.label}) ضد مهنة تأمينية (${b} — ${fb.label})`,
    actualFamily: mk(fa),
    insuranceFamily: mk(fb),
  };
}
