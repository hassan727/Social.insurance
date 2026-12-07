#!/usr/bin/env node
// Lists every place that still scopes data by company text instead of account_id.
//
//   node scripts/check-account-scope.mjs          list and exit 1 if any remain
//   node scripts/check-account-scope.mjs --quiet  exit code only
//
// The rule: a record belongs to the account it was imported into, and reads are
// filtered on account_id. company_account is free text with many spellings
// ("E.G", "EG", "m.g", "M.G" ...), so filtering on it silently drops rows.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const SCAN = ['app', 'lib', 'components'];
const EXT = /\.(ts|tsx|mjs|js)$/;
const SKIP_DIRS = new Set(['node_modules', '.next', '.git', 'dist', 'build']);

const RULES = [
  { id: 'filter-text-account', re: /\.(eq|neq|in|is|like|ilike|gt|gte|lt|lte)\(\s*['"]company_account['"]/i, why: 'فلترة على نص الشركة بدل account_id' },
  { id: 'filter-text-account', re: /['"]company_account\.(eq|neq|in|like|ilike)\./i, why: 'فلترة على نص الشركة بدل account_id' },
  { id: 'filter-text-account', re: /\.or\([^)]*company_account/i, why: 'شرط or على نص الشركة' },
  { id: 'hardcoded-account-text', re: /['"](m\.g\.?|e\.g\.?|e g|m g)['"]/i, why: 'اسم حساب مكتوب بالإيد كنص' },
  { id: 'by-account-text-map', re: /by_account\s*\[\s*['"]/i, why: 'خريطة أرقام مربوطة بنص الحساب' },
];

function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (EXT.test(name)) out.push(full);
  }
  return out;
}

const files = SCAN.flatMap((d) => walk(join(ROOT, d), []));
const hits = [];
let scoped = 0;

for (const file of files) {
  const text = readFileSync(file, 'utf8');
  scoped += (text.match(/\.eq\(\s*['"]account_id['"]/g) || []).length;
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    // a display of the company label is fine; only filters and literals count
    for (const rule of RULES) {
      if (rule.re.test(line)) {
        hits.push({ file: relative(ROOT, file), line: i + 1, id: rule.id, why: rule.why, text: line.trim().slice(0, 160) });
        break;
      }
    }
  });
}

const quiet = process.argv.includes('--quiet');
if (!quiet) {
  console.log(`checked ${files.length} files, ${scoped} account_id filters`);
  if (hits.length === 0) {
    console.log('no company-text account filters left');
  } else {
    const byFile = new Map();
    for (const h of hits) {
      if (!byFile.has(h.file)) byFile.set(h.file, []);
      byFile.get(h.file).push(h);
    }
    console.log(`\n${hits.length} place(s) still scope by company text:\n`);
    for (const [file, list] of [...byFile.entries()].sort((a, b) => b[1].length - a[1].length)) {
      console.log(`${file}  (${list.length})`);
      for (const h of list) console.log(`  ${h.line}: ${h.why}\n      ${h.text}`);
    }
  }
}
process.exitCode = hits.length === 0 ? 0 : 1;
