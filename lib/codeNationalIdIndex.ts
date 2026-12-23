import 'server-only';
import type { supabaseService } from './supabaseServer';
import { checkNationalId } from './nationalId';

/**
 * The national id a code stands for, inside one account (Hassan, 2026-12-23):
 * «الكود معروف جوه الأكونت ⇒ الرقم القومي بيتجاب منه؛ الكود المتكرر على أكتر من
 * شخص يحسمه الاسم؛ اللي مايتحسمش يروح مراجعة».
 *
 * A company payroll statement («بيان مرتبات») carries the performance code and the
 * name but no national id. The app already knows which person a code belongs to
 * from the rows it imported before, so the id is read from there — same account
 * only, never across companies, and never invented: a code that points at two
 * different people is settled by the name, and when the name does not settle it the
 * row goes to review instead of being written.
 */

export interface CodeIdentity {
  nationalId: string;
  name: string;
  source: string;
}

export interface CodeNationalIdIndex {
  /** code -> the identities recorded for it in this account */
  byCode: Map<string, CodeIdentity[]>;
  /** how many rows the index was built from, for the report */
  rows: number;
  truncated: boolean;
}

/** Arabic spelling varies across exports; compare on one spelling. */
export function normPersonName(value: unknown): string {
  return String(value ?? '')
    .replace(/\u0640/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** The code cell of a statement row may be read as a number («50003.0»). */
export function normCode(value: unknown): string {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const digits = text.replace(/[^0-9a-zA-Z]/g, '');
  return digits.replace(/^0+(?=\d)/, '');
}

const RAW_CODE_KEY = 'رقم الاداء الجديد';
const PAGE = 1000;
const MAX_PAGES = 60;

type Db = typeof supabaseService;

async function readSource(
  db: Db,
  table: 'monthly_payroll_records' | 'monthly_insurance_records',
  accountId: number | null,
  source: string,
  index: CodeNationalIdIndex
): Promise<void> {
  for (let page = 0; page < MAX_PAGES; page++) {
    let query = db
      .from(table)
      .select(`national_id,employee_code,employee_name,code:raw_data->>"${RAW_CODE_KEY}"`)
      .not('national_id', 'is', null)
      .order('id', { ascending: true })
      .range(page * PAGE, page * PAGE + PAGE - 1);
    if (accountId !== null) query = query.eq('account_id', accountId);
    const { data, error } = await query;
    if (error || !data) return;
    const rows = data as unknown as Array<{
      national_id: string | null;
      employee_code: string | null;
      employee_name: string | null;
      code: string | null;
    }>;
    for (const row of rows) {
      const nationalId = String(row.national_id ?? '').replace(/\D/g, '');
      if (nationalId.length !== 14 || !checkNationalId(nationalId).ok) continue;
      const code = normCode(row.code || row.employee_code);
      if (!code) continue;
      const list = index.byCode.get(code) ?? [];
      const seen = list.find((c) => c.nationalId === nationalId);
      if (seen) {
        if (!seen.name && row.employee_name) seen.name = String(row.employee_name).trim();
      } else {
        list.push({ nationalId, name: String(row.employee_name ?? '').trim(), source });
      }
      index.byCode.set(code, list);
      index.rows++;
    }
    if (rows.length < PAGE) return;
  }
  index.truncated = true;
}

/** Read the account's own records once; one lookup per row afterwards. */
export async function buildCodeNationalIdIndex(
  db: Db,
  accountId: number | null,
  sources: Array<{ table: 'monthly_payroll_records' | 'monthly_insurance_records'; label: string }> = [
    { table: 'monthly_payroll_records', label: 'بيان المرتبات' },
    { table: 'monthly_insurance_records', label: 'بيان التأمينات' },
  ]
): Promise<CodeNationalIdIndex> {
  const index: CodeNationalIdIndex = { byCode: new Map(), rows: 0, truncated: false };
  for (const source of sources) {
    await readSource(db, source.table, accountId, source.label, index);
  }
  return index;
}

export type CodeResolution =
  | { kind: 'resolved'; nationalId: string; by: 'unique' | 'name' }
  | { kind: 'review'; reason: 'code_unknown' | 'code_shared_people' | 'code_shared_name_unsettled'; ids: string[] };

/**
 * The national id for one row: one person behind the code, or the name settles
 * which of several, or the row is a review — never a guess.
 */
export function resolveNationalIdFromCode(
  index: CodeNationalIdIndex,
  code: unknown,
  name: unknown
): CodeResolution {
  const key = normCode(code);
  const candidates = key ? index.byCode.get(key) ?? [] : [];
  if (candidates.length === 0) return { kind: 'review', reason: 'code_unknown', ids: [] };
  if (candidates.length === 1) return { kind: 'resolved', nationalId: candidates[0].nationalId, by: 'unique' };

  const wanted = normPersonName(name);
  const ids = candidates.map((c) => c.nationalId);
  if (!wanted) return { kind: 'review', reason: 'code_shared_people', ids };
  const named = candidates.filter((c) => c.name && normPersonName(c.name) === wanted);
  const distinct = [...new Set(named.map((c) => c.nationalId))];
  if (distinct.length === 1) return { kind: 'resolved', nationalId: distinct[0], by: 'name' };
  return {
    kind: 'review',
    reason: distinct.length === 0 ? 'code_shared_people' : 'code_shared_name_unsettled',
    ids: distinct.length ? distinct : ids,
  };
}

