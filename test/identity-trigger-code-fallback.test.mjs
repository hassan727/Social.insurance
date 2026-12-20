// The identity trigger, against REAL PostgreSQL (embedded-postgres, synthetic fixtures).
//
// The rule (Hassan, 2026-12-20): inside the account the operator chose, the performance
// code and the name identify the employee when the row carries no usable national ID. A
// payroll file may have no national-ID column at all (May 2026), and its rows are still the
// same people — not a second record of every one of them.
//
// Every migration is applied in order, so this exercises the trigger exactly as it ships.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, readdirSync, rmSync } from 'fs';

const MIG_DIR = new URL('../supabase/migrations/', import.meta.url).pathname;
let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

rmSync('/tmp/pg-identity-trigger', { recursive: true, force: true });
const ep = new EmbeddedPostgres({
  databaseDir: '/tmp/pg-identity-trigger',
  user: 'postgres',
  password: 'postgres',
  port: 5588,
  persistent: false,
});
await ep.initialise();
await ep.start();
await ep.createDatabase('testdb');
const db = new pg.Client({ host: '127.0.0.1', port: 5588, user: 'postgres', password: 'postgres', database: 'testdb' });
await db.connect();
await db.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;`);

const allUp = readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql')).sort();
for (const f of allUp) {
  // A data fill that needs the owner's own import rows; it changes no schema (the same
  // skip scripts/verify-migrations.mjs makes).
  if (f.startsWith('20261128000005')) continue;
  try {
    await db.query(readFileSync(MIG_DIR + f, 'utf8'));
  } catch (e) {
    console.log('FAIL  migration', f, '—', String(e.message).split('\n')[0]);
    failures++;
    throw new Error(`migration ${f} failed`);
  }
}
console.log('all migrations applied:', allUp.length);

// The accounts the migrations seed, by code.
const acc = async (code) => Number((await db.query('select id from public.company_accounts where account_code = $1', [code])).rows[0].id);
const EG = await acc('EG');
const MG = await acc('MG');

process.on('exit', () => { try { ep.stop(); } catch { /* already down */ } });

const insert = async (row) => {
  // company_account is the legacy display label the column still requires.
  if (!('company_account' in row)) row.company_account = row.account_id === MG ? 'MG' : 'EG';
  const cols = Object.keys(row);
  const vals = cols.map((_, i) => `$${i + 1}`);
  const { rows } = await db.query(
    `insert into public.employees_master (${cols.join(',')}) values (${vals.join(',')}) returning id, person_id, operating_no, employee_code`,
    cols.map((c) => row[c])
  );
  return rows[0];
};

// 1. A person who exists with a code and no national ID.
const first = await insert({ account_id: MG, employee_code: '50003', employee_name: 'رنا كمال الدين محمد شاكر' });
check('the first row creates a person', !!first.person_id, first.person_id);

// One person has one employee row per account (the master's own unique indexes), so every
// case below clears the rows first and keeps the persons: that is exactly the state a
// payroll file meets — the person is known, his row for this account is not there.
const clearRows = () => db.query('delete from public.employees_master');

// 2. The same code and the same name, no national ID: the SAME person.
await clearRows();
const second = await insert({ account_id: MG, employee_code: '50003', employee_name: 'رنا كمال الدين محمد شاكر' });
check('the same code and name is the same person, not a second one', second.person_id === first.person_id,
  `${first.person_id} vs ${second.person_id}`);

// 3. The same code with a differently written name: still that person — the name warns,
//    the code inside the account decides (the same rule the import applies).
await clearRows();
const third = await insert({ account_id: MG, employee_code: '50003', employee_name: 'شخص آخر تمامًا' });
check('the code inside the account decides, the name only warns', third.person_id === first.person_id);

// 4. The same code in the other account: a different person (codes repeat between accounts).
await clearRows();
const otherAccount = await insert({ account_id: EG, employee_code: '50003', employee_name: 'رنا كمال الدين محمد شاكر' });
check('the same code in the other account is another person', otherAccount.person_id !== first.person_id);

// 5. A national ID still decides first, even when the code points elsewhere.
await clearRows();
const withNid = await insert({ account_id: MG, national_id: '29511190101294', employee_code: '50003', employee_name: 'رنا كمال الدين محمد شاكر' });
check('a national ID still decides on its own', withNid.person_id !== first.person_id);
await clearRows();
const sameNid = await insert({ account_id: MG, national_id: '29511190101294', employee_code: '99999', employee_name: 'اسم مختلف' });
check('the same national ID is always the same person', sameNid.person_id === withNid.person_id);

// 6. Nothing to identify with: a new person (the import decides whether such a row is a
//    person at all; the trigger never guesses one from another).
await clearRows();
const bare = await insert({ account_id: MG, employee_name: 'بلا كود وبلا رقم' });
check('a row with no code and no national ID gets its own person', !!bare.person_id && bare.person_id !== first.person_id);

await db.end();
await ep.stop();
console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
