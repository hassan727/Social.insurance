import { NextResponse, after } from 'next/server';
import { searchEmployees } from '@/lib/lookupService';
import { resolveEmployeeStatesBulk } from '@/lib/employeeReconciliation';
import { resolveS1 } from '@/lib/subscriptionDates';
import { searchRecords, resolveFailingNationalId } from '@/lib/accountSearch';
import { checkNationalId } from '@/lib/nationalId';
import { visibleAccountOf } from '@/lib/visibleAccounts';
import { supabaseService } from '@/lib/supabaseServer';
import { nidProblem, holdReason } from '@/lib/reviewFlags';
import { todayInSheets } from '@/lib/dateOnly';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonValue = any;

/** Build a plain-object snapshot of one search result for JSONB storage */
function toJsonPayload(result: ReturnType<typeof Array.prototype.find>, purpose: string): JsonValue {
  return JSON.parse(JSON.stringify({ ...result, _search_purpose: purpose }));
}

/**
 * The search log is written AFTER the answer is sent (2026-12-25).
 *
 * Hassan's complaint: the search took long. Half of the wait was this block —
 * a SELECT and then an UPDATE/INSERT on search_history for every result, run
 * before the response was returned. The log records what was searched; it is
 * not part of the answer, so the person waiting for a card must not pay for it.
 * The rule is unchanged: one row per 14-digit national id per Cairo day.
 */
async function logSearchHistory(
  results: Awaited<ReturnType<typeof searchEmployees>>,
  digitsOnly: string,
  purpose: string,
  userIp: string
): Promise<void> {
  const todayStr = todayInSheets(); // the Cairo day
  try {
    if (results.length > 0) {
      for (const result of results) {
        const natId = result.national_id?.trim() || null;
        // Must have a valid 14-digit national ID
        if (!natId || natId.length !== 14) continue;

        const empCode = result.employee_code?.trim() || null;

        // Build safe JSON payload (strips class instances like S1CalculationInfo)
        const searchResultJson: JsonValue = toJsonPayload(result, purpose);

        let currentInsStatus = result.insurance_status || null;
        if (purpose === 'discrepancy' && !currentInsStatus) {
          currentInsStatus = 'مناقضة';
        } else if (purpose === 'supplied' && !currentInsStatus) {
          currentInsStatus = 'تم التوريد';
        }

        const basePayload = {
          search_query: natId,
          national_id: natId,
          employee_code: empCode,
          employee_name: result.employee_name || null,
          result_found: true,
          results_count: results.length,
          user_ip: userIp,
          company_account: result.company_account || null,
          insurance_status: currentInsStatus,
          status: result.status || null,
          has_resignation: result.has_resignation || false,
          first_both_month: result.first_both_month || null,
          attendance_days: result.attendance_days || null,
          search_result: searchResultJson,
          search_timestamp: new Date().toISOString(),
        };

        // Check if a record for this national_id already exists today
        const { data: existing } = await supabaseService
          .from('search_history')
          .select('id')
          .gte('search_timestamp', `${todayStr}T00:00:00.000Z`)
          .eq('result_found', true)
          .eq('national_id', natId)
          .limit(1)
          .maybeSingle();

        if (existing?.id) {
          // UPDATE — refresh data, do NOT create duplicate
          await supabaseService
            .from('search_history')
            .update(basePayload)
            .eq('id', existing.id);
        } else {
          // INSERT — first search for this national ID today
          await supabaseService.from('search_history').insert(basePayload);
        }
      }
    } else if (digitsOnly.length === 14) {
      // Exactly 14 digits entered but not found in any database
      // Deduplicate not-found logs for the same national ID on the same day
      const { data: existingNotFound } = await supabaseService
        .from('search_history')
        .select('id')
        .gte('search_timestamp', `${todayStr}T00:00:00.000Z`)
        .eq('result_found', false)
        .eq('national_id', digitsOnly)
        .limit(1)
        .maybeSingle();

      if (!existingNotFound) {
        await supabaseService.from('search_history').insert({
          search_query: digitsOnly,
          national_id: digitsOnly,
          result_found: false,
          results_count: 0,
          user_ip: userIp,
          search_timestamp: new Date().toISOString(),
        });
      }
    }
  } catch (logError) {
    console.error('Failed to log search history:', logError);
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const query = searchParams.get('q') || '';
    const yearParam = searchParams.get('year');
    const monthParam = searchParams.get('month');
    const purpose = searchParams.get('purpose') || 'general';
    const targetYear = yearParam ? parseInt(yearParam, 10) : undefined;
    const targetMonth = monthParam ? parseInt(monthParam, 10) : undefined;

    const accountScope = searchParams.get('account') || 'all';
    // Search method picked by the user: national ID (default), code only, or name only.
    const smodeRaw = searchParams.get('smode') || 'nid';
    const smode = (smodeRaw === 'code' || smodeRaw === 'name') ? smodeRaw : 'nid';

    // List of every account for the search-scope dropdown (read-only).
    if (searchParams.get('list') === 'accounts') {
      const { data: accs } = await supabaseService
        .from('company_accounts').select('id, account_code, account_name, is_active').order('id');
      return NextResponse.json({ success: true, accounts: accs || [] });
    }

    // Validate that the query contains valid 14-digit national ID(s)
    const digitsOnly = query.replace(/\D/g, '');
    const tokens = query.split(/[\r\n,]+/).map(t => t.replace(/\D/g, '')).filter(t => t.length === 14);
    const isValidNatIdQuery = digitsOnly.length === 14 || tokens.length > 0;

    // Code / name modes, or national-ID mode without a complete 14-digit ID:
    // search only the picked field. Read-only: nothing is logged or changed.
    if (!(smode === 'nid' && isValidNatIdQuery)) {
      const records = await searchRecords(query, accountScope, smode);
      return NextResponse.json({ success: true, results: records, mode: 'account_records' });
    }

    // Perform the search
    let results = await searchEmployees(query, targetYear, targetMonth);

    // A failing national id must not dead-end the search (Hassan, 2026-12-15):
    // the rows that carry it also carry the performance code, and that code
    // reaches the id that passes the check. Read-only.
    const singleQueryId = tokens.length === 1 ? tokens[0] : (digitsOnly.length === 14 ? digitsOnly : null);
    let nidCorrection: JsonValue = null;
    if (singleQueryId && !checkNationalId(singleQueryId).ok) {
      const fix = await resolveFailingNationalId(singleQueryId, accountScope);
      if (fix.corrected.length || fix.codes.length) {
        const lookups = [...fix.corrected.slice(0, 3).map((c) => c.nationalId), ...fix.codes.slice(0, 3)];
        const byKey = new Map<string, (typeof results)[number]>();
        for (const term of lookups) {
          const [records, employees] = await Promise.all([
            searchRecords(term, accountScope, 'code').catch(() => []),
            searchEmployees(term, targetYear, targetMonth).catch(() => []),
          ]);
          for (const r of [...employees, ...records]) {
            const key = `${r.account_id ?? ''}|${r.employee_code ?? ''}|${r.national_id ?? ''}|${r.employee_name ?? ''}`;
            if (!byKey.has(key)) byKey.set(key, r);
          }
        }
        if (byKey.size) {
          nidCorrection = {
            searched: fix.searched,
            codes: fix.codes,
            corrected_national_id: fix.corrected[0]?.nationalId ?? null,
            source: fix.corrected[0]?.sources ?? [],
            basis: fix.corrected.length
              ? 'الرقم المُدخل غير صالح، ويوجد رقم آخر صحيح مرتبط بالكود نفسه ومتكرر في مصادر أكثر.'
              : 'الرقم المُدخل غير صالح، ويوجد رقم آخر صحيح مرتبط بالكود نفسه ومتكرر في مصادر أكثر.',
          };
          results = [...byKey.values()];
        }
      }
    }
    // Only غاز مصر and مودرن جاز come back. A row that names no account is kept,
    // so a person is never hidden just because a label is missing.
    results = results.filter((r) => {
      const label = String(r.company_account ?? '').trim() || String(r.account_display?.code ?? '').trim();
      return !label || visibleAccountOf(label) !== null;
    });
    if (accountScope && accountScope.toLowerCase() !== 'all') {
      const want = accountScope.trim().toLowerCase();
      results = results.filter((r) => String(r.company_account || '').trim().toLowerCase() === want ||
        String(r.account_display?.code || '').trim().toLowerCase() === want);
    }

    // Insurance state from the same resolver the employee file uses (print, then the وارد التأمين
    // س1/س6 movement). The results row must never show a stored status next to a resolved one.
    // The review flags are a separate read of live data and do not depend on the
    // resolved insurance state, so both run together: the search waits for the
    // slower one instead of for the sum (2026-12-07 latency work).
    const heldRowsPromise = (async () => {
      const nids = [...new Set(results.map((r) => r.national_id).filter((n): n is string => !!n))];
      const held = new Map<string, Set<string>>();
      if (!nids.length) return held;
      const { data: heldRows } = await supabaseService
        .from('monthly_payroll_records').select('national_id, note')
        .eq('review_status', 'review').in('national_id', nids).limit(2000);
      for (const h of (heldRows || []) as Array<{ national_id: string | null; note: string | null }>) {
        if (!h.national_id) continue;
        if (!held.has(h.national_id)) held.set(h.national_id, new Set());
        held.get(h.national_id)!.add(holdReason(h.note));
      }
      return held;
    })().catch((flagError) => {
      console.error('review flags failed:', flagError);
      return new Map<string, Set<string>>();
    });

    // One state resolution for the whole page: four reads in total, not four per
    // result (2026-12-09). Same decision function, same fields.
    const [stateByNid, held] = await Promise.all([
      resolveEmployeeStatesBulk(
        results
          .filter((r) => String(r.national_id || '').trim().length === 14)
          .map((r) => ({ national_id: String(r.national_id).trim(), systemNumber: r.insurance_number ?? null }))
      ).catch(() => new Map()),
      heldRowsPromise,
    ]);
    results = results.map((r) => {
      const nid = String(r.national_id || '').trim();
      const resolved = nid.length === 14 ? stateByNid.get(nid) : null;
      if (!resolved) return r;
      // What شيت وارد التأمينات holds is shown on the card itself
      // (Hassan, 2026-12-07): whether س1 and س6 were supplied, with their dates,
      // next to the system number.
      return {
        ...r,
        insurance_state: resolved.insurance.state,
        insurance_source_label: resolved.insurance.sourceLabel,
        // س1: one answer for the card's date and its ✓/✗ line — the same decision
        // function the employee file uses. The candidate's own computed value (from
        // that month's attendance) is the computed side; his س1 row in أرقام وارد
        // التأمين, when there is one, is the supplied side and wins.
        s1_info: resolveS1(r.s1_info ?? null, resolved.warad.s1Date),
        warad_s1_date: resolved.warad.s1Date,
        warad_s6_date: resolved.warad.s6Date,
        // كل عامود في صفه في أرقام وارد التأمين، لكارت في نتيجة البحث.
        warad_fields: resolved.warad.fields,
      };
    });

    // Review flags (facts from live data, nothing is linked or changed): invalid stored NID, or payroll rows on hold for this NID.
    for (const r of results) {
      const flags: string[] = [];
      const bad = nidProblem(r.national_id);
      if (bad) flags.push(bad);
      if (r.national_id && held.has(r.national_id)) flags.push(...held.get(r.national_id)!);
      if (flags.length) r.review_flags = flags;
    }

    // ── Log search to search_history with DEDUPLICATION ──────────────────
    // Rule: one record per 14-digit national_id per calendar day.
    // Only logged for valid National ID searches to prevent clutter and duplicate mass entries.
    // The Vercel preview reads the production database and must stay read-only: no history rows from it.
    const previewReadOnly = process.env.VERCEL_ENV === 'preview' || process.env.PREVIEW_READ_ONLY === '1';
    if (previewReadOnly) {
      return NextResponse.json({ success: true, results, history_logged: false, national_id_correction: nidCorrection });
    }
    // The log row is not part of the answer: written after the response is sent
    // (2026-12-25), so the person never waits for a SELECT + UPDATE per result.
    const userIp = request.headers.get('x-forwarded-for') ||
      request.headers.get('x-real-ip') ||
      'unknown';
    after(() => logSearchHistory(results, digitsOnly, purpose, userIp));

    return NextResponse.json({ success: true, results, national_id_correction: nidCorrection });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'حدث خطأ أثناء البحث';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
