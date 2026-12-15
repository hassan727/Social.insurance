// Source guards for the rule "a functional code is a value, not an identifier".
//   node tests/code-not-an-id.check.mjs
//
// The decision itself is checked in tests/personIdentity.check.mjs and
// tests/insuranceSource.check.mjs. This file checks the five paths that used to
// match on a code alone, so a later edit cannot quietly bring one of them back.
import { readFileSync } from 'node:fs';

let pass = 0;
let fail = 0;
const failures = [];
const check = (ok, label, detail = '') => {
  if (ok) pass++;
  else {
    fail++;
    failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  }
};

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const count = (src, needle) => src.split(needle).length - 1;

// ── 1. app/api/database-control/route.ts — the two sync actions ──────────────
const dbControl = read('app/api/database-control/route.ts');
check(dbControl.includes('matchMasterPerson('), 'database-control decides through matchMasterPerson');
check(count(dbControl, '.eq(\'id\', match.person.id)') === 2, 'both sync actions write to the person row id', `found ${count(dbControl, ".eq('id', match.person.id)")}`);
check(!dbControl.includes(".eq('employee_code', code)"), 'no update is filtered by a code');
check(!dbControl.includes(".eq('company_account', r.company_account)"), 'no update is filtered by the company text');
check(dbControl.includes('accountOfImports('), 'a source row takes the account of its import batch');
check(dbControl.includes('review.push('), 'a row that cannot be matched is reported for review');

// ── 2. app/api/insurance/generate/route.ts ──────────────────────────────────
const gen = read('app/api/insurance/generate/route.ts');
check(gen.includes('resolveInsuranceSource('), 'generation resolves the source through the account-scoped rule');
check(!gen.includes('historyWageMap'), 'the global code/wage map is gone');
check(!gen.includes('incomingMap'), 'the global incoming map is gone');
check(gen.includes(".eq('account_id', aid)"), 'the month is cleared per account');
check(count(gen, 'account_id: aid,') >= 1, 'generated rows carry their account');
check(gen.includes("account_id: aid,\n          period_year"), 'the generated import log carries the account too');
check(gen.includes('review.push('), 'a payroll row with no account is listed instead of written');

// ── 3. app/api/lookup/search-history/route.ts — the master sync ─────────────
const search = read('app/api/lookup/search-history/route.ts');
check(search.includes('matchMasterPerson('), 'the master sync decides through matchMasterPerson');
check(!search.includes('masterConds'), 'the OR-by-code master lookup is gone');
check(search.includes('company_account: accountLabel || String(accountId)'), 'a new master row takes the resolved account label, never a default');
check(count(search, "company_account: company_account || 'EGYPT GAS'") === 1, 'the only Egypt Gas default left is the search-log row, not the master', `found ${count(search, "company_account: company_account || 'EGYPT GAS'")}`);
check(search.includes('resolveAccountIdFromLabel('), 'the company label is resolved to a real account id');
check(search.includes('account_id: accountId,'), 'a new master row carries the resolved account');
check(search.includes('.eq(\'account_id\', accountId).in(\'employee_code\', codes)'), 'a code is only looked up inside the account');
check(search.includes('master_review'), 'the screen is told which rows went to review');

// ── 4. lib/reportsEngine.ts ────────────────────────────────────────────────
const engine = read('lib/reportsEngine.ts');
check(!engine.includes('globalByCode.set(code'), 'the report no longer stores a person under a bare code');
check(engine.includes('codeKey(accountOfRow('), 'the report keys a code by its account');
check(!engine.includes('const key = nid || code || name;'), 'the report no longer merges people on a bare code');
check(engine.includes('personKeyOf('), 'the report keys a person by id, then by account+code');
check(count(engine, 'getGlobal(emp.nid, emp.code, emp.accountId)') === 6, 'every report lookup passes the person\'s account');
check(count(engine, 'getInsWages(emp.nid, emp.code, emp.accountId)') === 5, 'every insurance-wage lookup passes the account');

// ── 5. lib/lookupService.ts — the read path ────────────────────────────────
const lookup = read('lib/lookupService.ts');
check(lookup.includes('codeOnlyWithoutAccount'), 'a code-only search without an account is recognised');
check(/const probeWanted = hasValidNid \|\| \(Boolean\(employee_code\) && requestedAccountId !== null\)/.test(lookup), 'the month probe needs a national id or an account');
check(/const monthlyWanted = \(hasValidNid \|\| \(Boolean\(employee_code\) && requestedAccountId !== null\)\)/.test(lookup), 'the monthly read needs a national id or an account');
check(!lookup.includes('ors.push(`employee_code.eq.${employee_code}`);\n        }'), 'the warad/resignation queries no longer fall back to a bare code');

console.log(`code-not-an-id: ${pass} passed, ${fail} failed`);
if (failures.length) {
  for (const f of failures) console.log('  FAIL', f);
  process.exit(1);
}
