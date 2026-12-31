import * as XLSX from 'xlsx';

export interface ParsedWorkbookSheet {
  name: string;
  index: number;
  range: string | null;
  rows: unknown[][];
  rowCount: number;
  columnCount: number;
}

export interface ParsedWorkbook {
  fileName: string;
  fileType: 'xlsx' | 'xls' | 'csv';
  sheets: ParsedWorkbookSheet[];
  totalRows: number;
}

export interface WorkbookParseOptions {
  maxBytes?: number;
  allowedExtensions?: readonly string[];
}

const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;
const DEFAULT_EXTENSIONS = ['xlsx', 'xls', 'csv'] as const;

function extensionOf(fileName: string): string {
  const index = fileName.lastIndexOf('.');
  return index < 0 ? '' : fileName.slice(index + 1).toLocaleLowerCase('en');
}

/**
 * Parses an uploaded workbook in memory only. Does not upload, import, or persist it.
 * Raw cell values and blank rows are retained for accurate source-row numbering.
 */
export function parseWorkbook(
  fileName: string,
  input: ArrayBuffer | Uint8Array,
  options: WorkbookParseOptions = {},
): ParsedWorkbook {
  const bytes = input instanceof Uint8Array ? input.byteLength : input.byteLength;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const allowed = options.allowedExtensions ?? DEFAULT_EXTENSIONS;
  const extension = extensionOf(fileName);

  if (!allowed.includes(extension)) {
    throw new Error('unsupported_file_type');
  }
  if (bytes === 0) throw new Error('empty_file');
  if (bytes > maxBytes) throw new Error('file_too_large');

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(input, {
      type: 'array',
      raw: true,
      cellDates: false,
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
    });
  } catch {
    throw new Error('invalid_workbook');
  }

  if (!Array.isArray(workbook.SheetNames) || workbook.SheetNames.length === 0) {
    throw new Error('invalid_workbook');
  }

  const sheets = workbook.SheetNames.map((name, index) => {
    const sheet = workbook.Sheets[name];
    const range = sheet?.['!ref'] ?? null;
    const rows = sheet
      ? XLSX.utils.sheet_to_json<unknown[]>(sheet, {
          header: 1,
          range: range ? { s: { r: 0, c: 0 }, e: XLSX.utils.decode_range(range).e } : undefined,
          raw: true,
          defval: null,
          blankrows: true,
        }).map((row) => [...row])
      : [];

    return {
      name,
      index,
      range,
      rows,
      rowCount: rows.length,
      columnCount: rows.reduce((max, row) => Math.max(max, row.length), 0),
    };
  });

  return {
    fileName,
    fileType: extension as ParsedWorkbook['fileType'],
    sheets,
    totalRows: sheets.reduce((sum, sheet) => sum + sheet.rowCount, 0),
  };
}
