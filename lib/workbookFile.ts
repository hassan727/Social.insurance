/**
 * What a file really is, read from its first bytes (2026-12-23).
 *
 * The import screens decided the format from the file NAME (`/\.(xlsx|xls)$/`), so a
 * real workbook whose name did not literally end in .xlsx/.xls was refused before a
 * single byte was read, and a file named .xlsx that is not a workbook passed the gate
 * and failed later. The format is the content, not the name: a ZIP container
 * (xlsx / xlsm / xlsb) or an OLE2 compound file (xls).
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

/** The picker's own filter: every format a workbook can arrive in, nothing else. */
export const WORKBOOK_ACCEPT = '.xlsx,.xls,.xlsm,.xlsb';

/**
 * The reason a file is not a workbook, said plainly — never one generic line.
 * A file that is not a workbook at all never reaches the parser, so this is the
 * only place the person can be told what their file actually is.
 */
export function notWorkbookMessage(bytes: Uint8Array): string {
  const head = Array.from(bytes.slice(0, 64))
    .map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ' '))
    .join('')
    .trim();
  if (/^</.test(head)) return 'الملف صفحة ويب (HTML) وليس ملف Excel — نزّل الورقة بصيغة xlsx.';
  if (/^Rar!/i.test(head)) return 'الملف مضغوط RAR وليس ملف Excel — فك الضغط واختر ملف xlsx من جواه.';
  if (/^,|^"?[\u0600-\u06FFA-Za-z0-9]+,/.test(head)) return 'الملف نصي (CSV) وليس ملف Excel — حوّله إلى xlsx.';
  if (/^%PDF/i.test(head)) return 'الملف PDF وليس ملف Excel — اختر ملف xlsx.';
  return 'الملف ليس ملف Excel صالحًا (لا xlsx ولا xls): محتواه لا يطابق أي صيغة مصنّف.';
}
