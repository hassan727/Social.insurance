import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseWorkbook } from '../lib/rebuild/workbookParser.ts';

const workbook = XLSX.utils.book_new();
const data = [
  ['عنوان الملف'],
  [null, null, null],
  ['الكود', 'الاسم', 'الرقم القومي'],
  ['100', 'أحمد', '29901011234567'],
  [null, null, null],
];
XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(data), 'Database');
const bytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

const parsed = parseWorkbook('employees.xlsx', new Uint8Array(bytes));
assert.equal(parsed.sheets.length, 1);
assert.equal(parsed.sheets[0].name, 'Database');
assert.equal(parsed.sheets[0].rows[2][0], 'الكود');
assert.equal(parsed.sheets[0].rows[3][1], 'أحمد');
assert.equal(parsed.sheets[0].rowCount, 5);
assert.equal(parsed.sheets[0].columnCount, 3);

assert.throws(() => parseWorkbook('employees.pdf', new Uint8Array(bytes)), /unsupported_file_type/);
assert.throws(() => parseWorkbook('empty.xlsx', new Uint8Array()), /empty_file/);
assert.throws(() => parseWorkbook('large.xlsx', new Uint8Array(bytes), { maxBytes: 1 }), /file_too_large/);
assert.throws(() => parseWorkbook('broken.xlsx', new Uint8Array([1, 2, 3])), /invalid_workbook/);

console.log('PASS rebuild workbook parser');
