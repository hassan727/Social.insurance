import 'server-only';
import { supabaseService } from './supabaseServer';
import { DEFAULT_RULES, parseRules, type ReportRules, type RuleRow } from './reportRules';
import { getOfficialPrintDate } from './officialPrintRecord';

/**
 * report_settings is newer than the generated database types, so it is read
 * through a narrow untyped accessor. The row shape is checked by parseRules,
 * and the types catch up the next time they are generated.
 */
const settingsTable = supabaseService as unknown as {
  from(table: string): { select(columns: string): PromiseLike<{ data: unknown; error: unknown }> };
};

/**
 * Reads the report rules from the settings table.
 *
 * The table may not exist yet (the migration is applied by hand, once). Until it
 * does, the reports run on the documented defaults instead of failing, so the
 * app is never broken by a missing settings row.
 */
export async function loadReportRules(): Promise<ReportRules> {
  try {
    const { data, error } = await settingsTable.from('report_settings').select('key, value');
    if (error || !data) return withPrintDate(DEFAULT_RULES);
    return withPrintDate(parseRules(data as RuleRow[]).rules);
  } catch {
    return withPrintDate(DEFAULT_RULES);
  }
}

/** The print's as-of date belongs to the print record, so it fills in when the settings table is silent. */
async function withPrintDate(rules: ReportRules): Promise<ReportRules> {
  if (rules.printReferenceDate) return rules;
  const d = await getOfficialPrintDate();
  return d ? { ...rules, printReferenceDate: d } : rules;
}

/** Same read, but also returns the keys that were present and unusable. */
export async function loadReportRulesWithIssues(): Promise<{ rules: ReportRules; ignored: { key: string; value: unknown; why: string }[]; fromTable: boolean }> {
  try {
    const { data, error } = await settingsTable.from('report_settings').select('key, value');
    if (error || !data) return { rules: await withPrintDate(DEFAULT_RULES), ignored: [], fromTable: false };
    const parsed = parseRules(data as RuleRow[]);
    return { ...parsed, rules: await withPrintDate(parsed.rules), fromTable: true };
  } catch {
    return { rules: await withPrintDate(DEFAULT_RULES), ignored: [], fromTable: false };
  }
}
