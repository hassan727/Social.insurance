// Replay a real payroll file through the identity rules — before and after 2026-12-20.
//
//   node test/identity-replay.mjs --file <payroll.csv> --master <master.json> [--account 2]
//
// master.json is the master's own state: [{ id, account_id, national_id, employee_code,
// employee_name }]. The script reads the file's rows exactly the way the importer reads
// them (lib/rowIdentity.ts over the synonym table), decides each row with the identity
// module, and prints what the import would have done.
//
// Two runs are reported:
//   BEFORE  the rules as they shipped on 2026-12-15 (git HEAD before this change): a row
//           whose national ID is missing or unusable is refused before any decision, and
//           a usable national ID that is not in the master is a new person.
//   AFTER   the rules of 2026-12-20: the national ID first, then the code and the name
//           inside the account.
//
// This is a diagnostic, not a suite check: it needs a real file and a real master.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = (name, fallback = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const file = arg('file');
const masterPath = arg('master');
// Files to run FIRST (comma-separated): they carry the national IDs, so they are what fills
// the codes onto the master before a file without a national-ID column arrives.
const prime = (arg('prime', '') || '').split(',').map((f) => f.trim()).filter(Boolean);
// The column dictionary, as the database seeds it: the registered sheets' own spellings plus
// every header the stored rows actually carry. Built by the seed script from the database.
const dictionaryPath = arg('dictionary');
const account = Number(arg('account', '2'));
if (!file || !masterPath) {
  console.error('usage: node test/identity-replay.mjs --file <payroll.csv> --master <master.json> [--account 2]');
  process.exit(2);
}

const out = mkdtempSync(join(tmpdir(), 'identity-replay-'));
const tsc = (files) => execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--moduleResolution', 'node', '--outDir', out,
  ...files,
], { stdio: 'inherit' });
tsc(['lib/identityMatching.ts', 'lib/rowIdentity.ts', 'lib/columnDictionary.ts', 'lib/nationalId.ts']);
const require = createRequire(import.meta.url);
const { decideIdentity, buildIdentityIndexes } = require(join(out, 'identityMatching.js'));
const { readRowIdentity } = require(join(out, 'rowIdentity.js'));
const { buildDictionary, bindHeaders } = require(join(out, 'columnDictionary.js'));
const dictionary = dictionaryPath
  ? buildDictionary(JSON.parse(readFileSync(dictionaryPath, 'utf8')))
  : buildDictionary([]);
const bindOf = (head, rows) => bindHeaders(head, dictionary, rows.slice(0, 200));
const { checkNationalId } = require(join(out, 'nationalId.js'));

// ── the file, as a sheet ────────────────────────────────────────────────────
function parseCsv(path) {
  const txt = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (quoted) {
      if (c === '"') {
        if (txt[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const table = parseCsv(file);
const headers = (table[0] || []).map((h) => String(h ?? '').trim());
const dataRows = table.slice(1).filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
const bindings = bindOf(headers, dataRows);
if (dictionaryPath) {
  console.log('headers ->', bindings.map((b) => `${b.header || '(فاضي)'}=${b.field ?? '—'}/${b.method}`).join('  '));
}

// ── the master, as the importer loads it ────────────────────────────────────
const master = JSON.parse(readFileSync(masterPath, 'utf8')).map((m) => ({
  id: String(m.id),
  account_id: m.account_id === null || m.account_id === undefined ? null : Number(m.account_id),
  national_id: m.national_id ?? null,
  employee_code: m.employee_code ?? null,
  employee_name: m.employee_name ?? null,
}));

const cleanCode = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim().replace(/[\u0660-\u0669]/g, (d) => String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(d)));
  const digits = s.replace(/[^0-9a-zA-Z]/g, '');
  return digits || null;
};
const cleanNid = (v) => {
  if (v === null || v === undefined || v === '') return null;
  let s = String(v).trim().replace(/[\u0660-\u0669]/g, (d) => String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(d)));
  if (/^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/.test(s)) {
    const n = Number(s);
    if (!Number.isNaN(n)) s = BigInt(Math.round(n)).toString();
  }
  if (/^\d+\.0+$/.test(s)) s = s.slice(0, s.indexOf('.'));
  const digits = s.replace(/[^0-9]/g, '');
  return digits || null;
};

// ── replay ─────────────────────────────────────────────────────────────────
const index = buildIdentityIndexes(master);

// ── the files that come first: a row with a sound national ID and a code promotes the code
//    onto the person's own record (the import's own rule) ────────────────────────────────
if (prime.length) {
  let promoted = 0;
  for (const path of prime) {
    const rows = parseCsv(path).slice(1).filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
    const head = (parseCsv(path)[0] || []).map((h) => String(h ?? '').trim());
    const primeBind = bindOf(head, rows);
    for (const cells of rows) {
      const identity = readRowIdentity({}, primeBind, cells);
      const code = cleanCode(identity.code);
      const rawNid = cleanNid(identity.nationalId);
      const name = identity.name ? String(identity.name).trim() : null;
      const sound = !!rawNid && rawNid.length === 14 && checkNationalId(rawNid).ok;
      const d = decideIdentity({ national_id: rawNid, employee_code: code, employee_name: name }, account, index, sound);
      if (d.kind === 'match' && d.promotion && code && !d.employee.employee_code) {
        d.employee.employee_code = code;
        const k = `${account}:${code}`;
        const list = index.byCodeInAccount.get(k);
        if (list) list.push(d.employee); else index.byCodeInAccount.set(k, [d.employee]);
        promoted++;
      }
    }
    console.log(`primed from ${path.split('/').pop()}: ${rows.length} rows`);
  }
  console.log(`codes written onto the master by the first files: ${promoted}\n`);
}
const tally = { before: {}, after: {} };
const bump = (side, key) => { tally[side][key] = (tally[side][key] ?? 0) + 1; };
const examples = { before: {}, after: {} };
const note = (side, key, text) => {
  if (!examples[side][key]) examples[side][key] = [];
  if (examples[side][key].length < 3) examples[side][key].push(text);
};

let rowNumber = 1;
for (const cells of dataRows) {
  rowNumber++;
  const identity = readRowIdentity({}, bindings, cells);
  const code = cleanCode(identity.code);
  const rawNid = cleanNid(identity.nationalId);
  const name = identity.name ? String(identity.name).trim() : null;
  const sound = !!rawNid && rawNid.length === 14 && checkNationalId(rawNid).ok;

  // BEFORE: the importer refused any row without a usable national ID before deciding.
  if (!sound) {
    bump('before', 'refused: no usable national ID');
    note('before', 'refused: no usable national ID', `${rowNumber}: ${name ?? ''} / ${code ?? ''}`);
  } else {
    const d = decideIdentity({ national_id: rawNid, employee_code: code, employee_name: name }, account, index, true);
    const key = d.kind === 'match' ? `matched by ${d.basis}` : d.kind === 'new' ? 'new person' : `review: ${d.basis}`;
    bump('before', key);
    note('before', key, `${rowNumber}: ${name ?? ''} / ${code ?? ''}`);
  }

  // AFTER: the same row through the rules of 2026-12-20.
  const d = decideIdentity({ national_id: rawNid, employee_code: code, employee_name: name }, account, index, sound);
  const key = d.kind === 'match' ? `matched by ${d.basis}${d.promotion ? ' (+code written on the record)' : ''}` : d.kind === 'new' ? 'new person' : `review: ${d.basis}`;
  bump('after', key);
  note('after', key, `${rowNumber}: ${name ?? ''} / ${code ?? ''}`);
  if (d.kind === 'match' && d.promotion && code) {
    // the import writes the code onto the record: later rows match him by it
    const k = `${account}:${code}`;
    const list = index.byCodeInAccount.get(k);
    if (list) list.push(d.employee); else index.byCodeInAccount.set(k, [d.employee]);
  }
}

// ── the same file uploaded again, after the first run taught the master its codes ──
{
  const again = {};
  let n = 1;
  for (const cells of dataRows) {
    n++;
    const identity = readRowIdentity({}, bindings, cells);
    const code = cleanCode(identity.code);
    const rawNid = cleanNid(identity.nationalId);
    const name = identity.name ? String(identity.name).trim() : null;
    const sound = !!rawNid && rawNid.length === 14 && checkNationalId(rawNid).ok;
    const d = decideIdentity({ national_id: rawNid, employee_code: code, employee_name: name }, account, index, sound);
    const key = d.kind === 'match' ? `matched by ${d.basis}` : d.kind === 'new' ? 'new person' : `review: ${d.basis}`;
    again[key] = (again[key] ?? 0) + 1;
  }
  console.log('\n== AFTER, THE SAME FILE UPLOADED AGAIN (the codes learned on the first run)');
  for (const [k, v] of Object.entries(again).sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(6)}  ${k}`);
  const written = Object.entries(again).filter(([k]) => k.startsWith('matched') || k === 'new person').reduce((t, [, v]) => t + v, 0);
  console.log(`  ---- written ${written} of ${dataRows.length}`);
}

const print = (side) => {
  const rows = Object.entries(tally[side]).sort((a, b) => b[1] - a[1]);
  console.log(`\n== ${side.toUpperCase()}`);
  for (const [k, v] of rows) {
    console.log(`  ${String(v).padStart(6)}  ${k}`);
    for (const e of examples[side][k] ?? []) console.log(`             ${e}`);
  }
  const written = rows.filter(([k]) => k.startsWith('matched') || k === 'new person').reduce((n, [, v]) => n + v, 0);
  const review = rows.filter(([k]) => k.startsWith('review') || k.startsWith('refused')).reduce((n, [, v]) => n + v, 0);
  console.log(`  ---- written ${written}, not written ${review}, of ${dataRows.length}`);
};

console.log(`file: ${file}`);
console.log(`master: ${masterPath} (${master.length} rows, account ${account})`);
console.log(`data rows: ${dataRows.length}`);
print('before');
print('after');
writeFileSync(join(tmpdir(), 'identity-replay-result.json'), JSON.stringify({ file, masterPath, rows: dataRows.length, tally }, null, 2));
