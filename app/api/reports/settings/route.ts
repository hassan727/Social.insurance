import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabaseServer';
import { loadReportRulesWithIssues } from '@/lib/reportSettings';
import { parseRules, describeRules, RULE_KEYS, type RuleRow } from '@/lib/reportRules';

/**
 * GET  /api/reports/settings  the rules in force, plus any stored value that was
 *                             unusable, and the keys the screen may edit
 * POST /api/reports/settings  saves changed rules
 *
 * A value that does not pass the same check the reports use is refused here,
 * so a bad number can never be stored and then quietly ignored at report time.
 */
export async function GET() {
  const { rules, ignored, fromTable } = await loadReportRulesWithIssues();
  return NextResponse.json({
    rules,
    ignored,
    fromTable,
    editableKeys: Object.keys(RULE_KEYS),
    description: describeRules(rules),
  });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { rules?: Record<string, unknown> };
    const incoming = body?.rules ?? {};
    const keys = Object.keys(incoming).filter((k) => k in RULE_KEYS);
    if (keys.length === 0) {
      return NextResponse.json({ error: 'لا يوجد أي إعداد معروف في الطلب' }, { status: 400 });
    }

    // validate by running the values through the same parser the reports use
    const candidate: RuleRow[] = keys.map((key) => ({ key, value: incoming[key] }));
    const parsed = parseRules(candidate);
    const refused = parsed.ignored.filter((i) => keys.includes(i.key));
    if (refused.length > 0) {
      return NextResponse.json(
        { error: 'قيم مرفوضة، لم يُحفظ أي شيء', refused },
        { status: 400 },
      );
    }

    const now = new Date().toISOString();
    // stored as it arrived: a number stays a number, a date stays a date string
    const rows = keys.map((key) => ({ key, value: incoming[key], updated_at: now }));
    const { error } = await supabaseService
      .from('report_settings' as never)
      .upsert(rows as never, { onConflict: 'key' });
    if (error) {
      return NextResponse.json(
        { error: `تعذر حفظ الإعدادات: ${error.message}. إذا لم يكن الجدول موجودًا، يجب تنفيذ ترحيل قاعدة البيانات أولًا.` },
        { status: 500 },
      );
    }

    const after = await loadReportRulesWithIssues();
    return NextResponse.json({ saved: keys, rules: after.rules, description: describeRules(after.rules) });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'خطأ غير معروف';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
