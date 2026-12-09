import * as XLSX from 'xlsx';
import { STATEMENT_COLUMNS, type StatementRow, type StatementSummary } from './statement';
import { describePeriod, describeRules, type ReportRules, type ResolvedPeriod } from '../reportRules';

/**
 * The statement as an Excel file: one sheet with the rows, one with the month,
 * the account, the rules that were applied and the totals. The rules sheet is
 * there so a printed report can be explained without opening the app.
 */
export interface StatementWorkbookInput {
  accountLabel: string;
  period: ResolvedPeriod;
  rules: ReportRules;
  rows: StatementRow[];
  summary: StatementSummary;
}

export function buildStatementWorkbook(input: StatementWorkbookInput): Buffer {
  const wb = XLSX.utils.book_new();

  const header = STATEMENT_COLUMNS.map((c) => c.label);
  const body = input.rows.map((row) =>
    STATEMENT_COLUMNS.map((c) => {
      const v = row[c.key];
      if (c.key === 'issues') return Array.isArray(v) ? v.join('، ') : '';
      if (v === null || v === undefined) return '';
      return v;
    }),
  );
  const sheet = XLSX.utils.aoa_to_sheet([header, ...body]);
  sheet['!cols'] = STATEMENT_COLUMNS.map((c) => ({ wch: c.width ?? 14 }));
  XLSX.utils.book_append_sheet(wb, sheet, 'الكشف');

  const s = input.summary;
  const summaryRows: (string | number)[][] = [
    ['Account', input.accountLabel],
    ['الفترة', describePeriod(input.period)],
    ['', ''],
    ['القواعد المطبقة', ''],
    ...describeRules(input.rules).map((line) => ['', line]),
    ['', ''],
    ['عدد الأشخاص', s.people],
    ['مربوطين بشخص', s.linked],
    ['غير مربوطين', s.unlinked],
    ['لهم مرتبات', s.withPayroll],
    ['لهم تأمينات', s.withInsurance],
    ['مرتبات وتأمينات', s.both],
    ['مرتبات فقط', s.payrollOnly],
    ['تأمينات فقط', s.insuranceOnly],
    ['تحت الحد الأدنى', s.belowFloor],
    ['خارج نطاق الأجر التأميني', s.outOfBounds],
    ['لا يوجد رقم تأميني', s.noInsuranceNumber],
    ['', ''],
    ['إجمالي المرتبات', s.totalSalary],
    ['إجمالي الأجور التأمينية', s.totalInsuredWage],
    ['إجمالي حصة العامل', s.totalEmployeeShare],
    ['إجمالي حصة صاحب العمل', s.totalEmployerShare],
    ['إجمالي الاشتراك', s.totalContribution],
  ];
  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet['!cols'] = [{ wch: 26 }, { wch: 46 }];
  XLSX.utils.book_append_sheet(wb, summarySheet, 'الملخص');

  // the file is Arabic: open it right to left, so the first column is on the right
  wb.Workbook = { Views: [{ RTL: true }] };

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

/** A file name that says the account and the month, with no characters a file system refuses. */
export function statementFileName(accountLabel: string, period: ResolvedPeriod): string {
  const safe = accountLabel.replace(/[\\/:*?"<>|]/g, '-').trim() || 'account';
  return `كشف-${safe}-${period.year}-${String(period.month).padStart(2, '0')}.xlsx`;
}
