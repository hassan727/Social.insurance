/**
 * What a file really is, read from its first bytes (2026-12-23).
 *
 * The import screens decided the format from the file NAME (`/\.(xlsx|xls)$/`), so a
 * real workbook whose name did not literally end in .xlsx/.xls was refused before a
 * single byte was read, and a file named .xlsx that is not a workbook passed the gate
 * and failed later. The format is the content, not the name: a ZIP container
 * (xlsx / xlsm / xlsb), an OLE2 compound file (xls), or plain text (CSV/TSV export).
 */

export type WorkbookKind = 'zip' | 'ole2' | null;

/** The four bytes a ZIP container starts with (xlsx/xlsm/xlsb are ZIP). */
export function workbookKind(bytes: Uint8Array): WorkbookKind {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 && bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  ) {
    return 'zip';
  }
  // OLE2 compound file: the old .xls (and .doc/.ppt) container.
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 && bytes[5] === 0xb1 && bytes[6] === 0x1a && bytes[7] === 0xe1
  ) {
    return 'ole2';
  }
  return null;
}

/** The picker's own filter: every format an import can arrive in, nothing else. */
export const WORKBOOK_ACCEPT = '.xlsx,.xls,.xlsm,.xlsb,.csv,.txt';

/**
 * The reason a file is not something this importer can read, said plainly.
 */
export function notWorkbookMessage(bytes: Uint8Array): string {
  const head = Array.from(bytes.slice(0, 64))
    .map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ' '))
    .join('')
    .trim();
  if (/^</.test(head)) return 'الملف صفحة ويب (HTML) وليس جدول بيانات — نزّل الورقة بصيغة xlsx أو csv.';
  if (/^Rar!/i.test(head)) return 'الملف مضغوط RAR وليس ملف Excel — فك الضغط واختر ملف xlsx من جواه.';
  if (/^%PDF/i.test(head)) return 'الملف PDF وليس ملف Excel — اختر ملف xlsx أو csv.';
  return 'الملف ليس مصنّف Excel ولا نصًا مقروءًا: محتواه غير معروف.';
}

export type DecodedText = { text: string; encoding: 'utf-8' | 'utf-8-bom' | 'windows-1256'; delimiter: string };

const SNIFF_BYTES = 8192;

/** A NUL or a burst of control bytes means this is not a text table. */
function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, SNIFF_BYTES);
  if (n === 0) return true;
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (b === 0) return true;
    if (b < 9 || (b > 13 && b < 32)) bad++;
  }
  return bad / n > 0.02;
}

/**
 * Decode a text table the way a Google Sheets / Excel export actually arrives:
 * UTF-8 with or without a BOM, and Windows-1256 for a file saved by an older Arabic
 * Windows. The delimiter is the one that separates the most fields in the first line.
 */
export function decodeText(bytes: Uint8Array): DecodedText | null {
  if (looksBinary(bytes)) return null;
  let encoding: DecodedText['encoding'] = 'utf-8';
  let text = '';
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    encoding = 'utf-8-bom';
    text = new TextDecoder('utf-8').decode(bytes.subarray(3));
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      try {
        text = new TextDecoder('windows-1256').decode(bytes);
        encoding = 'windows-1256';
      } catch {
        return null;
      }
    }
  }
  if (!text.trim()) return null;
  const firstLine = (text.split(/\r?\n/)[0] || '').slice(0, 4000);
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0, '|': 0 };
  for (const ch of firstLine) if (ch in counts) counts[ch] += 1;
  let delimiter = ',';
  let best = 0;
  for (const [ch, n] of Object.entries(counts)) {
    if (n > best) { best = n; delimiter = ch; }
  }
  return { text, encoding, delimiter };
}
