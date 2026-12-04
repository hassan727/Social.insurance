/**
 * Pure decision rule (no database, no AI). Suggests an account for a person whose
 * company cell is blank or unknown. It never decides alone: the user approves.
 *
 * Evidence searched by national ID (code and name are supporting only):
 *  - dated: monthly payroll (both accounts) and monthly insurance records
 *  - undated: incoming insurance file (has an account, no real month) and the employee master
 *
 * Rules:
 *  1. Dated records in ONE account            -> 'certain'
 *  2. Dated records in TWO accounts: the account whose LATEST month is later wins -> 'certain'
 *     Same latest month in both accounts (tie) -> 'conflict' (stays for review, not approvable)
 *  3. No dated records: undated sources agree on ONE account -> 'probable'
 *     undated sources disagree                                -> 'conflict'
 *  4. No evidence at all -> 'none'
 *  5. Name or code differs from the chosen account's latest record -> 'review'
 */
export type ResolutionStatus = 'certain' | 'probable' | 'review' | 'conflict' | 'none';

export interface Resolution {
  status: ResolutionStatus;
  suggested_account_id: number | null;
  evidence: string[];
  approvable: boolean;
}
export interface DatedRec { account_id: number | null; year: number; month: number; code: string | null; name: string | null; source: 'payroll' | 'insurance' }
export interface UndatedRec { account_id: number | null; code: string | null; name: string | null; source: 'incoming' | 'master'; note?: string | null; insured?: boolean }
export interface InputRow { nid: string; code: string; name: string }

/**
 * Same person if the names are equal ignoring spaces inside words ("عبدالحميد" = "عبد الحميد"),
 * or one name is the beginning of the other at a word boundary (3-part vs 4-part name).
 */
export function sameName(a: unknown, b: unknown): boolean {
  const x = norm(a), y = norm(b);
  if (!x || !y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  const sShort = short.replace(/ /g, '');
  const words = long.split(' ');
  let acc = '';
  for (const w of words) { acc += w; if (acc === sShort) return true; if (acc.length > sShort.length) return false; }
  return false;
}

export const norm = (t: unknown) => String(t ?? '').trim().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').toLowerCase();

/** Account id from the free-text company used in the incoming insurance file. */
export function accountFromText(t: string | null | undefined): number | null {
  const k = String(t ?? '').trim().toLowerCase().replace(/\s+/g, '');
  const map: Record<string, number> = { 'e.g': 1, eg: 1, 'm.g': 2, mg: 2, gasco: 3, dmc: 4, unk: 5, intern: 6, int: 6, '0.05': 7, d05: 7 };
  return map[k] ?? null;
}

const SRC: Record<string, string> = { payroll: 'مرتبات', insurance: 'تأمينات شهرية', incoming: 'ملف وارد التأمين', master: 'دليل الموظفين' };
const ym = (r: { year: number; month: number }) => `${r.year}-${String(r.month).padStart(2, '0')}`;
const key = (r: { year: number; month: number }) => r.year * 100 + r.month;

export function decide(inp: InputRow, dated: DatedRec[], undated: UndatedRec[], label: (id: number | null) => string): Resolution {
  const ev: string[] = [];
  const dAccts = [...new Set(dated.map((r) => r.account_id).filter((a): a is number => a !== null))];
  const uAccts = [...new Set(undated.map((r) => r.account_id).filter((a): a is number => a !== null))];
  let status: ResolutionStatus; let acc: number | null = null;
  let rec: { code: string | null; name: string | null } | null = null;

  const latestOf = (a: number) => dated.filter((r) => r.account_id === a).sort((x, y) => key(y) - key(x) || (x.source === 'payroll' ? -1 : 1))[0];
  const describe = (a: number) => {
    const rows = dated.filter((r) => r.account_id === a);
    const l = latestOf(a);
    const srcs = [...new Set(rows.map((r) => SRC[r.source]))].join(' و');
    return `${label(a)}: آخر سجل ${ym(l)} (${SRC[l.source]})، عدد الأشهر ${new Set(rows.map(ym)).size}، المصادر: ${srcs}`;
  };

  if (dAccts.length >= 1) {
    for (const a of dAccts) ev.push(describe(a));
    if (dAccts.length === 1) {
      acc = dAccts[0]; status = 'certain';
    } else {
      const ranked = dAccts.map((a) => ({ a, l: latestOf(a) })).sort((x, y) => key(y.l) - key(x.l));
      if (key(ranked[0].l) === key(ranked[1].l)) {
        status = 'conflict';
        ev.push(`تعادل: آخر سجل في نفس الشهر (${ym(ranked[0].l)}) في أكثر من حساب. لا اقتراح، يبقى للمراجعة.`);
      } else {
        acc = ranked[0].a; status = 'certain';
        ev.push(`الأحدث هو ${label(acc)} (${ym(ranked[0].l)}) فتم اقتراحه`);
      }
    }
    if (acc !== null) { const l = latestOf(acc); rec = { code: l.code, name: l.name }; }
    // note undated sources that disagree (information only)
    const other = undated.filter((r) => r.account_id !== null && r.account_id !== acc);
    if (acc !== null && other.length) ev.push(`ملاحظة: ${[...new Set(other.map((r) => `${SRC[r.source]} يذكر ${label(r.account_id)}`))].join('، ')}`);
  } else if (uAccts.length === 1) {
    acc = uAccts[0]; status = 'probable';
    const srcs = [...new Set(undated.filter((r) => r.account_id === acc).map((r) => SRC[r.source]))].join(' و');
    ev.push(`لا يوجد في المرتبات ولا التأمينات الشهرية. مسجل بحساب ${label(acc)} في: ${srcs} (بدون تاريخ)`);
    const r0 = undated.find((r) => r.account_id === acc)!; rec = { code: r0.code, name: r0.name };
  } else if (uAccts.length > 1 && (() => { const live = [...new Set(undated.filter((r) => r.source === 'incoming' && r.insured && r.account_id !== null).map((r) => r.account_id as number))]; return live.length === 1; })()) {
    // No dated record. In the incoming insurance file, the account where the person is currently insured is the most recent.
    acc = [...new Set(undated.filter((r) => r.source === 'incoming' && r.insured && r.account_id !== null).map((r) => r.account_id as number))][0];
    status = 'probable';
    ev.push(`لا توجد سجلات بتواريخ. المصادر تذكر أكثر من حساب: ${uAccts.map(label).join(' و')}`);
    for (const r of undated) if (r.account_id !== null) ev.push(`${SRC[r.source]}: ${label(r.account_id)}${r.note ? ` (${r.note})` : ''}`);
    ev.push(`الأحدث هو الحساب المؤمن عليه حاليًا في ملف وارد التأمين: ${label(acc)}`);
    const r0 = undated.find((r) => r.source === 'incoming' && r.insured && r.account_id === acc)!; rec = { code: r0.code, name: r0.name };
  } else if (uAccts.length > 1) {
    status = 'conflict';
    ev.push(`لا توجد سجلات بتواريخ. المصادر بدون تاريخ تذكر أكثر من حساب: ${uAccts.map(label).join(' و')}. لا اقتراح، يبقى للمراجعة.`);
    for (const r of undated) if (r.account_id !== null) ev.push(`${SRC[r.source]}: ${label(r.account_id)}${r.note ? ` (${r.note})` : ''}`);
  } else {
    status = 'none';
    ev.push('لا يوجد دليل: ليس في المرتبات ولا التأمينات الشهرية ولا ملف وارد التأمين ولا دليل الموظفين');
  }

  if (rec && (status === 'certain' || status === 'probable')) {
    const nameOk = !rec.name || sameName(rec.name, inp.name);
    const codeOk = !inp.code || !rec.code || String(rec.code).trim() === inp.code;
    if (nameOk && codeOk) ev.push(inp.code ? 'الرقم القومي والكود والاسم متطابقة' : 'الرقم القومي والاسم متطابقان (لا يوجد كود في الصف)');
    else {
      if (!nameOk) ev.push(`الاسم مختلف: في الملف "${inp.name}" وفي النظام "${rec.name}"`);
      if (!codeOk) ev.push(`الكود مختلف: في الملف ${inp.code} وفي النظام ${rec.code}`);
      status = 'review';
    }
  }
  return { status, suggested_account_id: acc, evidence: ev, approvable: acc !== null && status !== 'conflict' && status !== 'none' };
}
