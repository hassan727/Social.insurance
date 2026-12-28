/**
 * The guards that live in TypeScript, tested without a database or a server.
 *
 *   node --experimental-strip-types tests/import-batch/unit-guards.mjs
 *
 * Covers the window ceiling (m2), the source-type rule (review item 4) and the
 * approval decision (m5) — the three fixes whose behaviour is decided before any SQL.
 */
import { resolveWindow, kindForSheet, destinationColumns, ImportSourceTypeError, IMPORT_BATCH_ROWS } from '../../lib/importBatch.ts';
import { COLUMN_WHITELIST } from '../../lib/importWritePlan.ts';

let pass = 0, fail = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  (' + x + ')' : ''}`); c ? pass++ : fail++; };

// --- m2: the server owns the ceiling ---------------------------------------
const w1 = resolveWindow(0, null, 4461);
check('m2: a request that names no end gets one batch', w1.end - w1.start === IMPORT_BATCH_ROWS, `${w1.start}..${w1.end}`);

const w2 = resolveWindow(0, 4461, 4461);
check('m2: asking for the whole sheet still gets one batch', w2.end - w2.start === IMPORT_BATCH_ROWS, `${w2.start}..${w2.end}`);

const w3 = resolveWindow(0, 999999, 4461);
check('m2: an absurd end is clamped to the ceiling', w3.end === IMPORT_BATCH_ROWS, `end=${w3.end}`);

const w4 = resolveWindow(4000, 4461, 4461);
check('m2: the window never exceeds the ceiling, even near the end', w4.end === 4400 && w4.end - w4.start === 400, `${w4.start}..${w4.end}`);
const w4b = resolveWindow(4400, 4461, 4461);
check('m2: the final short window stops at the sheet end', w4b.end === 4461 && w4b.end - w4b.start === 61, `${w4b.start}..${w4b.end}`);

const w5 = resolveWindow(800, 1000, 4461);
check('m2: a smaller end inside the ceiling is honoured', w5.end === 1000, `${w5.start}..${w5.end}`);

const w6 = resolveWindow(0, 400, 0);
check('m2: a sheet with no total still gets a bounded window', w6.end === 400, `${w6.start}..${w6.end}`);

// --- item 4: the source type decides, the name never does ------------------
const throws = (fn) => { try { fn(); return ''; } catch (e) { return e instanceof ImportSourceTypeError ? e.message : 'WRONG-ERROR:' + e.message; } };

check('type: the sheet type decides', kindForSheet('monthly_insurance', null, 'Social.insurance') === 'insurance');
check('type: the job type is the fallback for a sheet without one', kindForSheet(null, 'monthly_payroll', 'Bank ACC.') === 'payroll');
check('type: a name that looks like insurance does not make it insurance', kindForSheet('monthly_payroll', null, 'Social.insurance') === 'payroll');
check('type: an Arabic name that looks like insurance does not decide', kindForSheet('monthly_payroll', null, 'شغل تامينات') === 'payroll');
check('type: the incoming type is preserved', kindForSheet('incoming_insurance', null, 'ارقام وارد التامين') === 'incoming');
check('type: the resignation type is preserved', kindForSheet('resignation', null, 'RES.') === 'resignation');

const m1 = throws(() => kindForSheet(null, null, 'Social.insurance'));
check('type: no type at all is refused', /غير محدد/.test(m1), m1.slice(0, 60));

const m2 = throws(() => kindForSheet('weird_type', null, 'Database'));
check('type: an unknown type is refused, not defaulted to payroll', /غير معروف/.test(m2) && /weird_type/.test(m2), m2.slice(0, 60));

const m3 = throws(() => kindForSheet('monthly_payroll', 'monthly_insurance', 'Database'));
check('type: a sheet type that disagrees with the job type is refused', /يغذّي/.test(m3), m3.slice(0, 70));
check('type: two spellings of the same destination are not a conflict', kindForSheet('monthly_payroll', 'payroll', 'X') === 'payroll');

check('type: the same type on sheet and job is not a conflict', kindForSheet('monthly_insurance', 'monthly_insurance', 'X') === 'insurance');
check('type: a tab rename changes nothing', kindForSheet('monthly_insurance', null, 'Renamed tab') === kindForSheet('monthly_insurance', null, 'Social.insurance'));

// --- m4 edge cases the review named ---------------------------------------
const e1 = resolveWindow(5000, 6000, 4461);
check('m2: a start past the end is finished, not a backwards window', e1.done === true && e1.end === e1.start, `${e1.start}..${e1.end} done=${e1.done}`);
const e2 = resolveWindow(0, null, 1000, 0);
check('m2: a batch size of zero falls back to the configured size', e2.end === IMPORT_BATCH_ROWS, `end=${e2.end}`);
const e3 = resolveWindow(0, null, 1000, -5);
check('m2: a negative batch size falls back too', e3.end === IMPORT_BATCH_ROWS, `end=${e3.end}`);
const e4 = resolveWindow(0, null, 1000, Number.NaN);
check('m2: a NaN batch size falls back too', e4.end === IMPORT_BATCH_ROWS, `end=${e4.end}`);

// --- destination columns: incoming and resignation are runnable ------------
const row = {
  import_id: 'x', account_id: 1, employee_account_id: null, source_type: 'monthly_insurance',
  source_row: 2, person_id: 'p', national_id: '29001011234567', employee_name: 'n',
  source_row_ref: 's1', employee_account_ref: 'a1', period_year: 2026, period_month: 1,
};
const incoming = destinationColumns(COLUMN_WHITELIST['incoming.upsert'], row);
check('dest: an incoming row keeps no account_id', !('account_id' in incoming), Object.keys(incoming).join(','));
check('dest: an incoming row keeps no source_type or source_row', !('source_type' in incoming) && !('source_row' in incoming));
check('dest: an incoming row keeps its refs', incoming.source_row_ref === 's1' && incoming.employee_account_ref === 'a1');
const resignation = destinationColumns(COLUMN_WHITELIST['resignation.upsert'], row);
check('dest: a resignation row keeps account_id but drops employee_account_id', 'account_id' in resignation && !('employee_account_id' in resignation));
const payroll = destinationColumns(COLUMN_WHITELIST['payroll.upsert'], row);
check('dest: a payroll row keeps account_id, employee_account_id and source_type',
  'account_id' in payroll && 'employee_account_id' in payroll && 'source_type' in payroll);

console.log(`\nRESULT pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
