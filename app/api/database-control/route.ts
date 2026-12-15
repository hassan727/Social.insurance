import { NextRequest, NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import {
  asAccountId,
  matchMasterPerson,
  normCode,
  normNid,
  type MasterCandidate,
} from '@/lib/personIdentity';

/**
 * The account of a record is the account its file was uploaded into
 * (import_logs.account_id). A free-text company cell is a label, never a filter.
 */
async function accountOfImports(importIds: (string | number | null | undefined)[]): Promise<Map<string, number>> {
  const ids = [...new Set(importIds.filter((v) => v !== null && v !== undefined).map(String))];
  const out = new Map<string, number>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await supabaseService
      .from('import_logs')
      .select('id, account_id')
      .in('id', ids.slice(i, i + 200));
    for (const l of (data || []) as { id: string | number; account_id: number | null }[]) {
      const aid = asAccountId(l.account_id);
      if (aid !== null) out.set(String(l.id), aid);
    }
  }
  return out;
}

/**
 * Master rows that could be the people in these source rows: by national id and
 * by code. The code query is deliberately wide; the decision below only accepts a
 * code that is unique inside the row's own account.
 */
async function masterCandidatesFor(rows: { national_id?: string | null; employee_code?: string | null }[]): Promise<MasterCandidate[]> {
  const nids = [...new Set(rows.map((r) => String(r.national_id ?? '').trim()).filter((v) => normNid(v).length > 0))];
  const codes = [...new Set(rows.map((r) => normCode(r.employee_code)).filter((v) => v.length > 0))];
  const out = new Map<string, MasterCandidate>();
  const cols = 'id, account_id, national_id, employee_code, employee_name';
  for (let i = 0; i < nids.length; i += 200) {
    const { data } = await supabaseService.from('employees_master').select(cols).in('national_id', nids.slice(i, i + 200));
    for (const m of (data || []) as MasterCandidate[]) out.set(String(m.id), m);
  }
  for (let i = 0; i < codes.length; i += 200) {
    const { data } = await supabaseService.from('employees_master').select(cols).in('employee_code', codes.slice(i, i + 200));
    for (const m of (data || []) as MasterCandidate[]) out.set(String(m.id), m);
  }
  return [...out.values()];
}

/**
 * GET /api/database-control
 * Returns live counts and stats across all database tables:
 * - incoming_insurance_records
 * - resignation_records
 * - sheet_data (broken down by sheet)
 * - employees_master
 * - import_logs
 */
export async function GET() {
  try {
    const [
      incTotal,
      incValidIns,
      resTotal,
      resWithDate,
      sheetDataTotal,
      sheetDataDups,
      masterTotal,
      masterNoIns,
      masterResigned,
      sheetsList,
      importLogs,
    ] = await Promise.all([
      supabaseService.from('incoming_insurance_records').select('id', { count: 'exact', head: true }),
      supabaseService.from('incoming_insurance_records').select('id', { count: 'exact', head: true }).not('insurance_number', 'is', null),
      supabaseService.from('resignation_records').select('id', { count: 'exact', head: true }),
      supabaseService.from('resignation_records').select('id', { count: 'exact', head: true }).not('resignation_date', 'is', null),
      supabaseService.from('sheet_data').select('id', { count: 'exact', head: true }),
      supabaseService.from('sheet_data').select('id', { count: 'exact', head: true }).eq('is_latest', false),
      supabaseService.from('employees_master').select('id', { count: 'exact', head: true }),
      supabaseService.from('employees_master').select('id', { count: 'exact', head: true }).is('insurance_number', null),
      supabaseService.from('employees_master').select('id', { count: 'exact', head: true }).or('current_status.ilike.%مستقيل%,current_status.ilike.%resign%'),
      supabaseService.from('dynamic_sheets').select('id, sheet_name, display_name, total_records_imported, last_import_date').order('sheet_name'),
      supabaseService.from('import_logs').select('*').order('created_at', { ascending: false }).limit(20),
    ]);

    return NextResponse.json({
      success: true,
      stats: {
        incoming_insurance: {
          total: incTotal.count ?? 0,
          valid_insurance_number: incValidIns.count ?? 0,
          null_insurance_number: (incTotal.count ?? 0) - (incValidIns.count ?? 0),
        },
        resignation: {
          total: resTotal.count ?? 0,
          with_date: resWithDate.count ?? 0,
        },
        sheet_data: {
          total: sheetDataTotal.count ?? 0,
          duplicates_inactive: sheetDataDups.count ?? 0,
          active_latest: (sheetDataTotal.count ?? 0) - (sheetDataDups.count ?? 0),
        },
        employees_master: {
          total: masterTotal.count ?? 0,
          with_insurance_number: (masterTotal.count ?? 0) - (masterNoIns.count ?? 0),
          null_insurance_number: masterNoIns.count ?? 0,
          resigned_count: masterResigned.count ?? 0,
        },
      },
      dynamic_sheets: sheetsList.data || [],
      import_logs: importLogs.data || [],
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * POST /api/database-control
 * Direct CRUD operations triggered by the user in the UI:
 * - clear_table: { table: 'incoming_insurance' | 'resignation' | 'sheet_data' | 'field_conflicts' }
 * - delete_import: { import_id: string }
 * - sync_incoming_to_master: transfers insurance_number from incoming_insurance to employees_master
 * - sync_resignation_to_master: transfers resignation_date from resignation to employees_master
 * - deduplicate_sheets: runs deduplication on sheet_data
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action } = body;

    // ── 1. Clear Table (Delete All Rows) ───────────────────────────────────
    if (action === 'clear_table') {
      // Wiping a whole table is closed in production, whatever the session says:
      // there is no undo, and the data is Hassan's only copy outside the sheets.
      if (process.env.NODE_ENV === 'production') {
        return NextResponse.json(
          { success: false, error: 'مسح جدول كامل مقفول نهائياً في الإنتاج', code: 'CLEAR_TABLE_DISABLED' },
          { status: 403 }
        );
      }
      // clear_table is closed in every environment: wiping a table has no undo, and
      // the rows Hassan needs are the ones this would remove. Use a scoped delete.
      return NextResponse.json(
        { success: false, error: 'مسح جدول كامل مقفول نهائياً — استخدم حذف دفعة محددة', code: 'CLEAR_TABLE_DISABLED' },
        { status: 403 }
      );

      const { table } = body;
      if (!table) return NextResponse.json({ error: 'اسم الجدول مطلوب' }, { status: 400 });

      let deletedCount = 0;
      if (table === 'incoming_insurance') {
        const { count, error } = await supabaseService
          .from('incoming_insurance_records')
          .delete({ count: 'exact' })
          .neq('id', '00000000-0000-0000-0000-000000000000');
        if (error) throw error;
        deletedCount = count ?? 0;
      } else if (table === 'resignation') {
        const { count, error } = await supabaseService
          .from('resignation_records')
          .delete({ count: 'exact' })
          .neq('id', '00000000-0000-0000-0000-000000000000');
        if (error) throw error;
        deletedCount = count ?? 0;
      } else if (table === 'sheet_data') {
        const { count, error } = await supabaseService
          .from('sheet_data')
          .delete({ count: 'exact' })
          .neq('id', '00000000-0000-0000-0000-000000000000');
        if (error) throw error;
        deletedCount = count ?? 0;
      } else if (table === 'field_conflicts') {
        const { count, error } = await supabaseService
          .from('field_conflicts')
          .delete({ count: 'exact' })
          .neq('id', '00000000-0000-0000-0000-000000000000');
        if (error) throw error;
        deletedCount = count ?? 0;
      } else {
        return NextResponse.json({ error: `جدول غير مصرح بحذفه: ${table}` }, { status: 400 });
      }

      return NextResponse.json({
        success: true,
        message: `تم مسح ${deletedCount} سجل من جدول ${table} بنجاح`,
        deletedCount,
      });
    }

    // ── 2. Delete Specific Import Batch ───────────────────────────────────
    if (action === 'delete_import') {
      // Deleting a batch removes every row it brought in: name it and confirm it.
      if (String(body.confirm ?? '') !== 'DELETE-IMPORT') {
        return NextResponse.json({ error: 'تأكيد الحذف مطلوب: confirm=DELETE-IMPORT مع import_id', code: 'CONFIRM_REQUIRED' }, { status: 400 });
      }
      const { import_id } = body;
      if (!import_id) return NextResponse.json({ error: 'معرف العملية import_id مطلوب' }, { status: 400 });

      // Clean all child data associated with this import
      await Promise.allSettled([
        supabaseService.from('sheet_data').delete().eq('import_id', import_id),
        supabaseService.from('incoming_insurance_records').delete().eq('import_id', import_id),
        supabaseService.from('resignation_records').delete().eq('import_id', import_id),
        supabaseService.from('monthly_payroll_records').delete().eq('import_id', import_id),
        supabaseService.from('monthly_insurance_records').delete().eq('import_id', import_id),
        supabaseService.from('employee_history').delete().eq('import_id', import_id),
        supabaseService.from('field_conflicts').delete().eq('proposed_import_id', import_id),
      ]);

      const { error: logErr } = await supabaseService
        .from('import_logs')
        .delete()
        .eq('id', import_id);
      if (logErr) throw logErr;

      return NextResponse.json({
        success: true,
        message: 'تم حذف عملية الاستيراد وجميع سجلاتها المرتبطة بنجاح',
      });
    }

    // ── 3. Sync Incoming Insurance to Employees Master ─────────────────────
    if (action === 'sync_incoming_to_master') {
      // Fetch all incoming records that have a non-null insurance_number
      let offset = 0;
      const limit = 1000;
      let hasMore = true;
      let matchedAndUpdated = 0;
      const review: { national_id: string; code: string; reason: string }[] = [];
      let reviewCount = 0;

      while (hasMore) {
        const { data: chunk, error } = await supabaseService
          .from('incoming_insurance_records')
          .select('import_id, national_id, employee_code, company_account, insurance_number, insurance_status, insurance_job_title, subscription_start_date')
          .not('insurance_number', 'is', null)
          .range(offset, offset + limit - 1);

        if (error || !chunk || chunk.length === 0) {
          hasMore = false;
          break;
        }

        const rows = chunk as {
          import_id: string | number | null;
          national_id: string | null;
          employee_code: string | null;
          insurance_number: string | null;
          insurance_status: string | null;
          insurance_job_title: string | null;
          subscription_start_date: string | null;
        }[];
        const accounts = await accountOfImports(rows.map((r) => r.import_id));
        const candidates = await masterCandidatesFor(rows);

        // Process this chunk against employees_master in parallel batches of 25
        for (let i = 0; i < rows.length; i += 25) {
          const sub = rows.slice(i, i + 25);
          await Promise.all(
            sub.map(async (r) => {
              const accountId = r.import_id !== null ? accounts.get(String(r.import_id)) ?? null : null;
              const match = matchMasterPerson(candidates, {
                accountId,
                nationalId: r.national_id,
                code: r.employee_code,
              });
              if (!match.ok) {
                reviewCount++;
                if (review.length < 100) review.push({ national_id: String(r.national_id ?? ''), code: String(r.employee_code ?? ''), reason: match.message });
                return;
              }
              // One person, by the master row id: never a filter that could reach
              // the same code in another account.
              const { count } = await supabaseService
                .from('employees_master')
                .update({
                  insurance_number: r.insurance_number,
                  ...(r.insurance_status ? { insurance_status: r.insurance_status } : {}),
                  ...(r.insurance_job_title ? { insurance_job_title: r.insurance_job_title } : {}),
                  ...(r.subscription_start_date ? { insurance_start_date: r.subscription_start_date } : {}),
                  last_updated_at: new Date().toISOString(),
                })
                .eq('id', match.person.id)
                .is('insurance_number', null);
              if (count && count > 0) matchedAndUpdated += count;
            })
          );
        }

        if (chunk.length < limit) hasMore = false;
        else offset += limit;
      }

      return NextResponse.json({
        success: true,
        message:
          `تمت المزامنة بنجاح: تم تحديث الرقم التأميني لـ ${matchedAndUpdated} موظف في Master` +
          (reviewCount > 0 ? ` — ${reviewCount} صف لم يُطابَق ولم يُعدَّل (مراجعة)` : ''),
        updatedCount: matchedAndUpdated,
        reviewCount,
        review,
      });
    }

    // ── 4. Sync Resignations to Employees Master ───────────────────────────
    // The resignation file carries no account column: its account is the account
    // the file was uploaded into. A code alone never reaches the master, because
    // the same code sits on a different person in the other company.
    if (action === 'sync_resignation_to_master') {
      const { data: resList, error } = await supabaseService
        .from('resignation_records')
        .select('import_id, national_id, employee_code, resignation_date, last_working_day, resignation_type')
        .not('resignation_date', 'is', null);

      if (error) throw error;

      const rows = (resList || []) as {
        import_id: string | number | null;
        national_id: string | null;
        employee_code: string | null;
        resignation_date: string | null;
        last_working_day: string | null;
      }[];
      const accounts = await accountOfImports(rows.map((r) => r.import_id));
      const candidates = await masterCandidatesFor(rows);

      let updatedCount = 0;
      const review: { national_id: string; code: string; reason: string }[] = [];
      let reviewCount = 0;

      for (const r of rows) {
        const accountId = r.import_id !== null ? accounts.get(String(r.import_id)) ?? null : null;
        const match = matchMasterPerson(candidates, {
          accountId,
          nationalId: r.national_id,
          code: r.employee_code,
        });
        if (!match.ok) {
          reviewCount++;
          if (review.length < 100) review.push({ national_id: String(r.national_id ?? ''), code: String(r.employee_code ?? ''), reason: match.message });
          continue;
        }
        const { count } = await supabaseService
          .from('employees_master')
          .update({
            resignation_date: r.resignation_date,
            last_working_day: r.last_working_day || null,
            current_status: 'مستقيل (RES)',
            last_updated_at: new Date().toISOString(),
          })
          .eq('id', match.person.id);
        if (count && count > 0) updatedCount += count;
      }

      return NextResponse.json({
        success: true,
        message:
          `تمت مزامنة الاستقالات بنجاح: تم تحديث حالة ${updatedCount} موظف إلى مستقيل في Master` +
          (reviewCount > 0 ? ` — ${reviewCount} صف لم يُطابَق ولم يُعدَّل (مراجعة)` : ''),
        updatedCount,
        reviewCount,
        review,
      });
    }

    // ── 5. Deduplicate Sheet Data ─────────────────────────────────────────
    if (action === 'deduplicate_sheets') {
      const { sheet_name } = body;
      const { data, error } = await supabaseService.rpc('deduplicate_sheet_data', {
        target_sheet_name: sheet_name || null,
      });
      if (error) throw error;

      const totalCleaned = (data || []).reduce((sum, r) => sum + (r.duplicates_marked || 0), 0);
      return NextResponse.json({
        success: true,
        message: `تم تنظيف ${totalCleaned} صف مكرر في sheet_data وإبقاء أحدث نسخة فقط مفعلة`,
        results: data,
        totalCleaned,
      });
    }

    return NextResponse.json({ error: `إجراء غير معروف: ${action}` }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ أثناء تنفيذ العملية';
    console.error('POST /api/database-control error:', err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
