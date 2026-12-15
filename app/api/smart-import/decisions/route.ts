import { NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { resolveAccountId } from '@/lib/accountResolver';
import { readUploadedFile } from '@/lib/uploadedFile';
import { validateOverrides, listAnalysisRows } from '@/lib/smartImportAnalysis';
import { supabaseService } from '@/lib/supabaseServer';

export const maxDuration = 300;

const TABLE_MISSING = 'جدول قرارات المراجعة غير موجود في قاعدة البيانات. لم يتم حفظ أي بيانات.';
// The table is created by a migration file that is applied only with explicit approval, so it is
// not in the generated types yet. Cast once, here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const decisionsTable = () => (supabaseService as any).from('account_review_decisions');
const isMissing = (m: string) => /does not exist|schema cache|PGRST205|42P01/i.test(m);

/**
 * action=save: re-checks every decision with the fixed rule, then writes ONLY to
 *              account_review_decisions (one live decision per person; an older one is marked superseded).
 *              Never touches employees_master, the sheet or any import.
 * action=load: read-only. Returns the live saved decisions for the unknown-company people of this file.
 */
export async function POST(request: Request) {
  try {
    const fd = await request.formData();
    const action = String(fd.get('action') || '');
    const accountId = await resolveAccountId(String(fd.get('company_account') || ''));
    if (accountId === null) return NextResponse.json({ error: 'الشركة غير معروف' }, { status: 400 });
    const up = await readUploadedFile(fd);
    if ('error' in up) return NextResponse.json({ error: up.error }, { status: up.status });
    const workbook = XLSX.read(up.buffer, { type: 'buffer', cellDates: true, cellText: true, raw: false });

    if (action === 'load') {
      const all = await listAnalysisRows(workbook, accountId, 'held_company_cell', null, 0, 100000, null);
      const nids = [...new Set(all.rows.map((r) => r.nid).filter((n) => /^\d{14}$/.test(n)))];
      const found: { national_id: string; account_id: number; manual_choice: boolean }[] = [];
      for (let i = 0; i < nids.length; i += 200) {
        const { data, error } = await decisionsTable().select('national_id, account_id, manual_choice').in('national_id', nids.slice(i, i + 200)).is('superseded_at', null);
        if (error) { if (isMissing(error.message)) return NextResponse.json({ success: true, table_exists: false, decisions: [] }); throw new Error(error.message); }
        found.push(...(data || []));
      }
      return NextResponse.json({ success: true, table_exists: true, decisions: found });
    }

    if (action === 'save') {
      const decidedBy = String(fd.get('decided_by') || '').trim();
      if (!decidedBy) return NextResponse.json({ error: 'اكتب اسم من يؤكد القرارات' }, { status: 400 });
      const note = String(fd.get('note') || '').trim() || null;
      let wanted: { national_id: string; account_id: number; manual?: boolean }[] = [];
      try { wanted = JSON.parse(String(fd.get('decisions') || '[]')); } catch { return NextResponse.json({ error: 'صيغة القرارات غير صحيحة' }, { status: 400 }); }
      wanted = (Array.isArray(wanted) ? wanted : []).filter((w) => /^\d{14}$/.test(String(w?.national_id)) && Number.isInteger(w?.account_id));
      if (wanted.length === 0) return NextResponse.json({ error: 'لا توجد قرارات لحفظها' }, { status: 400 });
      const v = await validateOverrides(workbook, accountId, wanted);
      // Check the table exists BEFORE writing anything.
      const probe = await decisionsTable().select('id').limit(1);
      if (probe.error) { if (isMissing(probe.error.message)) return NextResponse.json({ error: TABLE_MISSING, table_exists: false }, { status: 503 }); throw new Error(probe.error.message); }
      const fileName = String(fd.get('file_name') || '') || null;
      let saved = 0;
      for (const d of v.verified) {
        const { error: upErr } = await decisionsTable().update({ superseded_at: new Date().toISOString() }).eq('national_id', d.national_id).is('superseded_at', null);
        if (upErr) throw new Error(upErr.message);
        const { error: insErr } = await decisionsTable().insert({
          national_id: d.national_id, account_id: d.account_id, manual_choice: d.manual, status_at_decision: d.status,
          evidence: d.evidence, employee_name: d.name || null, employee_code: d.code || null, source_file: fileName, decided_by: decidedBy, note,
        });
        if (insErr) throw new Error(insErr.message);
        saved++;
      }
      return NextResponse.json({ success: true, saved, rejected: v.rejected });
    }
    return NextResponse.json({ error: 'إجراء غير معروف' }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'تعذر معالجة القرارات' }, { status: 500 });
  }
}
