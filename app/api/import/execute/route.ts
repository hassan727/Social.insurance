import { getOfficialPrintRecord } from '@/lib/officialPrintRecord';
import { codeFromRawRow } from '@/lib/employeeCode';
import { normCode } from '@/lib/monthLighting';
import { NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { SourceType } from '@/lib/excelParser';
import { supabaseService } from '@/lib/supabaseServer';
import { readUploadedFile } from '@/lib/uploadedFile';

export const maxDuration = 300;
import { cleanNationalId } from '@/lib/smartImportService';
import { invalidateReportsCache } from '@/lib/reportsEngine';
import type { Json } from '@/types/supabase';

function normalizeArabicText(text: string): string {
  if (!text) return '';
  return text
    .trim()
    .replace(/[أإآء]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

// Resolve an operator-selected account against company_accounts (id, code, or alias).
// Returns null when unknown/ambiguous — callers must reject, never default.
type AccountRow = { id: number; account_code: string; aliases: string[] | null };
let accountsCache: { at: number; rows: AccountRow[] } | null = null;
// One query for all accounts (cached 30s), never one query per row: a 5,000-row sheet
// with a company column used to make 5,000 sequential round trips.
async function loadAccounts(): Promise<AccountRow[] | null> {
  if (accountsCache && Date.now() - accountsCache.at < 30000) return accountsCache.rows;
  const { data, error } = await supabaseService
    .from('company_accounts')
    .select('id, account_code, aliases')
    .eq('is_active', true);
  if (error || !data) return null;
  accountsCache = { at: Date.now(), rows: data as AccountRow[] };
  return accountsCache.rows;
}

async function resolveAccount(raw: string): Promise<{ id: number; code: string } | null> {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const data = await loadAccounts();
  if (!data) return null;
  const asNum = Number(trimmed);
  const lowered = trimmed.toLowerCase();
  const match = data.find((a) =>
    (Number.isInteger(asNum) && a.id === asNum) ||
    a.account_code.toLowerCase() === lowered ||
    (Array.isArray(a.aliases) && a.aliases.some((al: string) => al.trim().toLowerCase() === lowered))
  );
  return match ? { id: match.id, code: match.account_code } : null;
}

async function resolveAccountId(raw: string): Promise<number | null> {
  const resolved = await resolveAccount(raw);
  return resolved ? resolved.id : null;
}

type Progress = (p: { stage: 'read' | 'save' | 'master' | 'finish'; done: number; total: number }) => void;

async function runImport(request: Request, progress: Progress) {
  try {
    const formData = await request.formData();
    const inlineFile = formData.get('file') as File | null;
    const hasFile = !!inlineFile || !!formData.get('storage_path');
    const importDateISO = new Date().toISOString().slice(0, 10); // the real import day, never typed in
    // The print's own date comes from the print record (the file and the date printed on it).
    const printDateISO = (await getOfficialPrintRecord())?.print_date || '';
    const uploadedName = inlineFile?.name || String(formData.get('file_name') || 'upload.xlsx');
    const sourceType = formData.get('source_type') as SourceType | null;
    const sheetName = formData.get('sheet_name') as string | null;
    const mappingJson = formData.get('column_mapping') as string | null;
    const yearStr = formData.get('period_year') as string | null;
    const monthStr = formData.get('period_month') as string | null;
    const accountRaw = formData.get('company_account') as string | null;
    const previewOnly = formData.get('preview') === 'true';

    if (!hasFile || !sourceType || !mappingJson) {
      return NextResponse.json({ error: 'البيانات المرسلة غير مكتملة' }, { status: 400 });
    }

    let columnMapping: Record<string, string> = {};
    try {
      columnMapping = JSON.parse(mappingJson);
    } catch {
      return NextResponse.json({ error: 'صيغة خريطة الأعمدة غير صالحة' }, { status: 400 });
    }

    const periodYear = yearStr ? parseInt(yearStr, 10) : null;
    const periodMonth = monthStr ? parseInt(monthStr, 10) : null;

    if ((sourceType === 'monthly_payroll' || sourceType === 'monthly_insurance') && (!periodYear || !periodMonth)) {
      return NextResponse.json({ error: 'يجب تحديد السنة والشهر لملفات المرتبات والتأمينات الشهرية' }, { status: 400 });
    }

    // Account context is mandatory for monthly imports — explicit operator
    // selection, validated server-side. No default, no filename inference.
    // The account is chosen by the operator for EVERY upload type. No default, no filename inference,
    // and a row's own Account cell can never override it.
    let accountId: number | null = null;
    if (!accountRaw || !accountRaw.trim()) {
      return NextResponse.json({ error: 'يجب اختيار الحساب (الشركة) صراحةً قبل أي رفع' }, { status: 400 });
    }
    accountId = await resolveAccountId(accountRaw);
    if (accountId === null) {
      return NextResponse.json({ error: 'الحساب المحدد غير معروف. أضفه أولاً في الحسابات أو راجع الإدخال — لا يوجد افتراض تلقائي.' }, { status: 400 });
    }
    const selectedAccountCode: string | null = (await resolveAccount(accountRaw))?.code ?? null;

    // Check for previous import — scoped to the SAME account + period, so one
    // company's re-import never touches another company's data.
    const up = await readUploadedFile(formData);
    if ('error' in up) return NextResponse.json({ error: up.error }, { status: up.status });
    const buffer = up.buffer;
    const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, cellText: true, raw: false });

    const targetSheetName = sheetName && workbook.SheetNames.includes(sheetName)
      ? sheetName
      : workbook.SheetNames[0];

    const worksheet = workbook.Sheets[targetSheetName];
    if (!worksheet) {
      return NextResponse.json({ error: 'الصفحة المحددة غير موجودة' }, { status: 400 });
    }

    const rawData = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });

    if (rawData.length === 0) {
      return NextResponse.json({ error: 'الملف لا يحتوي على بيانات' }, { status: 400 });
    }

    let headerRowIndex = 0;
    while (headerRowIndex < rawData.length && (!rawData[headerRowIndex] || (rawData[headerRowIndex] as unknown[]).length === 0)) {
      headerRowIndex++;
    }

    const headers = (rawData[headerRowIndex] as unknown[]).map((h) => String(h || '').trim());
    const headerIndexMap: Record<string, number> = {};
    // A header name can appear in more than one column (e.g. the national ID twice): keep all of them.
    const headerAllIdx: Record<string, number[]> = {};
    headers.forEach((h, idx) => {
      headerIndexMap[h] = idx;
      (headerAllIdx[h] = headerAllIdx[h] || []).push(idx);
    });

    const dataRows = rawData.slice(headerRowIndex + 1);
    const totalRowsRead = dataRows.length;
    progress({ stage: 'read', done: totalRowsRead, total: totalRowsRead });

    // Uploads are updates: the database keeps one row per person per period/request
    // (unique locks) and import_source_records() upserts. Nothing is deleted or replaced.
    const overwriteNotes: string[] = [];

    // Create import log record first (a preview writes nothing, so no log)
    let importId: string | null = null;
    if (!previewOnly) {
      const { data: logEntry, error: logError } = await supabaseService
        .from('import_logs')
        .insert({
          source_type: sourceType,
          file_name: uploadedName,
          sheet_name: targetSheetName,
          period_year: periodYear,
          period_month: periodMonth,
          account_id: accountId,
          total_rows_read: totalRowsRead,
          column_mapping: columnMapping,
        })
        .select('id')
        .single();

      if (logError || !logEntry) {
        return NextResponse.json({ error: 'فشل إنشاء سجل عملية الاستيراد: ' + (logError?.message || '') }, { status: 500 });
      }
      importId = logEntry.id;
    }
    let rowsAccepted = 0;
    let rowsRejected = 0;
    let rowsNeedingReview = 0;
    const rejectedReasons: string[] = [...overwriteNotes];
    // Row-account resolution (confirmed mixed-source model): an explicit
    // الشركه/الشركة cell on incoming-insurance / official-print rows wins over
    // the operator-selected account; a blank or unknown cell on a sheet that
    // HAS a company column is fail-closed review, never the operator default.
    const recRowAccount = new Map<object, number | null>();
    const unresolvedCompanyRecs = new Set<object>();
    // Helper to get mapped value
    const getVal = (row: unknown[], key: string): string => {
      const colHeader = columnMapping[key];
      if (!colHeader) return '';
      const idxs = headerAllIdx[colHeader] || (headerIndexMap[colHeader] !== undefined ? [headerIndexMap[colHeader]] : []);
      // Same header in several columns: the first column that actually has a value wins.
      for (const idx of idxs) {
        if (idx < 0 || idx >= row.length) continue;
        const val = row[idx];
        const t = val !== null && val !== undefined ? String(val).trim() : '';
        if (t !== '') return t;
      }
      return '';
    };

    // Prepare records
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const recordsToInsert: any[] = [];

    for (let r = 0; r < dataRows.length; r++) {
      const row = dataRows[r];
      if (!row || row.length === 0 || row.every((c) => c === '' || c === null || c === undefined)) {
        continue; // skip blank row silently
      }

      const rawRowObj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        rawRowObj[h] = row[idx] !== null && row[idx] !== undefined ? String(row[idx]).trim() : '';
      });

      const empCode = getVal(row, 'employee_code');
      const empName = getVal(row, 'employee_name');
      // Identity is the 14-digit national ID ONLY (user rule). Conservative
      // cleaning: Arabic-Indic digits translated, documented Excel forms
      // permitted; malformed tokens become null (review), never blind-stripped.
      const natId = cleanNationalId(getVal(row, 'national_id') || rawRowObj['الرقم القومى 2'] || rawRowObj['الرقم القومي']) || '';

      // Rule: Do not invent missing IDs, but row must have at least one valid identifier (code, national_id, or name)
      if (!empCode && !empName && !natId) {
        rowsRejected++;
        if (rejectedReasons.length < 5) {
          rejectedReasons.push(`الصف ${r + 2}: لا يحتوي على أي معرّف (كود أو رقم قومي أو اسم).`);
        }
        continue;
      }
      if (natId.length !== 14) rowsNeedingReview++;

      if (sourceType === 'incoming_insurance' || (sourceType as string) === 'official_insurance_print') {
        const isOfficialPrint = (sourceType as string) === 'official_insurance_print';
        const insWage = getVal(row, 'insurance_salary') || rawRowObj['قيمة الاجر'] || rawRowObj['الاجر التأمينى'] || '';
        const insJob = getVal(row, 'insurance_job_title') || rawRowObj['المهنة'] || rawRowObj['المهنه'] || null;
        const formT = getVal(row, 'form_type') || (isOfficialPrint ? 'برنت تأمينات رسمي' : null);

        // The row always belongs to the account the operator chose. A row whose own company cell names a
        // DIFFERENT account is not loaded: it goes to the review list (never silently moved or overridden).
        const rowAccountId: number | null = accountId;
        const rowAccountCode: string | null = selectedAccountCode;
        let rowCompanyUnresolved = false;
        const rawAccCell = (rawRowObj['الشركة'] || rawRowObj['الشركه'] || '').trim();
        if (rawAccCell) {
          const ra = await resolveAccount(rawAccCell);
          if (!ra || ra.id !== accountId) rowCompanyUnresolved = true;
        }
        if (rowCompanyUnresolved) {
          rowsNeedingReview++;
          if (!previewOnly) await supabaseService.from('matching_conflicts').insert({
            conflict_type: 'row_company_differs_from_selected',
            conflict_data: {
              source_type: sourceType,
              employee_name: empName || null,
              employee_code: empCode || null,
              national_id: natId || null,
              row_company_raw: rawAccCell || null,
              action_required: 'شركة الصف تختلف عن الحساب الذي اخترته للملف — لم يُحمَّل الصف؛ تحتاج مراجعة',
            },
            resolved: false,
          });
        }

        const incomingRec = {
          import_id: importId,
          employee_code: empCode || getVal(row, 'employee_code') || rawRowObj['رقم الاداء'] || null,
          employee_name: empName || getVal(row, 'employee_name') || rawRowObj['اسم المؤمن عليه '] || rawRowObj['اسم المؤمن عليه'] || null,
          national_id: natId || cleanNationalId(rawRowObj['الرقم القومى 2'] || rawRowObj['الرقم القومي']) || null,
          job_title: getVal(row, 'job_title') || null,
          status: getVal(row, 'status') || rawRowObj['الحاله '] || rawRowObj['الحالة'] || null,
          // Resolved canonical row account (explicit cell wins); null when
          // unresolved (review) or when the sheet has no company column.
          company_account: rowAccountCode,
          insurance_number: getVal(row, 'insurance_number') || rawRowObj['الرقم التأميني للمؤمن علية'] || rawRowObj['الرقم التاميني للمؤمن علية'] || null,
          insurance_status: getVal(row, 'insurance_status') || (isOfficialPrint ? 'مؤمن عليه' : null), // the print itself says the person is insured
          termination_reason: getVal(row, 'termination_reason') || null,
          form_type: formT,
          insurance_job_title: insJob,
          subscription_start_date: getVal(row, 'subscription_start_date') || rawRowObj['تاريخ بداية المده'] || rawRowObj['تاريخ بداية المدة'] || null,
          subscription_end_date: getVal(row, 'subscription_end_date') || null,
          supply_method: getVal(row, 'supply_method') || (isOfficialPrint ? 'سيستم التأمينات الاجتماعية' : null),
          crm_number: getVal(row, 'crm_number') || null,
          record_date: getVal(row, 'record_date') || (isOfficialPrint ? (printDateISO || importDateISO) : null),
          note: insWage ? `الأجر التأميني: ${insWage}` : (getVal(row, 'note') || null),
          raw_data: rawRowObj,
        };
        recordsToInsert.push(incomingRec);
        recRowAccount.set(incomingRec, rowAccountId);
        if (rowCompanyUnresolved) unresolvedCompanyRecs.add(incomingRec);
      } else if (sourceType === 'res') {
        recordsToInsert.push({
          import_id: importId,
          employee_code: empCode || null,
          employee_name: empName || null,
          national_id: natId || null,
          resignation_date: getVal(row, 'resignation_date') || null,
          last_working_day: getVal(row, 'last_working_day') || null,
          resignation_type: getVal(row, 'resignation_type') || null,
          insurance_supply_type: getVal(row, 'insurance_supply_type') || null,
          supply_date: getVal(row, 'supply_date') || null,
          raw_data: rawRowObj,
        });
      } else if (sourceType === 'monthly_payroll') {
        recordsToInsert.push({
          import_id: importId,
          period_year: periodYear!,
          period_month: periodMonth!,
          account_id: accountId!,
          employee_code: empCode || null,
          national_id: natId || null,
          employee_name: empName || null,
          attendance_days: getVal(row, 'attendance_days') || null,
          job_title: getVal(row, 'job_title') || null,
          region: getVal(row, 'region') || null,
          department: getVal(row, 'department') || null,
          sap_code: getVal(row, 'sap_code') || null,
          review_status: getVal(row, 'review_status') || null,
          note: getVal(row, 'note') || null,
          raw_data: rawRowObj,
        });
      } else if (sourceType === 'monthly_insurance') {
        recordsToInsert.push({
          import_id: importId,
          period_year: periodYear!,
          period_month: periodMonth!,
          account_id: accountId!,
          employee_code: empCode || null,
          employee_name: empName || null,
          national_id: natId || null,
          insurance_number: getVal(row, 'insurance_number') || null,
          job_title: getVal(row, 'job_title') || null,
          region: getVal(row, 'region') || null,
          department: getVal(row, 'department') || null,
          sap_code: getVal(row, 'sap_code') || null,
          raw_data: rawRowObj,
        });
      }

      rowsAccepted++;
    }

    // Write through the database's single write path: one row per person per
    // period/request (unique locks), re-uploads update, rows that carry only a
    // national ID are skipped, unmatched people / name or code differences go to
    // the review list (matching_conflicts). previewOnly returns the counts and writes nothing.
    const targetTable =
      sourceType === 'incoming_insurance' || (sourceType as string) === 'official_insurance_print'
        ? 'incoming_insurance_records'
        : sourceType === 'res'
        ? 'resignation_records'
        : sourceType === 'monthly_payroll'
        ? 'monthly_payroll_records'
        : 'monthly_insurance_records';

    const importCounts = {
      new: 0, updated: 0, unchanged: 0, skipped_national_id_only: 0, repeats_in_same_file: 0,
      review: {} as Record<string, number>,
    };
    // Person linking is a whole-database reconciliation, not a step of one batch.
    // It used to run inside import_source_records on every 1,000-row call and
    // cost 10.2 s of the 8 s statement budget by itself (measured 2026-12-07 on
    // the month-11 payroll file), so it runs once here, before the batches, and
    // the function only maps each batch row to the identifiers it just linked.
    const { error: linkBeforeSaveErr } = await (supabaseService as any).rpc('link_source_person_ids');
    if (linkBeforeSaveErr) throw new Error(`ربط الأشخاص قبل الحفظ فشل: ${linkBeforeSaveErr.message}`);

    const RPC_CHUNK = 1000;
    for (let i = 0; i < recordsToInsert.length; i += RPC_CHUNK) {
      const chunk = recordsToInsert.slice(i, i + RPC_CHUNK);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: res, error: rpcErr } = await (supabaseService as any).rpc('import_source_records', {
        p_table: targetTable, p_import_id: importId, p_rows: chunk, p_preview: previewOnly,
        // The re-link already ran once for this import, above. Without this the
        // batch would repeat the whole-database reconciliation (20261207130000).
        p_link_done: true,
      });
      if (rpcErr) {
        throw new Error(`خطأ أثناء حفظ الدفعة (${i + 1} إلى ${i + chunk.length}): ${rpcErr.message}`);
      }
      progress({ stage: 'save', done: Math.min(i + chunk.length, recordsToInsert.length), total: recordsToInsert.length });
      importCounts.new += res.new || 0;
      importCounts.updated += res.updated || 0;
      importCounts.unchanged += res.unchanged || 0;
      importCounts.skipped_national_id_only += res.skipped_national_id_only || 0;
      importCounts.repeats_in_same_file += res.repeats_in_same_file || 0;
      for (const [k, v] of Object.entries((res.review || {}) as Record<string, number>)) {
        importCounts.review[k] = (importCounts.review[k] || 0) + v;
      }
    }

    if (previewOnly) {
      return NextResponse.json({
        preview: true,
        totalRowsRead,
        counts: importCounts,
        rejectedReasons,
      });
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // SYNC WITH EMPLOYEES_MASTER (DYNAMIC ENTERPRISE UNIFICATION)
    // ═══════════════════════════════════════════════════════════════════════════
    try {
      const { data: existingEmps } = await supabaseService
        .from('employees_master')
        .select('id, company_account, account_id, employee_code, national_id, employee_name, current_job_title, consolidated_data');

      interface EmpMasterLookup {
        id: string;
        company_account: string;
        account_id: number | null;
        employee_code: string | null;
        national_id: string | null;
        employee_name: string;
        current_job_title?: string | null;
        consolidated_data: Json;
      }

      // Identity matching is by 14-digit national ID ONLY (user rule): no
      // insurance-number / employee-code / name fallback maps.
      const byNatId = new Map<string, EmpMasterLookup>();
      const byNatIdAccount = new Map<string, EmpMasterLookup>();
      // Code map for CONTRADICTION DETECTION ONLY (never matching): the same
      // account+code under a different NID is a conflict, not a merge target.
      const byCodeAccountDetect = new Map<string, EmpMasterLookup>();

      (existingEmps || []).forEach((emp) => {
        if (emp.national_id && String(emp.national_id).trim().length === 14) {
          const n = String(emp.national_id).trim();
          byNatId.set(n, emp);
          if (emp.account_id !== null && emp.account_id !== undefined) {
            byNatIdAccount.set(`${emp.account_id}:${n}`, emp);
          }
        }
        if (emp.employee_code && String(emp.employee_code).trim()) {
          const c = String(emp.employee_code).trim();
          if (emp.account_id !== null && emp.account_id !== undefined) {
            byCodeAccountDetect.set(`${emp.account_id}:${c}`, emp);
          }
        }
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const employeesToInsert: Array<Record<string, any>> = [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const employeesToUpdate: Array<{ id: string; data: Record<string, any> }> = [];

      for (const rec of recordsToInsert) {
        // Rows whose company could not be resolved on a mixed source already
        // carry a review conflict; they never touch employees_master.
        if (unresolvedCompanyRecs.has(rec)) continue;
        // Row Account (explicit cell) wins; otherwise the operator default.
        const rowAccountId: number | null = recRowAccount.has(rec) ? (recRowAccount.get(rec) ?? null) : accountId;
        const raw = (rec.raw_data as Record<string, string>) || {};
        // A code that exists in the row is never lost. Different files name the
        // column differently (الكود in the warad sheet, رقم الاداء in برنت العمالة,
        // employee_code in an export), so read every known spelling before giving
        // up. An empty answer stays empty: the app then says there is no code.
        const code = normCode(rec.employee_code) || codeFromRawRow(raw);
        let nid = (rec.national_id ? String(rec.national_id).trim() : '') || raw['الرقم القومي'] || raw['القومي'] || '';
        const name = (rec.employee_name ? String(rec.employee_name).trim() : '') || raw['الاسم'] || '';
        const acc = (rec.company_account ? String(rec.company_account).trim() : '') || raw['الشركة'] || raw['الشركه'] || '';

        let validNid = !!nid && nid.length === 14;
        let reviewReason: string | null = null;
        if (!validNid) {
          // Row without a valid 14-digit ID: find the person inside THIS account by
          // code + cleaned name, or a unique full name (3+ words). Never code alone,
          // never a shared name. Skip fully empty " - " rows. Else review with a reason.
          const { data: resolved } = await supabaseService.rpc('resolve_person_without_nid', {
            p_account_id: rowAccountId, p_code: code || null, p_name: name || null, p_raw_nid: nid || null,
          });
          const r0 = Array.isArray(resolved) ? resolved[0] : null;
          if (r0 && r0.basis === 'skip_empty_row') continue;
          if (r0 && r0.national_id) {
            rec.raw_data = { ...raw, nid_as_written: nid || null, nid_match_basis: r0.basis };
            nid = String(r0.national_id);
            validNid = true;
          } else {
            reviewReason = (r0 && r0.reason) || null;
          }
        }
        let matched: EmpMasterLookup | null = null;
        // Match by national ID. A row without a valid ID is resolved above by code+name
        // inside the account (or unique full name). Same code with a different NID must NEVER merge.
        if (validNid) {
          matched = byNatIdAccount.get(`${rowAccountId}:${nid}`) || null;
          if (!matched) {
            const anyAcc = byNatId.get(nid) || null;
            if (anyAcc) {
              if (anyAcc.account_id === null || anyAcc.account_id === undefined) {
                // Legacy master with no account stamp: claimable by this account.
                matched = anyAcc;
              } else {
                // Same NID in a DIFFERENT account: never merge across accounts —
                // review, per the same fail-closed guard as the smart import.
                await supabaseService.from('matching_conflicts').insert({
                  conflict_type: 'cross_account_national_id',
                  conflict_data: {
                    source_type: sourceType,
                    employee_id: anyAcc.id,
                    national_id: nid,
                    employee_name: name,
                    master_company_account: anyAcc.company_account,
                    import_company_account: acc,
                    action_required: 'نفس الرقم القومي موجود في حساب آخر — لم تُدمج البيانات؛ يحتاج مراجعة',
                  },
                  resolved: false,
                });
                continue;
              }
            }
          }
        }

        const now = new Date().toISOString();

        if (matched) {
          const oldConsolidated = (matched.consolidated_data as Record<string, unknown>) || {};
          const financialLedger = (oldConsolidated.financial_ledger as Record<string, Record<string, unknown>>) || {
            salaries_by_month: {},
            attendance_by_month: {},
            ins_wages_by_month: {},
          };

          // Blank cell = no data (skipped); an EXPLICIT 0 is meaningful and recorded.
          const cellNum = (v: unknown): number | null => { if (v === undefined || v === null || String(v).trim() === '') return null; const n = parseFloat(String(v).replace(/[^0-9.-]/g, '')); return isNaN(n) ? null : n; };
          if (sourceType === 'monthly_payroll' && periodMonth) {
            const salaryHdr = columnMapping['salary']; const salary = salaryHdr && raw[salaryHdr] !== undefined && String(raw[salaryHdr]).trim() !== '' ? cellNum(raw[salaryHdr]) : cellNum(raw['الراتب'] ?? raw['اجمالي المستحق'] ?? raw['صافى التحويل'] ?? raw['الاجر الشامل']);
            const att = cellNum(rec.attendance_days ?? raw['عدد ايام الحضور']);
            if (salary !== null) financialLedger.salaries_by_month[String(periodMonth)] = salary;
            if (att !== null) financialLedger.attendance_by_month[String(periodMonth)] = att;
          } else if (sourceType === 'monthly_insurance' && periodMonth) {
            const insWage = cellNum(raw['الاجر التاميني'] ?? raw['الاجر التامينى']);
            if (insWage !== null) financialLedger.ins_wages_by_month[String(periodMonth)] = insWage;
          }

          const newConsolidated = {
            ...oldConsolidated,
            financial_ledger: financialLedger,
            last_source_update: sourceType,
          };

          matched.consolidated_data = newConsolidated as Json;

          if ((sourceType as string) === 'official_insurance_print') {
            const insSalaryRaw = (raw['قيمة الاجر'] ?? raw['الاجر التأمينى']); const insSalaryParsed = insSalaryRaw === undefined || insSalaryRaw === null || String(insSalaryRaw).trim() === '' ? NaN : parseFloat(String(insSalaryRaw).replace(/[^0-9.-]/g, '')); const insSalaryVal = isNaN(insSalaryParsed) ? null : insSalaryParsed; // explicit 0 preserved; only blank/unparseable -> null
            const insJobVal = rec.insurance_job_title || raw['المهنة'] || null;
            const insNumVal = rec.insurance_number || raw['الرقم التأميني للمؤمن علية'] || null;
            const subDateVal = rec.subscription_start_date || raw['تاريخ بداية المده'] || null;

            // تسجيل التعارض الوظيفي مع الوظيفة الحالية الفعلية إن وجد
            if (matched.current_job_title && insJobVal) {
              const normCurrent = normalizeArabicText(matched.current_job_title);
              const normIns = normalizeArabicText(insJobVal);
              if (normCurrent !== normIns && !normCurrent.includes(normIns) && !normIns.includes(normCurrent)) {
                await supabaseService.from('matching_conflicts').insert({
                  conflict_type: 'job_title_conflict',
                  conflict_data: {
                    employee_id: matched.id,
                    national_id: nid,
                    employee_name: name,
                    actual_job_title: matched.current_job_title,
                    insurance_job_title: insJobVal,
                    company_account: acc,
                    action_required: `تقديم طلب تعديل مهنة بالتأمينات من (${insJobVal}) إلى (${matched.current_job_title})`,
                  },
                  resolved: false,
                });
              }
            }

            employeesToUpdate.push({
              id: matched.id,
              data: {
                insurance_job_title: insJobVal || undefined,
                insurance_number: insNumVal || undefined,
                insurance_salary: insSalaryVal || undefined,
                insurance_start_date: subDateVal || undefined,
                insurance_status: 'مؤمن عليه بالبرنت',
                last_updated_at: now,
                consolidated_data: {
                  ...newConsolidated,
                  official_print_data: raw,
                  last_official_print_update: printDateISO || now.slice(0, 10),
                },
              },
            });
          } else {
            employeesToUpdate.push({
              id: matched.id,
              data: {
                consolidated_data: newConsolidated,
                last_updated_at: now,
                current_job_title: rec.job_title || undefined,
                current_department: rec.department || undefined,
                current_region: rec.region || undefined,
              },
            });
          }
        } else if (name || code || nid) {
          if (!validNid) {
            // NID-only identity (user rule): without a valid 14-digit national
            // ID a row can neither match nor create a master record (a master
            // without an NID could never be matched later and would duplicate
            // the person when the NID arrives). Route to review instead.
            await supabaseService.from('matching_conflicts').insert({
              conflict_type: 'invalid_national_id',
              conflict_data: {
                source_type: sourceType,
                employee_name: name || null,
                employee_code: code || null,
                national_id_raw: nid || null,
                review_reason: reviewReason,
                company_account: acc,
                action_required: 'لا يمكن إنشاء أو مطابقة سجل بدون رقم قومي صحيح من 14 رقمًا — يحتاج مراجعة',
              },
              resolved: false,
            });
            continue;
          }
          if (code) {
            // Contradiction detection inside the row's own account only. The
            // company cell is free text and never decides which account a code
            // belongs to, so it is not used as a key here.
            const codeHolder = rowAccountId === null ? null : byCodeAccountDetect.get(`${rowAccountId}:${code}`) || null;
            if (codeHolder && codeHolder.national_id && String(codeHolder.national_id).trim() !== nid) {
              // Same account+code but a DIFFERENT national ID: identity
              // contradiction (schema also forbids two masters on the same
              // account code). Never merge, never overwrite — review.
              await supabaseService.from('matching_conflicts').insert({
                conflict_type: 'code_nid_conflict',
                conflict_data: {
                  source_type: sourceType,
                  employee_id: codeHolder.id,
                  employee_code: code,
                  existing_national_id: codeHolder.national_id,
                  incoming_national_id: nid,
                  employee_name: name,
                  company_account: acc,
                  action_required: 'نفس كود الموظف في نفس الحساب مسجل برقم قومي مختلف — لم يُدمج ولم يُنشأ سجل؛ يحتاج مراجعة',
                },
                resolved: false,
              });
              continue;
            }
          }
          const newId = crypto.randomUUID();

          if ((sourceType as string) === 'official_insurance_print') {
            const insSalaryRaw = (raw['قيمة الاجر'] ?? raw['الاجر التأمينى']); const insSalaryParsed = insSalaryRaw === undefined || insSalaryRaw === null || String(insSalaryRaw).trim() === '' ? NaN : parseFloat(String(insSalaryRaw).replace(/[^0-9.-]/g, '')); const insSalaryVal = isNaN(insSalaryParsed) ? null : insSalaryParsed; // explicit 0 preserved; only blank/unparseable -> null
            const insJobVal = rec.insurance_job_title || raw['المهنة'] || null;
            const insNumVal = rec.insurance_number || raw['الرقم التأميني للمؤمن علية'] || null;
            const subDateVal = rec.subscription_start_date || raw['تاريخ بداية المده'] || null;

            const newRecord = {
              id: newId,
              company_account: acc,
              account_id: rowAccountId,
              employee_code: code || null,
              national_id: nid || null,
              employee_name: name || 'بدون اسم',
              current_status: 'مسجل بالتأمينات فقط',
              insurance_job_title: insJobVal,
              insurance_number: insNumVal,
              insurance_salary: insSalaryVal,
              insurance_start_date: subDateVal,
              insurance_status: 'مؤمن عليه بالبرنت',
              consolidated_data: {
                ...raw,
                official_print_data: raw,
              },
              last_import_id: importId,
            };

            employeesToInsert.push(newRecord);
            const lookupItem = newRecord as unknown as EmpMasterLookup;
            if (nid) {
              byNatId.set(nid, lookupItem);
              if (rowAccountId !== null) byNatIdAccount.set(`${rowAccountId}:${nid}`, lookupItem);
            }
            if (code && rowAccountId !== null) byCodeAccountDetect.set(`${rowAccountId}:${code}`, lookupItem);
            continue;
          }
          const financialLedger = {
            salaries_by_month: {} as Record<string, number>,
            attendance_by_month: {} as Record<string, number>,
            ins_wages_by_month: {} as Record<string, number>,
          };

          // Blank cell = no data (skipped); an EXPLICIT 0 is meaningful and recorded.
          const cellNum = (v: unknown): number | null => { if (v === undefined || v === null || String(v).trim() === '') return null; const n = parseFloat(String(v).replace(/[^0-9.-]/g, '')); return isNaN(n) ? null : n; };
          if (sourceType === 'monthly_payroll' && periodMonth) {
            const salaryHdr = columnMapping['salary']; const salary = salaryHdr && raw[salaryHdr] !== undefined && String(raw[salaryHdr]).trim() !== '' ? cellNum(raw[salaryHdr]) : cellNum(raw['الراتب'] ?? raw['اجمالي المستحق'] ?? raw['صافى التحويل'] ?? raw['الاجر الشامل']);
            const att = cellNum(rec.attendance_days ?? raw['عدد ايام الحضور']);
            if (salary !== null) financialLedger.salaries_by_month[String(periodMonth)] = salary;
            if (att !== null) financialLedger.attendance_by_month[String(periodMonth)] = att;
          } else if (sourceType === 'monthly_insurance' && periodMonth) {
            const insWage = cellNum(raw['الاجر التاميني'] ?? raw['الاجر التامينى']);
            if (insWage !== null) financialLedger.ins_wages_by_month[String(periodMonth)] = insWage;
          }

          const newRecord = {
            id: newId,
            company_account: acc,
            account_id: rowAccountId,
            employee_code: code || null,
            national_id: nid || null,
            employee_name: name || 'بدون اسم',
            current_status: null,
            current_job_title: (rec.job_title as string) || null,
            current_department: (rec.department as string) || null,
            current_region: (rec.region as string) || null,
            consolidated_data: {
              ...raw,
              financial_ledger: financialLedger,
            },
            last_import_id: importId,
          };

          employeesToInsert.push(newRecord);
          const lookupItem = newRecord as unknown as EmpMasterLookup;
          if (nid) {
            byNatId.set(nid, lookupItem);
            if (rowAccountId !== null) byNatIdAccount.set(`${rowAccountId}:${nid}`, lookupItem);
          }
          if (code && rowAccountId !== null) byCodeAccountDetect.set(`${rowAccountId}:${code}`, lookupItem);
        }
      }

      // Batch insert new employees in chunks of 150
      for (let i = 0; i < employeesToInsert.length; i += 150) {
        const chunk = employeesToInsert.slice(i, i + 150);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (supabaseService.from('employees_master') as any).insert(chunk);
        progress({ stage: 'master', done: Math.min(i + chunk.length, employeesToInsert.length), total: employeesToInsert.length + employeesToUpdate.length });
      }

      // Batch update existing employees in chunks of 25
      for (let i = 0; i < employeesToUpdate.length; i += 25) {
        const chunk = employeesToUpdate.slice(i, i + 25);
        await Promise.all(
          chunk.map((item) =>
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (supabaseService.from('employees_master') as any).update(item.data).eq('id', item.id)
          )
        );
        progress({ stage: 'master', done: employeesToInsert.length + Math.min(i + chunk.length, employeesToUpdate.length), total: employeesToInsert.length + employeesToUpdate.length });
      }

      // Invalidate reports cache so all reports immediately reflect new data
      invalidateReportsCache();
    } catch (syncErr) {
      console.error('Error synchronizing import with employees_master:', syncErr);
    }

    // Link rows of people who were just added to the master (identity = national ID)
    progress({ stage: 'finish', done: 0, total: 0 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabaseService as any).rpc('link_source_person_ids');

    // Update import_logs with final metrics
    const reviewNote = rowsNeedingReview > 0 ? `${rowsNeedingReview} صف بدون رقم قومي صحيح يحتاج مراجعة (الماتشينج بالرقم القومي فقط)` : '';
    await supabaseService
      .from('import_logs')
      .update({
        rows_accepted: rowsAccepted,
        rows_rejected: rowsRejected,
        notes: [rejectedReasons.length > 0 ? rejectedReasons.join(' | ') : 'تم الاستيراد بنجاح دون أخطاء', reviewNote].filter(Boolean).join(' | '),
      })
      .eq('id', importId as string);

    return NextResponse.json({
      success: true,
      importId,
      totalRowsRead,
      rowsAccepted,
      rowsRejected,
      rowsNeedingReview,
      rejectedReasons,
      counts: importCounts,
      message: `تم استيراد ${rowsAccepted} سجل بنجاح. ${rowsRejected > 0 ? `(تم رفض ${rowsRejected} سجل غير صالح)` : ''}${rowsNeedingReview > 0 ? ` (${rowsNeedingReview} سجل بدون رقم قومي صحيح يحتاج مراجعة)` : ''}`,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء استيراد البيانات';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// Plain call: one JSON answer. With header x-progress: 1 the answer is streamed as lines of JSON
// ({"progress":...} while working, then one {"result":...,"status":...}) so the page can show a live bar.
export async function POST(request: Request) {
  if (request.headers.get('x-progress') !== '1') return runImport(request, () => {});
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(JSON.stringify(o) + '\n'));
      try {
        const res = await runImport(request, (p) => send({ progress: p }));
        send({ result: await res.json(), status: res.status });
      } catch (e) {
        send({ result: { error: e instanceof Error ? e.message : 'خطأ غير متوقع' }, status: 500 });
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}
