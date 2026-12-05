import 'server-only';
import { supabaseService } from './supabaseServer';
import { DEFAULT_RULES, parseRules, type ReportRules, type RuleRow } from './reportRules';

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
    if (error || !data) return DEFAULT_RULES;
    return parseRules(data as RuleRow[]).rules;
  } catch {
    return DEFAULT_RULES;
  }
}

/** Same read, but also returns the keys that were present and unusable. */
export async function loadReportRulesWithIssues(): Promise<{ rules: ReportRules; ignored: { key: string; value: unknown; why: string }[]; fromTable: boolean }> {
  try {
    const { data, error } = await settingsTable.from('report_settings').select('key, value');
    if (error || !data) return { rules: DEFAULT_RULES, ignored: [], fromTable: false };
    const parsed = parseRules(data as RuleRow[]);
    return { ...parsed, fromTable: true };
  } catch {
    return { rules: DEFAULT_RULES, ignored: [], fromTable: false };
  }
}
