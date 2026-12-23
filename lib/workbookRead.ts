import 'server-only';
import * as XLSX from 'xlsx';
import { workbookKind, decodeText, notWorkbookMessage } from './workbookFile';

/**
 * One reader for every import file (2026-12-23).
 *
 * A workbook is read from its container; a text table (CSV/TSV, whatever its name
 * or extension says) is decoded — UTF-8 with or without a BOM, Windows-1256 when the
 * bytes are not valid UTF-8 — its delimiter is detected, and it is read as a table.
 * Nothing is converted on disk and nothing is written back: the bytes are read once.
 */
export type ReadImportResult =
  | { ok: true; workbook: XLSX.WorkBook; via: 'workbook' | 'text'; encoding?: string; delimiter?: string }
  | { ok: false; error: string };

export function readImportWorkbook(buffer: Buffer): ReadImportResult {
  if (workbookKind(buffer)) {
    try {
      return {
        ok: true,
        via: 'workbook',
        workbook: XLSX.read(buffer, { type: 'buffer', cellDates: true, cellText: true, raw: false }),
      };
    } catch {
      return { ok: false, error: 'الملف مصنّف Excel لكنه تالف أو محمي بكلمة سر — تعذر قراءته.' };
    }
  }
  const decoded = decodeText(buffer);
  if (!decoded) return { ok: false, error: notWorkbookMessage(buffer) };
  try {
    const workbook = XLSX.read(decoded.text, { type: 'string', raw: false, FS: decoded.delimiter });
    if (!workbook.SheetNames.length) return { ok: false, error: 'الملف نصي لكنه لا يحتوي على أي صفوف يمكن قراءتها.' };
    return { ok: true, via: 'text', workbook, encoding: decoded.encoding, delimiter: decoded.delimiter };
  } catch {
    return { ok: false, error: 'الملف نصي لكن تعذر قراءته كجدول — راجع الفواصل والترميز.' };
  }
}
