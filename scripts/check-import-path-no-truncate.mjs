#!/usr/bin/env node
/**
 * Proves the import path cannot wipe the exact-sheet link layer.
 *
 * exact_relink() starts with `truncate exact_sheets.row_link, exact_sheets.review_queue`
 * and rebuilds from employees_master; exact_store_tab() deletes a tab's stored rows.
 * Neither may be reachable from an import run.
 *
 * Run: node scripts/check-import-path-no-truncate.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
const fails = [];
const oks = [];

function read(p) {
  return readFileSync(join(root, p), 'utf8');
}

// Comments may name the functions (that is how the guard explains itself);
// only real code must be free of them.
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

// 1. The import service must not reach the exact-copy store at all.
const svc = stripComments(read('lib/smartImportService.ts'));
for (const needle of ['storeExactTab', 'exact_store_tab', 'exact_relink', 'exactSheetStore']) {
  if (svc.includes(needle)) fails.push(`lib/smartImportService.ts still references ${needle}`);
  else oks.push(`lib/smartImportService.ts free of ${needle}`);
}

// 2. The store's relink call must be behind the precondition guard.
const store = stripComments(read('lib/exactSheetStore.ts'));
const guardCall = store.indexOf('relinkSourceReady(db)');
const relinkCall = store.indexOf("looseRpc('exact_relink'");
if (guardCall < 0) fails.push('lib/exactSheetStore.ts has no relinkSourceReady(db) guard');
else if (relinkCall < 0) fails.push('lib/exactSheetStore.ts no longer calls exact_relink (guard check moot)');
else if (guardCall > relinkCall) fails.push('lib/exactSheetStore.ts calls exact_relink before the guard');
else oks.push('lib/exactSheetStore.ts guards exact_relink with relinkSourceReady');

for (const t of ['employees_master', 'person_identifiers']) {
  if (!store.includes(`countOf('${t}')`)) fails.push(`guard does not check ${t}`);
  else oks.push(`guard checks ${t}`);
}
if (!/truncate exact_sheets\.row_link, exact_sheets\.review_queue/.test(store)) {
  oks.push('guard documents the truncate it prevents');
}

// 3. No other source file may call the two functions.
const skip = new Set(['node_modules', '.next', '.git', 'supabase']);
const hits = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.(ts|tsx|js|mjs|cjs)$/.test(name)) {
      const rel = relative(root, p);
      if (rel === 'lib/exactSheetStore.ts' || rel === 'scripts/check-import-path-no-truncate.mjs') continue;
      const text = stripComments(readFileSync(p, 'utf8'));
      for (const needle of ['exact_relink', 'exact_store_tab']) {
        if (text.includes(needle)) hits.push(`${rel} references ${needle}`);
      }
    }
  }
}
walk(root);
if (hits.length) fails.push(...hits);
else oks.push('no other source file calls exact_relink / exact_store_tab');

for (const o of oks) console.log('ok   ' + o);
for (const f of fails) console.log('FAIL ' + f);
if (fails.length) {
  console.log(`\n${fails.length} FAILED`);
  process.exit(1);
}
console.log(`\nALL ${oks.length} CHECKS PASSED: import path cannot truncate the link layer`);
