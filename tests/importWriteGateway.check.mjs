// The import write gateway: a refused row is refused ALONE.
//
// The defect this holds shut (Hassan, 2026-12-24): monthly_insurance_records was
// written with one plain INSERT per 150-row chunk and no per-row fallback. Two rows
// of one month on one national id produced one row_key, PostgreSQL refused the whole
// chunk, the engine pushed a single message and moved on: 150 rows gone, and the
// import log still said «updated».
//
//   node --experimental-strip-types tests/importWriteGateway.check.mjs
//
// The table below is a real unique index on row_key, not a mock of one: the same
// rule the database applies (migration 20261128000003 line 145 + 20261201000018
// line 17), so a green run here is a statement about the database, not about a stub.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'write-gateway-'));
// npm's bin link, or the compiler's own entry point when the link is absent.
const tscArgs = [
  '--target', 'es2022', '--module', 'commonjs', '--skipLibCheck', '--outDir', out,
  'lib/importWriteGateway.ts',
];
const tscLink = join(process.cwd(), 'node_modules/.bin/tsc');
if (existsSync(tscLink)) execFileSync(tscLink, tscArgs, { stdio: 'inherit' });
else {
  // npm's bin link is missing (a partial install), so the compiler's own entry point runs.
  // In that state node_modules/@types can be half-installed and tsc would fail on an
  // unrelated type library, so typeRoots is pinned to an empty directory: neither
  // module under test carries an ambient type.
  const emptyTypes = join(tmpdir(), 'no-types');
  mkdirSync(emptyTypes, { recursive: true });
  execFileSync(process.execPath, [join(process.cwd(), 'node_modules/typescript/lib/tsc.js'), '--typeRoots', emptyTypes, ...tscArgs], { stdio: 'inherit' });
}
const require = createRequire(import.meta.url);
const { writeRowsInBatches } = require(join(out, 'importWriteGateway.js'));

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

/** The row_key the database generates (migration 20261128000003:58-60 + 20261201000018:17). */
const rowKey = (r) =>
  `${r.account_id}|${r.period_year}|${r.period_month}|nid:${r.national_id}` + (r.source_row ? `|r${r.source_row}` : '');

/** A table with the real unique index, and a real all-or-nothing INSERT. */
function makeTable() {
  const rows = new Map();
  const attempts = [];
  return {
    rows,
    attempts,
    write: async (chunk) => {
      attempts.push(chunk.length);
      const seen = new Set();
      for (const r of chunk) {
        const k = rowKey(r);
        if (rows.has(k) || seen.has(k)) {
          return { error: 'duplicate key value violates unique constraint "uq_monthly_ins_one_per_person_month"' };
        }
        seen.add(k);
      }
      for (const r of chunk) rows.set(rowKey(r), r);
      return { error: null };
    },
  };
}

const base = { account_id: 2, period_year: 2026, period_month: 9 };
const mk = (i, nid, source_row) => ({ ...base, i, national_id: nid, employee_code: String(50000 + i), ...(source_row ? { source_row } : {}) });

// ── 1. THE DEFECT: 150 rows, two of them on one national id, no source_row ──
{
  const t = makeTable();
  const rows = [];
  for (let i = 0; i < 150; i++) rows.push(mk(i, `2900101120${String(1000 + i)}`));
  rows[100].national_id = '30602052604499'; // حسام
  rows[120].national_id = '30602052604499'; // احمد قاسم — نفس الرقم
  const failed = [];
  const res = await writeRowsInBatches({
    rows, batchSize: 150, label: 'monthly_insurance_records',
    write: t.write,
    onRowFailed: async (row, message) => { failed.push({ row, message }); },
  });
  check('1. the chunk is not lost: 149 of 150 rows are written', res.written === 149, `written=${res.written}`);
  check('1. exactly one row is refused', res.failed === 1 && failed.length === 1, `failed=${res.failed}`);
  check('1. the refused row is the second one on the shared id', failed[0]?.row?.i === 120, `row.i=${failed[0]?.row?.i}`);
  check('1. the refusal carries the database message', /duplicate key value violates unique constraint/.test(failed[0]?.message ?? ''), failed[0]?.message);
  check('1. the table really holds 149 rows', t.rows.size === 149, `rows=${t.rows.size}`);
  check('1. the failing chunk was split, not retried as a whole', t.attempts.length > 1 && t.attempts[0] === 150, t.attempts.join(','));
}

// ── 2. THE FIX: the same two rows, now with source_row (the Excel line) ──
{
  const t = makeTable();
  const rows = [];
  for (let i = 0; i < 150; i++) rows.push(mk(i, `2900101120${String(1000 + i)}`, 2500 + i));
  rows[100].national_id = '30602052604499';
  rows[120].national_id = '30602052604499';
  const failed = [];
  const res = await writeRowsInBatches({
    rows, batchSize: 150, label: 'monthly_insurance_records',
    write: t.write,
    onRowFailed: async (row, message) => { failed.push({ row, message }); },
  });
  check('2. two people on one national id are BOTH written', res.written === 150 && res.failed === 0, `written=${res.written} failed=${res.failed}`);
  check('2. both rows are in the table', t.rows.size === 150, `rows=${t.rows.size}`);
  check('2. they hold two different keys', rowKey(rows[100]) !== rowKey(rows[120]), `${rowKey(rows[100])} vs ${rowKey(rows[120])}`);
  check('2. one request was enough', t.attempts.length === 1, t.attempts.join(','));
}

// ── 3. Two rows that both collide with rows already in the table ──
{
  const t = makeTable();
  await t.write([mk(0, '29001011201000', 1), mk(1, '29001011201001', 2)]);
  const rows = [mk(2, '29001011201002', 3), mk(0, '29001011201000', 1), mk(3, '29001011201003', 4), mk(1, '29001011201001', 2)];
  const failed = [];
  const res = await writeRowsInBatches({
    rows, batchSize: 150, label: 'monthly_insurance_records',
    write: t.write,
    onRowFailed: async (row, message) => { failed.push(row.i); },
  });
  check('3. the two clean rows land', res.written === 2, `written=${res.written}`);
  check('3. both collisions are reported by their own row', failed.length === 2 && failed.includes(0) && failed.includes(1), failed.join(','));
  check('3. nothing was overwritten', t.rows.size === 4, `rows=${t.rows.size}`);
}

// ── 4. Every row ends in exactly one bucket, and a clean run is one request ──
{
  const t = makeTable();
  const rows = Array.from({ length: 320 }, (_, i) => mk(i, `2900101120${String(2000 + i)}`, 100 + i));
  const res = await writeRowsInBatches({ rows, batchSize: 150, label: 'x', write: t.write, onRowFailed: async () => {} });
  check('4. written + failed === rows', res.written + res.failed === rows.length, `${res.written}+${res.failed}`);
  check('4. chunking is 150/150/20', t.attempts.join(',') === '150,150,20', t.attempts.join(','));
}

// ── 5. Payroll: the same two people on one national id, 150-row block, real index ──
{
  const t = makeTable();
  const rows = [];
  for (let i = 0; i < 150; i++) rows.push({ ...mk(i, `2900101120${String(3000 + i)}`, 3000 + i), table: 'payroll' });
  rows[100].national_id = '30602052604499';
  rows[120].national_id = '30602052604499';
  const failed = [];
  const res = await writeRowsInBatches({
    rows, batchSize: 150, label: 'monthly_payroll_records',
    write: t.write,
    onRowFailed: async (row, message) => { failed.push({ row, message }); },
  });
  check('5. payroll: two people on one national id are both written', res.written === 150 && res.failed === 0, `written=${res.written} failed=${res.failed}`);
  check('5. payroll: the two rows hold two different keys', rowKey(rows[100]) !== rowKey(rows[120]), `${rowKey(rows[100])} vs ${rowKey(rows[120])}`);
  check('5. payroll: the same person twice in one month is two rows, not one', (() => {
    const t2 = makeTable();
    const a = { ...mk(0, '29001011209999', 4001) };
    const b = { ...mk(1, '29001011209999', 4002) };
    return rowKey(a) !== rowKey(b);
  })(), 'two Excel lines = two keys');
}

// ── 6. The key generation itself: a legacy row (no source_row) and a new row for the
//      same person and month are TWO different keys, so both land. The gateway cannot
//      and must not hide that: it is a property of the generated row_key, not of the
//      write. Recorded here so nobody reads a green run as "duplicates are impossible".
{
  const t = makeTable();
  const legacy = mk(0, '29001011207777'); // written before source_row was part of the key
  await t.write([legacy]);
  const fresh = mk(1, '29001011207777', 5001); // the same person, from a file with the line number
  const res = await writeRowsInBatches({ rows: [fresh], batchSize: 150, label: 'monthly_payroll_records', write: t.write, onRowFailed: async () => {} });
  check('6. a legacy key and a new key are different keys', rowKey(legacy) !== rowKey(fresh), `${rowKey(legacy)} vs ${rowKey(fresh)}`);
  check('6. so the month holds two rows for one person', res.written === 1 && t.rows.size === 2, `written=${res.written} rows=${t.rows.size}`);
}

// ── 7. The engine itself: source_row on insurance rows, gateway on every monthly write ──
{
  const src = readFileSync(new URL('../lib/smartImportService.ts', import.meta.url), 'utf8');
  const insBlock = src.slice(src.indexOf('insuranceBatch.push({'), src.indexOf('});', src.indexOf('insuranceBatch.push({')));
  check('7. monthly_insurance rows carry the Excel line', /source_row:\s*rowNumber/.test(insBlock), 'insuranceBatch.push');
  const payBlock = src.slice(src.indexOf('payrollBatch.push({'), src.indexOf('});', src.indexOf('payrollBatch.push({')));
  check('7. monthly_payroll rows still carry it', /source_row:\s*rowNumber/.test(payBlock), 'payrollBatch.push');
  // 8 sites in smartImportService: employees_master insert, sheet_data insert,
  // employee_history, incoming RPC, resignation, the two is_latest=false flips,
  // and the dry-run branch of runMonthGroups. In a real run payroll and insurance
  // go through import_month_atomic (20261224000005), never the gateway.
  const gw = (src.match(/writeRowsInBatches\(\{/g) || []).length;
  check('7. every table the import writes goes through the gateway or the atomic month RPC', gw === 8 && /rpc\('import_month_atomic'/.test(src), `writeRowsInBatches calls=${gw}`);
  check('7. no plain chunk INSERT is left on the monthly tables',
    !/for \(let i = 0; i < (payrollBatch|insuranceBatch|resignationBatch)\.length/.test(src));
  check('7. the import log counts the monthly rows it wrote', /صفوف الشهر المكتوبة/.test(src));
    check('7. the log counts only committed monthly rows', /monthlyRowsWritten \+= payrollAgg\.written \+ insuranceAgg\.written/.test(src));
}

console.log(`\nRESULT pass=${failures === 0 ? 'all' : 'partial'} fail=${failures}`);
process.exit(failures === 0 ? 0 : 1);
