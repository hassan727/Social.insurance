// Checks for the four paths that still grouped or matched people on a code or a
// name: lib/duplicatePeople.ts, lib/lookupService.ts (getPersonKey),
// lib/matchingEngine.ts and lib/officialPrintMatchingService.ts.
//   node --experimental-strip-types tests/identity-keys.check.mjs
//
// duplicatePeople is pure, so it is exercised directly. The other three need the
// database, so their rule is checked in the source: the account is used as an id,
// and a name never joins a row to a person.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'identity-keys-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out,
  'lib/duplicatePeople.ts', 'lib/visibleAccounts.ts', 'lib/arabicText.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { classifySamePerson, accountIdentityOf } = require(join(out, 'duplicatePeople.js'));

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

// ── duplicatePeople: the account decides, and the code only refuses ─────────
const eg = (over = {}) => ({ national_id: '29001011234567', employee_name: 'محمد احمد علي', company_account: 'E.G', employee_code: '50061', has_data: true, ...over });
const other = (over = {}) => ({ national_id: '29001011234568', employee_name: 'محمد احمد علي', company_account: 'E.G', employee_code: '50061', has_data: false, ...over });

check(accountIdentityOf('E.G') === 'EG' && accountIdentityOf('EGYPT GAS') === 'EG', 'one company, one identity whatever the spelling');
check(accountIdentityOf('m.g') === 'MG' && accountIdentityOf('MODERN GAS') === 'MG', 'the second company too');

const sameAccount = classifySamePerson(eg(), other());
check(sameAccount && sameAccount.relation === 'variant', 'same company, one digit apart, one side has data: a variant', JSON.stringify(sameAccount));

const spelledDifferently = classifySamePerson(eg({ company_account: 'E.G' }), other({ company_account: 'EGYPT GAS' }));
check(spelledDifferently && spelledDifferently.relation === 'variant', 'two spellings of one company still compare as one company', JSON.stringify(spelledDifferently));

const twoCompanies = classifySamePerson(eg({ company_account: 'E.G' }), other({ company_account: 'M.G' }));
check(twoCompanies === null, 'the same name and code in the other company is a different man');

const twoCodes = classifySamePerson(eg(), other({ employee_code: '70001' }));
check(twoCodes === null, 'two codes in one company are two men');

const bothCarry = classifySamePerson(eg(), other({ has_data: true }));
check(bothCarry === null, 'both carrying data is never a duplicate');

// ── matchingEngine: the account is an id, not a company label ──────────────
const engine = readFileSync(new URL('../lib/matchingEngine.ts', import.meta.url), 'utf8');
check(engine.includes('accountIdOfText('), 'matchingEngine resolves the company label to an account');
check(engine.includes(".eq('account_id', accountId)"), 'and filters the code hint by that account id');
check(!engine.includes(".ilike('company_account', accountText)"), 'the company-text filter is gone');

// ── lookupService: getPersonKey carries the account for a code and a name ──
const lookup = readFileSync(new URL('../lib/lookupService.ts', import.meta.url), 'utf8');
check(/code_\$\{account\}:\$\{r\.employee_code\.trim\(\)\}/.test(lookup), 'a code key carries its account');
check(/name_\$\{account\}:\$\{r\.employee_name\.trim\(\)\}/.test(lookup), 'a name key carries its account');
check(!/return `code_\$\{r\.employee_code\.trim\(\)\}`;\n  if \(r\.employee_name/.test(lookup), 'no bare code key is left in front of the name key');

// ── officialPrintMatchingService: a name never attaches a row to a person ──
const print = readFileSync(new URL('../lib/officialPrintMatchingService.ts', import.meta.url), 'utf8');
check(!print.includes('newByName.get('), 'the audit no longer joins a New row to a person by name');
check(print.includes('const key = nid;'), 'payroll is still indexed on the national id only');

// ── The rest of the same rule, checked in the source ──────────────────────
const read2 = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const smart = read2('lib/smartImportService.ts');
check(smart.includes(".eq('account_id', accountId)"), 'smart import matches a code hint by account id');
check(!smart.includes(".ilike('company_account', accountText)"), 'smart import no longer compares company text');

const dq = read2('lib/dataQualityEngine.ts');
check(dq.includes(".eq('account_id', accountId)"), 'the data-quality check matches a code by account id');
check(!dq.includes(".ilike('company_account', accountText)"), 'the data-quality check no longer compares company text');

const cl = read2('app/api/checklist/route.ts');
check(cl.includes('accountIdOfText('), 'the checklist resolves the account by identity');
check(cl.includes('needs_account'), 'a code-only checklist request without an account is refused');
check(!cl.includes('orConds.join'), 'the OR-by-code master read is gone from the checklist');

const sh = read2('app/api/lookup/search-history/route.ts');
check(sh.includes(".eq('company_account', company_account)"), 'the search log is scoped to its account for a code');
check(!/\.delete\(\)\.eq\('employee_code', singleRec\.employee_code\)/.test(sh), 'a code alone no longer deletes search-log rows');
check(!sh.includes("delete().eq('employee_name', singleRec.employee_name)"), 'a name never deletes search-log rows');

// ── Block deletes: no login, but never by accident ─────────────────────────
const fix2 = read2('app/api/emergency-fix/route.ts');
check(!fix2.includes('.delete()'), 'emergency-fix never deletes a row — preview only');
check(fix2.includes('PREVIEW_ONLY'), 'and it says so when asked to delete');

const hist2 = read2('app/api/import/history/route.ts');
check(hist2.includes("confirm !== 'DELETE-IMPORT'"), 'deleting an import batch needs the explicit phrase');
const del2 = read2('app/api/import/delete/route.ts');
check(del2.includes("confirm !== 'DELETE-MONTH'"), 'wiping a month needs the explicit phrase');
check(del2.includes(".eq('account_id', accountId)"), 'and a month is wiped inside one account only');
const dbc2 = read2('app/api/database-control/route.ts');
check(dbc2.includes('CLEAR_TABLE_DISABLED'), 'clearing a whole table is closed');
check(dbc2.includes("confirm !== 'DELETE-IMPORT'") || dbc2.includes("!== 'DELETE-IMPORT'"), 'deleting a batch from database-control needs the phrase');
const sh3 = read2('app/api/lookup/search-history/route.ts');
check(sh3.includes("CLEAR-SEARCH-LOG"), 'wiping the search log needs the explicit phrase');

// ── The screens send the confirmation the routes now require ───────────────
const reportsPage = read2('app/reports/page.tsx');
check(reportsPage.includes("confirm: 'DELETE-MONTH'"), 'the reports screen confirms a month wipe');
check(reportsPage.includes('company_account: account'), 'and names the company it is wiping');
check(reportsPage.includes("account === 'ALL'"), 'and refuses to wipe with «all accounts» selected');
const del3 = read2('app/api/import/delete/route.ts');
check(del3.includes('accountIdOfText(company_account)'), 'the route accepts the company label and resolves it, so the screen needs no numeric id');

// ── No login page: writes stay open, reads too ─────────────────────────────
const mw = read2('middleware.ts');
check(!mw.includes('requiresAdminSession'), 'the middleware no longer demands a session for writes');
check(mw.includes('PREVIEW_READ_ONLY'), 'the preview read-only protection is still in place');

console.log(`identity-keys: ${pass} passed, ${fail} failed`);
if (failures.length) {
  for (const f of failures) console.log('  FAIL', f);
  process.exit(1);
}
