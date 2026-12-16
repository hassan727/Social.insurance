// Reading a برنت التأمينات file.
import { dateOnly } from './dateOnly';
//
// Nothing here is positional. Every column is found by its header text, after
// the header has been normalized (spaces, tatweel, diacritics, alef/ya/ta
// variants, case). A print with extra columns, columns in a different order, a
// title row above the header, or a missing column still reads: the columns that
// are there are used and the ones that are not come out empty. Any row count
// works, and no date, month or number of rows is written into the code.

export type PrintField =
  | 'facility_number'
  | 'facility_name'
  | 'subscription_start_date'
  | 'wage_start_date'
  | 'insurance_salary'
  | 'wage_type'
  | 'insurance_number'
  | 'employee_name'
  | 'birth_date'
  | 'insurance_job_title'
  | 'company_account'
  | 'performance_number'
  | 'national_id'
  | 'status';

export type ParsedPrintRow = {
  row_number: number;
  national_id: string | null;
  insurance_number: string | null;
  employee_name: string | null;
  insurance_job_title: string | null;
  company_account: string | null;
  subscription_start_date: string | null;
  wage_start_date: string | null;
  insurance_salary: number | null;
  performance_number: string | null;
  status: string | null;
  raw: Record<string, unknown>;
};

export type ParsedPrint = {
  rows: ParsedPrintRow[];
  columns: Partial<Record<PrintField, number>>;
  headersSeen: string[];
  headersUnused: string[];
  headerRowIndex: number;
  stats: {
    rows_total: number;
    rows_with_national_id: number;
    rows_without_national_id: number;
    distinct_national_ids: number;
    duplicate_national_ids: number;
    latest_period_start: string | null;
    accounts: Record<string, number>;
  };
};

// Accepted header spellings. They are normalized with the same function as the
// file's headers, so a stray space or a different alef does not matter.
const ALIASES: Record<PrintField, string[]> = {
  facility_number: ['رقم المنشأة', 'رقم المنشاه', 'رقم المنشأه'],
  facility_name: ['اسم المنشأة', 'اسم المنشاه', 'المنشأة', 'المنشاه'],
  subscription_start_date: ['تاريخ بداية المده', 'تاريخ بدايه المده', 'تاريخ بداية المدة', 'بداية المده', 'تاريخ بداية الاشتراك'],
  wage_start_date: ['تاريخ بداية الاجر', 'تاريخ بدايه الاجر', 'تاريخ بداية الأجر', 'بداية الاجر'],
  insurance_salary: ['قيمة الاجر', 'قيمه الاجر', 'قيمة الأجر', 'الاجر التأمينى', 'الأجر التأمينى', 'الاجر التأميني', 'الاجر التامينى', 'الأجر التأميني'],
  wage_type: ['نوع الاجر', 'نوع الأجر'],
  insurance_number: ['الرقم التأميني للمؤمن علية', 'الرقم التامينى للمؤمن عليه', 'الرقم التأميني', 'الرقم التامينى', 'الرقم التأمينى', 'الرقم التاميني'],
  employee_name: ['اسم المؤمن عليه', 'اسم المؤمن علية', 'اسم الموظف', 'الاسم'],
  birth_date: ['تاريخ الميلاد'],
  insurance_job_title: ['المهنة', 'المهنه', 'الوظيفة في التأمينات', 'الوظيفه في التامينات', 'الوظيفة التأمينية'],
  company_account: ['الشركه', 'الشركة'],
  performance_number: ['رقم الاداء', 'رقم الأداء', 'الكود', 'الكود'],
  national_id: ['الرقم القومى 2', 'الرقم القومي 2', 'الرقم القومى', 'الرقم القومي'],
  status: ['الحاله', 'الحالة', 'حالة المؤمن عليه'],
};

export function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u0640\u064B-\u065F\u0670]/g, '') // tatweel and diacritics
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();
}

const NORMALIZED_ALIASES: Record<PrintField, string[]> = (() => {
  const out = {} as Record<PrintField, string[]>;
  (Object.keys(ALIASES) as PrintField[]).forEach((field) => {
    out[field] = ALIASES[field].map(normalizeHeader);
  });
  return out;
})();

/** Which column holds each field, found by header text only. */
export function mapHeaders(headerRow: unknown[]): Partial<Record<PrintField, number>> {
  const normalized = headerRow.map(normalizeHeader);
  const columns: Partial<Record<PrintField, number>> = {};
  (Object.keys(NORMALIZED_ALIASES) as PrintField[]).forEach((field) => {
    const index = normalized.findIndex((h) => h !== '' && NORMALIZED_ALIASES[field].includes(h));
    if (index >= 0) columns[field] = index;
  });
  return columns;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

/** A date cell as yyyy-mm-dd, from a Date, an Excel serial, or any of the three
 *  text shapes these files use (24/10/2026, 2026-11-05, 14-12-2025). */
export function toISODate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  // A day is a day (lib/dateOnly.ts): no toISOString, so Cairo does not lose one.
  if (value instanceof Date || typeof value === 'number') return dateOnly(value);
  const text = String(value).trim();
  if (!text) return null;
  let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) {
    const [, y, mo, d] = m;
    return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  m = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) {
    const [, d, mo, y] = m;
    return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return dateOnly(text);
}

export function normalizeNationalId(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const digits = String(Math.trunc(value));
    return digits.length === 14 ? digits : null;
  }
  const digits = String(value).replace(/[^0-9]/g, '');
  return digits.length === 14 ? digits : null;
}

export function normalizeAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const cleaned = String(value).replace(/[^\d.]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** The print writes the company a few ways; this keeps one code per company. */
export function normalizeAccount(value: unknown): string | null {
  const text = cellText(value);
  if (!text) return null;
  const key = text.replace(/\s+/g, '').toUpperCase();
  if (key === 'E.G' || key === 'EG' || key === 'EGYPTGAS' || key === 'غاز') return 'E.G';
  if (key === 'M.G' || key === 'MG') return 'M.G';
  if (key === 'DMC') return 'DMC';
  if (key === 'GASCO') return 'GASCO';
  if (key.startsWith('INTERN')) return 'INT';
  if (key === 'D05') return 'D05';
  return text;
}

function normalizeStatus(value: unknown): string | null {
  const text = cellText(value);
  if (!text) return null;
  const key = text.replace(/\s+/g, ' ').toLowerCase();
  if (key === 'active') return 'Active';
  if (key === 'not active') return 'Not Active';
  return text;
}

/**
 * Parse a sheet given as a matrix of cells. The header row is found, not
 * assumed: the first ten rows are scored by how many known columns they name,
 * and the best one wins, so a title row above the header is harmless.
 */
/**
 * `matrixText` is the same grid read with `raw: false` — the file's own text. When
 * it is given, a date cell keeps the sheet's spelling («12/3/2026») in `raw` under
 * its own header, next to the calendar day the parsed fields carry. Hassan,
 * 2026-12-16: a date that comes from a sheet is shown as the sheet writes it.
 */
export function parsePrintSheet(matrix: unknown[][], matrixText?: unknown[][]): ParsedPrint {
  let headerRowIndex = 0;
  let best: Partial<Record<PrintField, number>> = {};
  let bestScore = -1;
  for (let i = 0; i < Math.min(matrix.length, 10); i++) {
    const candidate = mapHeaders(matrix[i] ?? []);
    const score = Object.keys(candidate).length;
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
      headerRowIndex = i;
    }
  }
  const columns = best;
  const headerRow = matrix[headerRowIndex] ?? [];
  const usedIndexes = new Set(Object.values(columns));
  const headersSeen = headerRow.map((h) => cellText(h)).filter((h) => h !== '');
  const headersUnused = headerRow
    .map((h, i) => (usedIndexes.has(i) ? null : cellText(h)))
    .filter((h): h is string => !!h);

  const rows: ParsedPrintRow[] = [];
  const nidSeen = new Map<string, number>();
  const accounts: Record<string, number> = {};
  let latestPeriod: string | null = null;

  const pick = (row: unknown[], field: PrintField): unknown => {
    const index = columns[field];
    return index === undefined ? null : row[index];
  };

  for (let i = headerRowIndex + 1; i < matrix.length; i++) {
    const row = matrix[i] ?? [];
    if (!row.some((c) => cellText(c) !== '')) continue;

    const raw: Record<string, unknown> = {};
    headerRow.forEach((h, index) => {
      const key = cellText(h);
      if (key) raw[key] = row[index] ?? null;
    });
    if (matrixText) {
      const textRow = matrixText[i] ?? [];
      for (const field of ['subscription_start_date', 'wage_start_date', 'birth_date'] as const) {
        const index = columns[field];
        if (index === undefined) continue;
        const shown = cellText(textRow[index]);
        const header = cellText(headerRow[index]);
        if (shown && header) raw[header] = shown;
      }
    }

    const nationalId = normalizeNationalId(pick(row, 'national_id'));
    const subscriptionStart = toISODate(pick(row, 'subscription_start_date'));
    const account = normalizeAccount(pick(row, 'company_account'));
    const rowNumber = i + 1; // the number Excel shows

    if (subscriptionStart && (!latestPeriod || subscriptionStart > latestPeriod)) latestPeriod = subscriptionStart;
    if (nationalId) nidSeen.set(nationalId, (nidSeen.get(nationalId) ?? 0) + 1);
    if (account) accounts[account] = (accounts[account] ?? 0) + 1;

    rows.push({
      row_number: rowNumber,
      national_id: nationalId,
      insurance_number: cellText(pick(row, 'insurance_number')) || null,
      employee_name: cellText(pick(row, 'employee_name')) || null,
      insurance_job_title: cellText(pick(row, 'insurance_job_title')) || null,
      company_account: account,
      subscription_start_date: subscriptionStart,
      wage_start_date: toISODate(pick(row, 'wage_start_date')),
      insurance_salary: normalizeAmount(pick(row, 'insurance_salary')),
      performance_number: cellText(pick(row, 'performance_number')) || null,
      status: normalizeStatus(pick(row, 'status')),
      raw,
    });
  }

  const withNid = rows.filter((r) => r.national_id).length;
  const duplicates = [...nidSeen.values()].filter((n) => n > 1).reduce((sum, n) => sum + (n - 1), 0);

  return {
    rows,
    columns,
    headersSeen,
    headersUnused,
    headerRowIndex,
    stats: {
      rows_total: rows.length,
      rows_with_national_id: withNid,
      rows_without_national_id: rows.length - withNid,
      distinct_national_ids: nidSeen.size,
      duplicate_national_ids: duplicates,
      latest_period_start: latestPeriod,
      accounts,
    },
  };
}

/** The company a print row belongs to, in the codes the master uses. */
export function printAccountAliases(account: string | null): string[] | null {
  if (!account) return null;
  const key = account.replace(/\s+/g, '').toUpperCase();
  if (key === 'E.G' || key === 'EG') return ['E.G', 'EG', 'EGYPT GAS'];
  if (key === 'M.G' || key === 'MG') return ['M.G', 'MG'];
  return [account];
}
