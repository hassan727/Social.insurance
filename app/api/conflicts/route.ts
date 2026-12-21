import { NextRequest, NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { isVisibleAccountLabel, visibleAccountOf } from '@/lib/visibleAccounts';
import { normalizeArabicText } from '@/lib/arabicText';
import { approveIdentityWrite } from '@/lib/identity/writeGate';

/**
 * GET /api/conflicts
 * The real conflict queue: matching_conflicts, one row per conflict, filtered per account.
 *
 * For each conflict we return:
 *   - the employee it belongs to (name, code, national id, account)
 *   - the value the master holds now and the value the other source holds
 *   - where the conflicting value lives: the import file and its tab, or the sheet tab and row
 *   - every row is actionable: a conflict with an adoptable value gets a field to save
 *     into the master, and a conflict with no adoptable value is reviewed and closed
 *     without touching the master. No row is left as a dead end.
 *
 * POST /api/conflicts
 * Saves the chosen value to the master and marks that one conflict resolved, or
 * records a review with no change.
 */

type FieldName = 'current_job_title' | 'employee_name' | 'employee_code' | 'national_id';

type Emp = {
  id: string;
  employee_name: string | null;
  employee_code: string | null;
  national_id: string | null;
  company_account: string | null;
  current_job_title: string | null;
};

type Spec = {
  label: string;
  /** The sheet column the conflicting value sits under. */
  column: string;
  /** The master column this conflict can be settled into, null when nothing is adoptable. */
  field: FieldName | null;
  current: (data: Record<string, unknown>, emp: Emp | null) => string;
  proposed: (data: Record<string, unknown>) => string;
  /** What the row means when it carries no adoptable value, in the operator's words. */
  reviewNote?: string;
  /** import_code_conflict: only adoptable when the conflict itself records the master code. */
  needsMasterCode?: boolean;
};

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const normValue = (v: string) => v.replace(/[\s\-—_/.]/g, '');

/**
 * Two names for the same person differ in spelling, not in identity.
 * «محمد حمدي عبدالعزيز غنيم» and «محمد حمدي عبد العزيز غنيم» are one man;
 * «محمد حجاج يوسف صادق» and «أحمد محمد عبد الله حسن» are two. A name that
 * shares less than half its words is not a spelling variant, and adopting it
 * would rename the wrong person: the national id is what needs review there.
 */
function namesAlike(a: string, b: string): boolean {
  const tokens = (v: string) => normalizeArabicText(v).replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.length || !tb.length) return false;
  if (ta.join(' ') === tb.join(' ')) return true;
  const setB = new Set(tb);
  const shared = new Set(ta.filter((t) => setB.has(t))).size;
  return shared / Math.max(ta.length, tb.length) >= 0.5;
}

/**
 * One entry per conflict type the database actually holds. Every type is here:
 * a type missing from this map used to fall through as a dead row with its raw
 * English name and no action at all.
 */
const SPEC: Record<string, Spec> = {
  job_title_conflict: {
    label: 'تعارض مسمى وظيفي',
    column: 'الوظيفه',
    field: 'current_job_title',
    current: (_d, emp) => str(emp?.current_job_title),
    proposed: (d) => str(d.actual_job_title),
  },
  import_name_differs: {
    label: 'الاسم في الملف يختلف عن السجل الأساسي للموظف',
    column: 'الاسم',
    field: 'employee_name',
    current: (d, emp) => str(emp?.employee_name) || str(d.master_name),
    proposed: (d) => str(d.file_name),
  },
  import_code_conflict: {
    label: 'الكود يختلف',
    column: 'الكود',
    field: 'employee_code',
    needsMasterCode: true,
    current: (d, emp) => str(d.master_code) || str(emp?.employee_code),
    proposed: (d) => str(d.file_code) || str(d.incoming_employee_code),
    reviewNote:
      'الكود الموجود في الملف مسجل بالفعل لشخص آخر في نفس الحساب، فلا توجد قيمة تُعتمد على هذا الموظف من هنا. الكود يُصحَّح في الورقة نفسه.',
  },
  code_source_disagreement: {
    label: 'الكود يختلف بين مصدرين',
    column: 'الكود',
    field: 'employee_code',
    current: (d) => str(d.master_code),
    proposed: (d) => str(d.other_code),
  },
  code_nid_conflict: {
    label: 'نفس الكود برقمين قوميين',
    column: 'الرقم القومي',
    field: 'national_id',
    current: (d) => str(d.existing_national_id),
    proposed: (d) => str(d.incoming_national_id),
  },
  import_no_national_id: {
    label: 'صف مرتبات بدون رقم قومي',
    column: 'الرقم القومي',
    field: null,
    current: () => '--',
    proposed: (d) => str(d.national_id),
    reviewNote:
      'الصف محفوظ بالكود والاسم فقط، وبدون رقم قومي لا يمكن ربطه بشخص في السجل الأساسي للموظف. الرقم يُضاف في ملف المرتبات نفسه ثم يُرفع الملف من جديد.',
  },
  import_unmatched_person: {
    // One entry per REJECTED row (2026-12-19): the reason travels in the case, so
    // «حالات للمراجعة» equals the rejected rows instead of a mystery smaller number.
    label: 'صف لم يُستورد — يحتاج مراجعة',
    column: 'السبب',
    field: null,
    current: () => '--',
    proposed: (d) => str(d.reason) || str(d.national_id) || str(d.employee_code),
    reviewNote:
      'الصف اترفض وقت الاستيراد والسبب مكتوب في الحالة نفسها. يُصحَّح في الملف أو في السجل الأساسي ثم يُرفع الصف تاني.',
  },
  register_code_taken: {
    label: 'كود مستخدم بالفعل',
    column: 'الكود',
    field: null,
    current: () => '--',
    proposed: (d) => str(d.code),
    reviewNote:
      'الكود مسجل لشخص آخر في تابات الحساب، فلم يُسجَّل هذا الشخص برقم وظيفي مكرر. الكود يُراجع في الورقة.',
  },
  register_bad_or_missing_nid: {
    label: 'رقم قومي ناقص أو غير صحيح',
    column: 'الرقم القومي',
    field: null,
    current: () => '--',
    proposed: (d) => str(d.national_id),
    reviewNote: 'الرقم القومي في الورقة ناقص أو غير صحيح، فلم يُسجَّل الشخص. الرقم يُصحَّح في الورقة.',
  },
  s6_without_end_date: {
    label: 'استمارة س٦ بدون تاريخ نهاية',
    column: 'تاريخ نهاية الاشتراك',
    field: null,
    current: () => '--',
    proposed: () => '--',
    reviewNote:
      'الاستمارة س٦ لا تحتوي على تاريخ نهاية الاشتراك. تظل مفتوحة لحين المراجعة، ولا يمكن تعديل قيمتها من هذه الصفحة.',
  },
  termination_reason_conflict: {
    label: 'يوجد اختلاف بين المصادر في سبب إنهاء الخدمة. يجب مراجعة الأسباب واعتماد سبب واحد دون اعتماد تلقائي.',
    column: 'يوجد اختلاف بين المصادر في سبب إنهاء الخدمة. يجب مراجعة الأسباب واعتماد سبب واحد دون اعتماد تلقائي.',
    field: null,
    current: () => '--',
    proposed: () => '--',
    reviewNote:
      'يوجد اختلاف بين المصادر في سبب إنهاء الخدمة. يجب مراجعة الأسباب واعتماد سبب واحد دون اعتماد تلقائي.',
  },
  cross_account_national_id: {
    label: 'رقم قومي لموظف في الشركة الأخرى',
    column: 'الرقم القومي',
    field: null,
    current: () => '--',
    proposed: (d) => str(d.national_id),
    reviewNote:
      'الرقم القومي مسجل بالفعل لموظف في الشركة الأخرى، فلم يُنقل ولا تغيرت بياناته. النقل بين الشركتين قرار مراجعة صريح.',
  },
  duplicate_person_variant: {
    label: 'رقم قومي مكرر لنفس الشخص',
    column: 'الكود',
    field: null,
    current: () => '--',
    proposed: (d) => `${str(d.keep_national_id)}${d.keep_code ? ` — كود ${str(d.keep_code)}` : ''}`,
    reviewNote: 'الرقم المكرر لا يحمل بيانات، والرقم الآخر هو الذي يحملها. لا دمج ولا حذف من هنا.',
  },
  no_code_anywhere: {
    label: 'بلا كود في أي مصدر',
    column: 'الكود',
    field: null,
    current: () => '--',
    proposed: () => 'لا يوجد رقم وظيفي في أي مصدر',
    reviewNote: 'لا يوجد رقم وظيفي لهذا الرقم في السجل الأساسي للموظف ولا في وارد التأمينات ولا في الريزاين ولا في المرتبات.',
  },
  namesake_person_review: {
    label: 'اسمان متشابهان لشخصين',
    column: 'الاسم',
    field: null,
    current: () => '--',
    proposed: (d) => str(d.other_national_id),
    reviewNote:
      'اسمان متشابهان لشخصين مختلفين، برقم قومي وكود مختلفين. لا دمج ولا حذف، والمراجعة فقط.',
  },
  import_empty_row_only: {
    label: 'صف مرتبات بدون بيانات',
    column: '',
    field: null,
    current: () => '--',
    proposed: () => '--',
    reviewNote: 'صف فارغ في ملف المرتبات. لا يوجد ما يُعتمد.',
  },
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

    // ── The import batch behind each conflict ────────────────────────────────
    // A payroll conflict names the batch it came from, not a sheet tab. The batch
    // carries the file name, the tab, the month and the account, which is exactly
    // the provenance the operator asked for, and it settles the account for the
    // rows that used to show as «—» and disappear from every per-account filter.
    const importIds = [...new Set(all.map((c) => str(c.conflict_data?.import_id)).filter((v) => v.length === 36))];
    type ImportLog = { id: string; file_name: string | null; sheet_name: string | null; period_year: number | null; period_month: number | null; account_id: number | null; source_type: string | null; created_at: string | null };
    const importLogs = new Map<string, ImportLog>();
    for (const part of chunk(importIds, 100)) {
      const { data } = await supabaseService
        .from('import_logs')
        .select('id, file_name, sheet_name, period_year, period_month, account_id, source_type, created_at')
        .in('id', part);
      for (const r of (data || []) as ImportLog[]) importLogs.set(r.id, r);
    }
    const accountCodeById = new Map<number, string>([[1, 'EG'], [2, 'MG']]);

    const accountOf = (c: ConflictRow): string => {
      const data = (c.conflict_data || {}) as Record<string, unknown>;
      const fromMaster = masterAccount.get(nidOf(c));
      if (fromMaster) return fromMaster;
      const declared = str(data.company_account) || str(data.account);
      if (declared) return declared;
      const log = importLogs.get(str(data.import_id));
      if (log?.account_id) return accountCodeById.get(log.account_id) ?? '';
      return '';
    };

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
      const spec = SPEC[c.conflict_type];
      const empId = str(data.employee_id);
      const emp = (empId ? byId.get(empId) : undefined) || byNid.get(str(data.national_id)) || null;
      const empAccount = str(emp?.company_account) || str(data.company_account) || accountOf(c);
      const allowedSheets = ACCOUNT_SHEET_IDS[empAccount] || [];
      const column = spec?.column || '';

      const declared = (Array.isArray(data.sources) ? data.sources : []) as Array<{ value?: string | null; source?: string; sheet?: string | null; row?: number | null; lastImport?: string | null }>;
      const declaredProvenance = declared
        .filter((x) => x && x.source)
        .map((x) => ({
          sheet: str(x.sheet),
          row: Number(x.row) || 0,
          column,
          lastImport: x.lastImport ? str(x.lastImport) : null,
          rowDate: null as string | null,
          source: str(x.source),
          value: str(x.value),
        }));

      // The import batch the row came from: file, tab, month. This is the only
      // location a payroll conflict has, and it is the one the operator can open.
      const log = importLogs.get(str(data.import_id));
      const batchProvenance = log
        ? [{
            sheet: str(log.sheet_name) || 'الملف كله',
            row: 0,
            column,
            lastImport: log.created_at ? str(log.created_at) : null,
            rowDate: null as string | null,
            source: [str(log.file_name) || 'ملف مستورد', log.period_year && log.period_month ? `${log.period_month}/${log.period_year}` : ''].filter(Boolean).join(' — '),
            value: '',
          }]
        : [];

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
          column,
          lastImport: r.dynamic_sheets?.last_import_date || null,
          rowDate: r.updated_at || null,
          source: '',
          value: '',
        }))
        .filter((p, i, arr) => arr.findIndex((x) => x.sheet === p.sheet && x.row === p.row) === i)
        .sort((a, b) => a.sheet.localeCompare(b.sheet, 'ar'));
      const provenance = [...declaredProvenance, ...batchProvenance, ...fromMirror];

      const currentValue = spec ? spec.current(data, emp) : '';
      const proposedValue = spec ? spec.proposed(data) : '';

      // Can this conflict be settled into a master column from this page?
      let field: FieldName | null = spec?.field ?? null;
      if (field && spec?.needsMasterCode && !str(data.master_code)) field = null;
      if (field && (!currentValue || !proposedValue)) field = null;
      // Two values that already agree are not a conflict any more: the row is closed
      // by review, never by writing the same value again over the master.
      const alreadyMatches = Boolean(currentValue && proposedValue && normValue(currentValue) === normValue(proposedValue));
      if (alreadyMatches) field = null;
      // A file name that is a different person altogether is an identity problem,
      // not a spelling one: it is reviewed, never written over the master name.
      const identityMismatch =
        c.conflict_type === 'import_name_differs' && !alreadyMatches && Boolean(currentValue && proposedValue) && !namesAlike(currentValue, proposedValue);
      if (identityMismatch) field = null;

      const reviewNote = alreadyMatches
        ? 'السجل الأساسي للموظف يحمل هذه القيمة بالفعل، فالتعارض قديم. المراجعة تغلقه دون تغيير أي شيء.'
        : identityMismatch
          ? 'الاسم في الملف لشخص آخر، وليس اختلافًا في الكتابة. لا يُعتمد الاسم من هنا؛ الرقم القومي هو ما يحتاج مراجعة.'
          : !field
            ? spec?.reviewNote || 'هذا التعارض للمراجعة فقط، ولا تُعتمد منه قيمة في السجل الأساسي للموظف.'
            : '';

      return {
        id: c.id,
        type: c.conflict_type,
        typeLabel: spec?.label || c.conflict_type,
        account: visibleAccountOf(empAccount) || empAccount || '--',
        field,
        canReview: !field,
        reviewNote,
        alreadyMatches,
        employee: emp
          ? { id: emp.id, name: emp.employee_name, code: emp.employee_code, nationalId: emp.national_id, account: emp.company_account }
          : { id: null, name: str(data.employee_name) || null, code: str(data.employee_code) || null, nationalId: str(data.national_id) || null, account: empAccount || null },
        currentValue: currentValue || '--',
        proposedValue: proposedValue || '--',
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
 * Closing a conflict with no master change. The operator looked, and the value
 * stays where it is: a duplicate variant, a person with no code, a payroll row
 * with no national id, or a conflict the master already agrees with. This writes
 * no value into employees_master, merges nobody and deletes nobody.
 */
async function markReviewed(id: string, note: string) {
  const { data: conflict, error } = await supabaseService
    .from('matching_conflicts')
    .select('id, resolved')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!conflict) return NextResponse.json({ success: false, error: 'التعارض غير موجود' }, { status: 404 });
  if (conflict.resolved) return NextResponse.json({ success: false, error: 'التعارض محسوم بالفعل' }, { status: 409 });
  const { error: resolveError } = await supabaseService
    .from('matching_conflicts')
    .update({
      resolved: true,
      resolved_by: 'conflicts-page',
      resolved_at: new Date().toISOString(),
      resolution_action: 'reviewed_no_change',
      resolution_notes: note || 'تمت المراجعة ولم يُغيَّر شيء في السجل الأساسي للموظف',
    })
    .eq('id', id);
  if (resolveError) throw new Error(resolveError.message);
  return NextResponse.json({ success: true, reviewed: { id } });
}

const ADOPTABLE: FieldName[] = ['current_job_title', 'employee_name', 'employee_code', 'national_id'];

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const id = str(body.id);
    const field = str(body.field) as FieldName;
    const value = str(body.value);
    const note = str(body.note);

    if (!id) return NextResponse.json({ success: false, error: 'معرّف التعارض مطلوب' }, { status: 400 });
    if (str(body.action) === 'reviewed') return markReviewed(id, note);
    if (!ADOPTABLE.includes(field)) {
      return NextResponse.json({ success: false, error: 'هذا التعارض لا يُحسم من هنا' }, { status: 400 });
    }
    if (!value) return NextResponse.json({ success: false, error: 'لا توجد قيمة تُعتمد' }, { status: 400 });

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
    if (!employeeId && field === 'national_id' && str(data.existing_national_id)) {
      const { data: emp } = await supabaseService
        .from('employees_master')
        .select('id')
        .eq('national_id', str(data.existing_national_id))
        .limit(1);
      employeeId = emp && emp[0] ? String(emp[0].id) : '';
    }
    if (!employeeId) return NextResponse.json({ success: false, error: 'لا يوجد السجل الأساسي للموظف لهذا التعارض' }, { status: 400 });

    // A national id is a person's identity: it must be 14 digits and must not
    // already belong to someone else in the master.
    // Every identity value written from this page passes the one gate first.
    const approved = approveIdentityWrite({
      route: 'app/api/conflicts',
      nationalId: field === 'national_id' ? value : null,
      name: field === 'employee_name' ? value : undefined,
      requireNationalId: field === 'national_id',
    });
    if (!approved.ok) {
      return NextResponse.json({ success: false, error: approved.reason }, { status: 400 });
    }
    let finalValue = approved.name ?? value;
    if (field === 'national_id') {
      const digits = String(approved.nationalId);
      if (digits.length !== 14) {
        return NextResponse.json({ success: false, error: 'الرقم القومي لازم يكون 14 رقم' }, { status: 400 });
      }
      const { data: other } = await supabaseService
        .from('employees_master')
        .select('id, employee_name')
        .eq('national_id', digits)
        .neq('id', employeeId)
        .limit(1);
      if (other && other.length > 0) {
        return NextResponse.json(
          { success: false, error: `الرقم ${digits} مسجل بالفعل للموظف ${str((other[0] as { employee_name?: string }).employee_name)}` },
          { status: 409 }
        );
      }
      finalValue = digits;
    }

    const patch =
      field === 'current_job_title' ? { current_job_title: finalValue }
      : field === 'employee_name' ? { employee_name: finalValue }
      : field === 'national_id' ? { national_id: finalValue }
      : { employee_code: finalValue };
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
        resolution_notes: note || `تم اعتماد «${finalValue}» وحفظها في السجل الأساسي للموظف`,
      })
      .eq('id', id);
    if (resolveError) throw new Error(resolveError.message);

    return NextResponse.json({ success: true, saved: { field, value: finalValue, employeeId } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'تعذر حفظ القيمة';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
