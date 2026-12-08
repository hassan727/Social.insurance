import { NextRequest, NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { isVisibleAccountLabel, visibleAccountOf } from '@/lib/visibleAccounts';

/**
 * GET /api/conflicts
 * The real conflict queue: matching_conflicts, one row per conflict, filtered per account.
 *
 * For each conflict we return:
 *   - the employee it belongs to (name, code, national id, account)
 *   - the value the master holds now and the value the other source holds
 *   - where the conflicting value lives in the sheets: sheet name, row number and the column name
 *   - the sheet mirror's last import date, so the page never pretends the row is fresher than it is
 *
 * POST /api/conflicts
 * Saves the chosen value to the master and marks that one conflict resolved.
 */

const TYPE_LABEL: Record<string, string> = {
  job_title_conflict: 'تعارض مسمى وظيفي',
  import_name_differs: 'الاسم في الملف يختلف عن الماستر',
  import_code_conflict: 'تعارض كود الموظف',
  import_no_national_id: 'صف بدون رقم قومي',
  import_unmatched_person: 'رقم قومي غير موجود في الماستر',
  import_empty_row_only: 'صف مرتبات بدون بيانات',
  register_code_taken: 'كود مستخدم بالفعل',
  register_bad_or_missing_nid: 'رقم قومي ناقص أو غير صحيح',
  code_nid_conflict: 'نفس الكود برقمين قوميين',
  code_source_disagreement: 'الكود يختلف بين مصدرين',
  duplicate_person_variant: 'رقم قومي مكرر لنفس الشخص',
  no_code_anywhere: 'بلا كود في أي مصدر',
};

/** Which sheet tab holds the value the conflict is about, and under which column header. */
const COLUMN_FOR_TYPE: Record<string, string> = {
  job_title_conflict: 'الوظيفه',
  import_name_differs: 'الاسم',
  import_code_conflict: 'الكود',
  import_no_national_id: 'الرقم القومى',
  code_nid_conflict: 'الرقم القومي',
  code_source_disagreement: 'الكود',
  duplicate_person_variant: 'الكود',
  no_code_anywhere: 'الكود',
};

/** The master column a conflict can be settled into. */
/** Types with nothing to accept: a duplicate variant has no second code, a no-code person has no code at all.
 *  They are reviewed, not settled into a column, so the page offers one button and the master is left alone. */
const REVIEW_ONLY_TYPES = new Set(['duplicate_person_variant', 'no_code_anywhere']);

const FIELD_FOR_TYPE: Record<string, string> = {
  job_title_conflict: 'current_job_title',
  import_name_differs: 'employee_name',
  import_code_conflict: 'employee_code',
};

const ACCOUNT_SHEET_IDS: Record<string, number[]> = {
  'E.G': [1],
  EG: [1],
  'EGYPT GAS': [1],
  MG: [2],
  'M.G': [2],
};

type ConflictRow = {
  id: string;
  conflict_type: string;
  conflict_data: Record<string, unknown> | null;
  resolved: boolean | null;
  resolution_notes: string | null;
  resolution_action: string | null;
  resolved_at: string | null;
  created_at: string;
};

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** nid -> company_account, rebuilt at most every 10 minutes. */
let accountCache: { at: number; map: Map<string, string> } | null = null;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const account = searchParams.get('account') || 'ALL';
    const status = searchParams.get('status') || 'open';
    const limit = Math.min(parseInt(searchParams.get('limit') || '200', 10), 500);

    // Read every row: the client caps a single response at 1,000, so page through it.
    const all: ConflictRow[] = [];
    for (let from = 0; from < 20000; from += 1000) {
      const { data, error } = await supabaseService
        .from('matching_conflicts')
        .select('id, conflict_type, conflict_data, resolved, resolution_notes, resolution_action, resolved_at, created_at')
        .order('created_at', { ascending: false })
        .range(from, from + 999);
      if (error) throw new Error(error.message);
      const page = (data || []) as ConflictRow[];
      all.push(...page);
      if (page.length < 1000) break;
    }
    // Which account a conflict belongs to: the master row's company_account, else the
    // account the conflict itself records. One light read per 150 national ids.
    const nidOf = (c: ConflictRow) => str(c.conflict_data?.national_id);
    const allNids = [...new Set(all.map(nidOf).filter((v) => v.length === 14))];
    // The nid -> account map changes only when an import runs, so one read serves the
    // page and the requests after it instead of a per-row lookup (2026-12-08: 5.5 s).
    let masterAccount = accountCache && Date.now() - accountCache.at < 10 * 60_000 ? accountCache.map : null;
    if (!masterAccount) {
      masterAccount = new Map<string, string>();
      for (const part of chunk(allNids, 400)) {
        const { data } = await supabaseService
          .from('employees_master')
          .select('national_id, company_account')
          .in('national_id', part);
        for (const r of (data || []) as Array<{ national_id: string | null; company_account: string | null }>) {
          if (r.national_id && r.company_account) masterAccount.set(String(r.national_id), String(r.company_account));
        }
      }
      accountCache = { at: Date.now(), map: masterAccount };
    }
    const accountOf = (c: ConflictRow) => masterAccount.get(nidOf(c)) || str(c.conflict_data?.company_account);

    // Everything that is not غاز مصر or مودرن جاز leaves this page. Rows whose account
    // nothing in the data names stay, shown as '—', rather than being guessed away.
    const scoped = all.filter((c) => {
      const a = accountOf(c);
      return !a || isVisibleAccountLabel(a);
    });
    const counts = {
      open: scoped.filter((c) => !c.resolved).length,
      resolved: scoped.filter((c) => c.resolved).length,
      total: scoped.length,
      outOfScope: all.length - scoped.length,
    };

    let rows = scoped;
    if (account !== 'ALL') {
      const want = visibleAccountOf(account);
      rows = rows.filter((c) => want !== null && visibleAccountOf(accountOf(c)) === want);
    }
    if (status === 'open') rows = rows.filter((c) => !c.resolved);
    else if (status === 'resolved') rows = rows.filter((c) => c.resolved);
    rows = rows.slice(0, limit);

    // Employees behind these conflicts, in one read.
    const ids = [...new Set(rows.map((c) => str(c.conflict_data?.employee_id)).filter((v) => v.length === 36))];
    const nids = [...new Set(rows.map((c) => str(c.conflict_data?.national_id)).filter((v) => v.length === 14))];
    type Emp = { id: string; employee_name: string | null; employee_code: string | null; national_id: string | null; company_account: string | null; current_job_title: string | null };
    const employees: Emp[] = [];
    for (const part of chunk(ids, 150)) {
      const { data: d } = await supabaseService
        .from('employees_master')
        .select('id, employee_name, employee_code, national_id, company_account, current_job_title')
        .in('id', part);
      if (d) employees.push(...(d as Emp[]));
    }
    for (const part of chunk(nids, 150)) {
      const { data: d } = await supabaseService
        .from('employees_master')
        .select('id, employee_name, employee_code, national_id, company_account, current_job_title')
        .in('national_id', part);
      if (d) employees.push(...(d as Emp[]));
    }
    const byId = new Map(employees.map((e) => [e.id, e]));
    const byNid = new Map<string, Emp>();
    for (const e of employees) if (e.national_id) byNid.set(e.national_id, e);

    // Sheet provenance: where these employees' rows sit in the sheets, read now from the mirror.
    const codes = [...new Set(employees.map((e) => str(e.employee_code)).filter(Boolean))];
    const empNids = [...new Set(employees.map((e) => str(e.national_id)).filter(Boolean))];
    type SheetRow = { row_number: number; row_code: string | null; row_national_id: string | null; updated_at: string | null; dynamic_sheets: { sheet_name: string; account_id: number | null; last_import_date: string | null } | null };
    const sheetRows: SheetRow[] = [];
    for (const part of chunk(codes, 100)) {
      const { data: d } = await supabaseService
        .from('sheet_data')
        .select('row_number, row_code, row_national_id, updated_at, dynamic_sheets!inner(sheet_name, account_id, last_import_date)')
        .in('row_code', part)
        .limit(2000);
      if (d) sheetRows.push(...(d as unknown as SheetRow[]));
    }
    for (const part of chunk(empNids, 100)) {
      const { data: d } = await supabaseService
        .from('sheet_data')
        .select('row_number, row_code, row_national_id, updated_at, dynamic_sheets!inner(sheet_name, account_id, last_import_date)')
        .in('row_national_id', part)
        .limit(2000);
      if (d) sheetRows.push(...(d as unknown as SheetRow[]));
    }

    const conflicts = rows.map((c) => {
      const data = (c.conflict_data || {}) as Record<string, unknown>;
      const empId = str(data.employee_id);
      const emp = (empId ? byId.get(empId) : undefined) || byNid.get(str(data.national_id)) || null;
      const empAccount = str(emp?.company_account) || str(data.company_account) || accountOf(c);
      const allowedSheets = ACCOUNT_SHEET_IDS[empAccount] || [];

      const declared = (Array.isArray(data.sources) ? data.sources : []) as Array<{ value?: string | null; source?: string; sheet?: string | null; row?: number | null; lastImport?: string | null }>;
      const declaredProvenance = declared
        .filter((x) => x && x.source)
        .map((x) => ({
          sheet: str(x.sheet),
          row: Number(x.row) || 0,
          column: COLUMN_FOR_TYPE[c.conflict_type] || '',
          lastImport: x.lastImport ? str(x.lastImport) : null,
          rowDate: null,
          source: str(x.source),
          value: str(x.value),
        }));

      const fromMirror = sheetRows
        .filter((r) => {
          const acc = r.dynamic_sheets?.account_id ?? null;
          if (allowedSheets.length && acc !== null && !allowedSheets.includes(acc)) return false;
          const codeMatch = emp?.employee_code && str(r.row_code) === str(emp.employee_code);
          const nidMatch = emp?.national_id && str(r.row_national_id) === str(emp.national_id);
          return Boolean(codeMatch || nidMatch);
        })
        .map((r) => ({
          sheet: r.dynamic_sheets?.sheet_name || '',
          row: r.row_number,
          column: COLUMN_FOR_TYPE[c.conflict_type] || '',
          lastImport: r.dynamic_sheets?.last_import_date || null,
          rowDate: r.updated_at || null,
        }))
        .filter((p, i, arr) => arr.findIndex((x) => x.sheet === p.sheet && x.row === p.row) === i)
        .sort((a, b) => a.sheet.localeCompare(b.sheet, 'ar'));
      const provenance = [...declaredProvenance, ...fromMirror];

      const isCodeDisagreement = c.conflict_type === 'code_source_disagreement';
      const isDuplicateVariant = c.conflict_type === 'duplicate_person_variant';
      const isNoCode = c.conflict_type === 'no_code_anywhere';

      const proposed =
        (isCodeDisagreement ? str(data.other_code) : '') ||
        (isDuplicateVariant
          ? `${str(data.keep_national_id)}${data.keep_code ? ` — كود ${str(data.keep_code)}` : ''} (الرقم الذي يحمل البيانات)`
          : '') ||
        (isNoCode ? 'لا يوجد كود في أي مصدر' : '') ||
        str(data.actual_job_title) ||
        str(data.file_name) ||
        str(data.incoming_employee_code) ||
        str(data.incoming_national_id) ||
        str(data.national_id);
      const current =
        (isCodeDisagreement ? str(data.master_code) : '') ||
        (isDuplicateVariant ? `${str(data.national_id)} — بلا كود ولا بيانات` : '') ||
        (isNoCode ? 'بلا كود' : '') ||
        (FIELD_FOR_TYPE[c.conflict_type] === 'current_job_title' ? str(emp?.current_job_title) : '') ||
        (FIELD_FOR_TYPE[c.conflict_type] === 'employee_name' ? str(emp?.employee_name) : '') ||
        (FIELD_FOR_TYPE[c.conflict_type] === 'employee_code' ? str(emp?.employee_code) : '') ||
        str(data.existing_national_id) ||
        str(data.master_name);

      return {
        id: c.id,
        type: c.conflict_type,
        typeLabel: TYPE_LABEL[c.conflict_type] || c.conflict_type,
        account: visibleAccountOf(empAccount) || empAccount || '—',
        field: REVIEW_ONLY_TYPES.has(c.conflict_type) ? null : FIELD_FOR_TYPE[c.conflict_type] || null,
        canReview: REVIEW_ONLY_TYPES.has(c.conflict_type),
        employee: emp
          ? { id: emp.id, name: emp.employee_name, code: emp.employee_code, nationalId: emp.national_id, account: emp.company_account }
          : { id: null, name: str(data.employee_name) || null, code: str(data.employee_code) || null, nationalId: str(data.national_id) || null, account: empAccount || null },
        currentValue: current || '—',
        proposedValue: proposed || '—',
        note: [str(data.note) || str(data.action_required) || '', str(data.repeat_summary) || ''].filter(Boolean).join(' · '),
        provenance,
        resolved: Boolean(c.resolved),
        resolutionAction: c.resolution_action,
        resolutionNotes: c.resolution_notes,
        resolvedAt: c.resolved_at,
        createdAt: c.created_at,
      };
    });

    return NextResponse.json({ success: true, counts, conflicts });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'تعذر قراءة التعارضات';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

/**
 * A row with nothing to accept: the duplicate variant and the no-code person.
 * His click records that he looked and left it as it is. It writes no value into
 * employees_master, merges nobody and deletes nobody.
 */
async function markReviewed(id: string, note: string) {
  const { data: conflict, error } = await supabaseService
    .from('matching_conflicts')
    .select('id, conflict_type, resolved')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!conflict) return NextResponse.json({ success: false, error: 'التعارض غير موجود' }, { status: 404 });
  if (!REVIEW_ONLY_TYPES.has(conflict.conflict_type)) {
    return NextResponse.json({ success: false, error: 'هذا التعارض يُحسم باعتماد قيمة' }, { status: 400 });
  }
  if (conflict.resolved) return NextResponse.json({ success: false, error: 'التعارض محسوم بالفعل' }, { status: 409 });
  const { error: resolveError } = await supabaseService
    .from('matching_conflicts')
    .update({
      resolved: true,
      resolved_by: 'conflicts-page',
      resolved_at: new Date().toISOString(),
      resolution_action: 'reviewed_no_change',
      resolution_notes: note || 'تمت المراجعة ولم يُغيَّر شيء في الماستر',
    })
    .eq('id', id);
  if (resolveError) throw new Error(resolveError.message);
  return NextResponse.json({ success: true, reviewed: { id } });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const id = str(body.id);
    const field = str(body.field);
    const value = str(body.value);
    const note = str(body.note);

    if (!id) return NextResponse.json({ success: false, error: 'معرّف التعارض مطلوب' }, { status: 400 });
    if (str(body.action) === 'reviewed') return markReviewed(id, note);
    if (!['current_job_title', 'employee_name', 'employee_code'].includes(field)) {
      return NextResponse.json({ success: false, error: 'هذا التعارض لا يُحسم من هنا' }, { status: 400 });
    }

    const { data: conflict, error: readError } = await supabaseService
      .from('matching_conflicts')
      .select('id, conflict_type, conflict_data, resolved')
      .eq('id', id)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!conflict) return NextResponse.json({ success: false, error: 'التعارض غير موجود' }, { status: 404 });
    if (conflict.resolved) return NextResponse.json({ success: false, error: 'التعارض محسوم بالفعل' }, { status: 409 });

    const data = (conflict.conflict_data || {}) as Record<string, unknown>;
    let employeeId = str(data.employee_id);
    if (!employeeId && str(data.national_id)) {
      const { data: emp } = await supabaseService
        .from('employees_master')
        .select('id')
        .eq('national_id', str(data.national_id))
        .limit(1);
      employeeId = emp && emp[0] ? String(emp[0].id) : '';
    }
    if (!employeeId) return NextResponse.json({ success: false, error: 'لا يوجد سجل ماستر لهذا التعارض' }, { status: 400 });

    const patch =
      field === 'current_job_title' ? { current_job_title: value }
      : field === 'employee_name' ? { employee_name: value }
      : { employee_code: value };
    const { error: updateError } = await supabaseService
      .from('employees_master')
      .update(patch)
      .eq('id', employeeId);
    if (updateError) throw new Error(updateError.message);

    const { error: resolveError } = await supabaseService
      .from('matching_conflicts')
      .update({
        resolved: true,
        resolved_by: 'conflicts-page',
        resolved_at: new Date().toISOString(),
        resolution_action: 'set_from_page',
        resolution_notes: note || `تم اعتماد «${value}» وحفظها في الماستر`,
      })
      .eq('id', id);
    if (resolveError) throw new Error(resolveError.message);

    return NextResponse.json({ success: true, saved: { field, value, employeeId } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'تعذر حفظ القيمة';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
