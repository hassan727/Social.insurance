// Plain node check for lib/importMapping.ts. No test framework, nothing installed.
//   node --experimental-strip-types tests/importMapping.check.mjs [sheets.json]
// sheets.json is the dump of every real file: { "f1.xlsx": [ {name, rows}, ... ] }
import { readFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// compiled here so the module's own relative imports resolve the way they do in the app
const buildDir = mkdtempSync(join(tmpdir(), 'import-mapping-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--esModuleInterop', '--outDir', buildDir, 'lib/importMapping.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { findHeaderRow, mapColumns, fileSignature, foldHeader } = require(join(buildDir, 'importMapping.js'));

// The real-file section needs a dump of the actual monthly files; without it
// only the synthetic checks run.
const src = process.argv[2] || '';
let book = {};
if (src) {
  try {
    book = JSON.parse(readFileSync(src, 'utf8'));
  } catch (err) {
    console.log(`could not read ${src}: ${err.message}`);
  }
} else {
  console.log('no sheets dump given: real-file section skipped');
}

let pass = 0;
let fail = 0;
const failures = [];
const note = (ok, label, detail) => {
  if (ok) pass++;
  else {
    fail++;
    failures.push(`${label}: ${detail}`);
  }
};

const cell = (v) => (v === null || v === undefined ? '' : String(v).trim());
const isBlank = (row) => row.every((c) => cell(c) === '');

function kindOf(headers) {
  const f = headers.map((h) => foldHeader(h)).join(' ');
  if (f.includes('تامين') && (f.includes('اجر') || f.includes('حصه'))) return 'insurance';
  if (f.includes('استماره')) return 'incoming_insurance';
  return 'payroll';
}

console.log('== real files ==');
console.log(['file / sheet', 'sig', 'hdr', 'code', 'nid', 'name', 'wage', 'salary', 'net', 'auto', 'missing'].join(' | '));
const sheets = [];
const skipped = [];
for (const [file, list] of Object.entries(book)) {
  for (const sheet of list) {
    const rows = sheet.rows.filter((r) => !isBlank(r));
    if (rows.length < 3) continue;
    const headerRow = findHeaderRow(rows);
    const headers = rows[headerRow];
    const filledHeaders = headers.filter((h) => cell(h) !== '').length;
    if (filledHeaders < 4) continue;
    const data = rows.slice(headerRow + 1).filter((r) => !isBlank(r));
    if (data.length < 2) continue;
    const kind = kindOf(headers);
    const m = mapColumns(headers, data, { kind });
    const has = (f) => m.columns.some((c) => c.field === f);
    // a sheet with no employee column anywhere is not an import sheet (a fees
    // summary, a serial list); it is skipped, never refused.
    if (!has('employee_code') && !has('employee_name')) {
      skipped.push(`${file} / ${sheet.name}`);
      continue;
    }
    sheets.push({ file, sheet: sheet.name, kind, m });
    console.log(
      [
        `${file} / ${sheet.name}`,
        m.signature,
        headerRow,
        has('employee_code') ? 'ok' : 'MISSING',
        has('national_id') ? 'ok' : '-',
        has('employee_name') ? 'ok' : '-',
        has('insured_wage') ? 'ok' : '-',
        has('salary') ? 'ok' : '-',
        has('net_pay') ? 'ok' : '-',
        m.autoAccepted ? 'yes' : 'no',
        m.missingRequired.join(',') || '-',
      ].join(' | '),
    );
    note(m.missingRequired.length === 0, `${file}/${sheet.name} required`, `missing ${m.missingRequired.join(',')}`);
    const codeCol = m.columns.find((c) => c.field === 'employee_code');
    note(!!codeCol && codeCol.confidence >= 0.5, `${file}/${sheet.name} code`, 'no confident employee_code');
    // every mapped amount column must really hold numbers
    for (const c of m.columns) {
      if (!c.field || !['insured_wage', 'employee_share', 'employer_share', 'total_contribution', 'salary', 'gross_total', 'net_pay'].includes(c.field)) continue;
      const vals = data.map((r) => cell(r[c.index])).filter((v) => v !== '');
      const numeric = vals.filter((v) => /^-?[\d.,]+$/.test(v)).length;
      note(vals.length === 0 || numeric / vals.length >= 0.7, `${file}/${sheet.name} ${c.field}`, `column «${c.header}» mostly not numbers`);
    }
  }
}
console.log(`\n${sheets.length} import sheets checked, ${skipped.length} skipped as not employee sheets:`);
console.log('  ' + skipped.join('\n  '));

// ---- header spelling variants must map the same ----
console.log('\n== header variants ==');
const base = ['م', 'رقم الاداء', 'الاسم', 'الوظيفة', 'الموقع', 'الرقم  التأمينى', 'الرقم القومى ', 'الحالة التامينية', 'الأجر الشهرى التأميني', 'حصة الموظف  11%', 'حصة الشركة 18.75%', 'اجمالي مبلغ الاشتراك الشهري', 'ملاحظات'];
const baseData = [
  ['1', '50021', 'مصطفى محمد عبد الله', 'عامل', 'المركزية', '43660004', '28710010125572', 'مؤمن عليه', '7000', '770', '1312.5', '2082.5', ''],
  ['2', '50558', 'احمد مصطفى سعيد', 'سائق', 'المركزية', '69094256', '29212202100054', 'مؤمن عليه', '7000', '770', '1312.5', '2082.5', ''],
  ['3', '50003', 'رنا كمال الدين', 'عامل', 'العريش', '82370609', '29103293400141', 'مؤمن عليه', '7000', '770', '1312.5', '2082.5', ''],
];
const expect = { 1: 'employee_code', 2: 'employee_name', 3: 'job_title', 4: 'region', 5: 'insurance_number', 6: 'national_id', 7: 'insurance_status', 8: 'insured_wage', 9: 'employee_share', 10: 'employer_share', 11: 'total_contribution' };
const variants = [
  ['as written', (h) => h],
  ['no spaces', (h) => h.replace(/\s+/g, '')],
  ['extra spaces', (h) => h.replace(/ /g, '   ')],
  ['ة instead of ه', (h) => h.replace(/ه/g, 'ة')],
  ['ى instead of ي', (h) => h.replace(/ي/g, 'ى')],
  ['أ instead of ا', (h) => h.replace(/ا/g, 'أ')],
  ['UPPER english', (h) => h.toUpperCase()],
  ['trailing colon', (h) => h + ' :'],
];
const sig0 = fileSignature(base);
for (const [label, fn] of variants) {
  const headers = base.map(fn);
  const m = mapColumns(headers, baseData, { kind: 'insurance' });
  let bad = [];
  for (const [i, field] of Object.entries(expect)) {
    const got = m.columns[Number(i)].field;
    if (got !== field) bad.push(`col${Number(i) + 1} got ${got}`);
  }
  note(bad.length === 0, `variant ${label}`, bad.join(', '));
  note(fileSignature(headers) === sig0, `variant ${label} signature`, 'signature changed');
}

// ---- unknown headers: content must carry it ----
console.log('\n== unknown headers, content detection ==');
const junk = base.map((_, i) => `col${i + 1}`);
const mc = mapColumns(junk, baseData, { kind: 'insurance' });
const gotFields = mc.columns.map((c) => c.field);
note(gotFields[1] === 'employee_code', 'content employee_code', `got ${gotFields[1]}`);
note(gotFields[2] === 'employee_name', 'content employee_name', `got ${gotFields[2]}`);
note(gotFields[6] === 'national_id', 'content national_id', `got ${gotFields[6]}`);
note(gotFields[5] === 'insurance_number', 'content insurance_number', `got ${gotFields[5]}`);
note(mc.missingRequired.length === 0, 'content required', `missing ${mc.missingRequired.join(',')}`);

// a payroll sheet with only dates and money and no code at all: must not invent one
const noCode = [['x', 'y', 'z'], ['2026-01-01', 'الاسم هنا كامل', '1000'], ['2026-02-01', 'اسم تاني كامل', '2000'], ['2026-03-01', 'اسم تالت كامل', '3000']];
const mn = mapColumns(noCode[0], noCode.slice(1), { kind: 'payroll' });
note(mn.missingRequired.includes('employee_code'), 'no code is not invented', 'a code column was invented');

// ---- position template as last resort ----
console.log('\n== position template ==');
const tpl = { name: 'شيت التأمينات', fields: [null, 'employee_code', 'employee_name', 'job_title', 'region', 'insurance_number', 'national_id', 'insurance_status', 'insured_wage', 'employee_share', 'employer_share', 'total_contribution', null] };
const mp = mapColumns(junk, baseData, { kind: 'insurance', templates: [tpl] });
note(mp.columns[3].field === 'job_title' && mp.columns[3].method === 'position', 'template fills open column', `method ${mp.columns[3].method}`);
note(mp.columns[6].field === 'national_id' && mp.columns[6].method === 'content', 'content beats template', `method ${mp.columns[6].method}`);

// ---- remembered choice from an earlier upload ----
console.log('\n== remembered mapping ==');
const weird = ['عمود١', 'عمود٢', 'عمود٣'];
const mem = { [foldHeader('عمود٢')]: 'employee_code' };
const mr = mapColumns(weird, [['1', '50021', 'x'], ['2', '50558', 'y'], ['3', '50003', 'z']], { kind: 'payroll', remembered: mem });
note(mr.columns[1].field === 'employee_code' && mr.columns[1].reason.includes('محفوظ'), 'remembered wins', `${mr.columns[1].field} / ${mr.columns[1].reason}`);

// ---- header row below a title line ----
console.log('\n== header row detection ==');
const titled = [['شركة الغاز — بيان المرتبات يناير 2026'], base, ...baseData];
note(findHeaderRow(titled) === 1, 'title row skipped', `found ${findHeaderRow(titled)}`);
note(findHeaderRow([base, ...baseData]) === 0, 'header on row 1', `found ${findHeaderRow([base, ...baseData])}`);

// ---- duplicate columns ----
console.log('\n== duplicate columns ==');
const dup = ['الرقم القومى', 'الرقم القومى', 'الاسم', 'رقم الاداء'];
const dupData = [['30206291900099', '', 'كريم محمد على سالم', '53785'], ['30209271700777', '', 'احمد ربيع الغفار', '52903'], ['28512030101282', '', 'ياسمين جمال جمعة', '53353']];
const md = mapColumns(dup, dupData, { kind: 'payroll' });
const kept = md.columns.find((c) => c.field === 'national_id');
note(!!kept && kept.index === 0, 'fuller duplicate kept', `kept ${kept && kept.index}`);

console.log(`\nRESULT pass=${pass} fail=${fail}`);
if (fail) {
  console.log('\nFAILURES:');
  failures.forEach((f) => console.log(' - ' + f));
  process.exitCode = 1;
}
