// The identity engine: one reader for the national id, one for the name, one
// decision, one write gate — and a source check that a new write path cannot
// bypass the gate.
//   node --experimental-strip-types tests/identityEngine.check.mjs
//
// Fixtures are invented ids and names, never real employees.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const localTsc = join(process.cwd(), 'node_modules/.bin/tsc');
const tsc = existsSync(localTsc) ? localTsc : 'tsc';
const out = mkdtempSync(join(tmpdir(), 'identity-engine-'));
// tsc 7 refuses to load tsconfig.json when files are named (TS5112) and needs
// --ignoreConfig; tsc 5 rejects that flag. One of the two works in each install.
const tscArgs = ['--target', 'es2022', '--module', 'commonjs', '--skipLibCheck',
  '--esModuleInterop', '--outDir', out,
  'lib/identity/nidFormat.ts', 'lib/identity/name.ts', 'lib/identity/decision.ts',
  'lib/identity/writeGate.ts', 'lib/identity/lossyCells.ts', 'lib/personIdentity.ts', 'lib/identityMatching.ts'];
try {
  execFileSync(tsc, tscArgs, { stdio: 'pipe' });
} catch {
  execFileSync(tsc, ['--ignoreConfig', ...tscArgs], { stdio: 'inherit' });
}
const require = createRequire(import.meta.url);
const nid = require(join(out, 'identity/nidFormat.js'));
const names = require(join(out, 'identity/name.js'));
const engine = require(join(out, 'identity/decision.js'));
const gate = require(join(out, 'identity/writeGate.js'));
const person = require(join(out, 'personIdentity.js'));
const lossyCells = require(join(out, 'identity/lossyCells.js'));

let pass = 0;
let fail = 0;
const failures = [];
const check = (ok, label, detail = '') => {
  if (ok) pass++;
  else { fail++; failures.push(`${label}${detail ? ` — ${detail}` : ''}`); }
};

// ── 1. Reading a national id: every formatting case ─────────────────────────
const read = (v) => nid.readNationalId(v);
const FULL = '29001011234567';
const cases = [
  ['plain', FULL, FULL, null],
  ['Arabic-Indic digits', '٢٩٠٠١٠١١٢٣٤٥٦٧', FULL, null],
  ['Persian digits', '۲۹۰۰۱۰۱۱۲۳۴۵۶۷', FULL, null],
  ['spaces inside', '290 0101 1234567', FULL, null],
  ['hyphens inside', '290-0101-1234567', FULL, null],
  ['a dot inside', '290.0101.1234567', null, 'decimal_value'],
  ['a letter inside', '2900101123456A', null, 'not_digits'],
  ['a symbol inside', '2900101123456*', null, 'not_digits'],
  ['negative', '-' + FULL, null, 'negative'],
  ['empty', '', null, 'empty'],
  ['blank string', '   ', null, 'empty'],
  ['a number cell', 29001011234567, FULL, null],
  ['a number with .0', '29001011234567.0', FULL, null],
  ['13 digits', '2900101123456', null, 'too_short'],
  ['15 digits', '290010112345678', null, 'too_long'],
  ['full-precision scientific', '2.9012345678901E+13', '29012345678901', null],
  ['scientific with 6 significant digits', '2.91033E+13', null, 'scientific_precision_loss'],
  ['scientific with 2 significant digits', '2.9E+13', null, 'scientific_precision_loss'],
  ['scientific with a fraction', '2.90123456789015E+13', null, 'decimal_value'],
];
for (const [label, input, want, wantIssue] of cases) {
  const r = read(input);
  check(r.digits === want && r.issue === wantIssue, `nid: ${label}`, `digits=${r.digits} issue=${r.issue}`);
}
// The original is kept exactly as written, even when the value is refused.
const lossy = read('2.91033E+13');
check(lossy.raw === '2.91033E+13', 'nid: the refused value keeps its original text', lossy.raw);
check(/14/.test(lossy.reason) && /6/.test(lossy.reason), 'nid: the refusal names the digits that are missing', lossy.reason);
const unsafe = read(Number.MAX_SAFE_INTEGER + 10);
check(unsafe.digits === null && unsafe.issue === 'number_precision_loss', 'nid: an unsafe number is refused', JSON.stringify(unsafe));

// ── 2. Reading a name ───────────────────────────────────────────────────────
const same = (a, b) => names.compareNames(a, b);
check(names.normalizeName('أحمد  إبراهيم') === 'احمد ابراهيم', 'name: alef forms and spaces');
check(names.normalizeName('مصطفى') === 'مصطفي', 'name: alef maqsura');
check(names.normalizeName('فاطمة') === 'فاطمة', 'name: the ta marbuta is kept in layer 1');
check(names.normalizeNameTaMarbuta('فاطمة') === 'فاطمه', 'name: ta marbuta is the second, named layer');
check(names.normalizeName('مُحَمَّد') === 'محمد', 'name: tashkeel removed');
check(names.normalizeName('عبـــدالله') === 'عبدالله', 'name: tatweel removed');
check(names.normalizeName('محمد، أحمد.') === 'محمد احمد', 'name: punctuation and spacing unified');
check(same('محمد أحمد', 'محمد احمد').layer === 'exact', 'name: same after normalisation');
check(same('فاطمة علي', 'فاطمه علي').layer === 'ta_marbuta', 'name: the ta-marbuta layer is named');
check(same('محمد احمد', 'محمد احمد علي').layer === 'shorter_starts_longer', 'name: the shorter name starting the longer one');
check(!same('محمد احمد', 'احمد محمد').same, 'name: same words in another order are not the same name');
check(!same('محمد', '').same, 'name: an empty side never matches');

// ── 3. The decision ─────────────────────────────────────────────────────────
const EG = 1, MG = 2;
const master = [
  { id: 'eg-1', account_id: EG, national_id: FULL, employee_code: '50061', employee_name: 'موظف غاز' },
  { id: 'eg-2', account_id: EG, national_id: '28803031111111', employee_code: '70001', employee_name: 'موظف تاني' },
  { id: 'mg-1', account_id: MG, national_id: '29502027654321', employee_code: '50061', employee_name: 'موظف مودرن' },
];
const index = engine.buildIdentityIndex(master);
const decide = (req) => engine.decideIdentity(req, index);

const byNid = decide({ nationalId: FULL, accountId: MG });
check(byNid.kind === 'match' && byNid.person.id === 'eg-1' && byNid.basis === 'national_id', 'decision: a sound id decides in any account', JSON.stringify(byNid));
const unknown = decide({ nationalId: '29912311234567', accountId: EG });
check(unknown.kind === 'new', 'decision: a sound id nobody holds is a new person');
const otherCode = decide({ nationalId: '29912311234567', code: '50061', accountId: EG });
check(otherCode.kind === 'review' && otherCode.basis === 'code_belongs_to_another_national_id', 'decision: an unknown id with a code held in the account goes to review');

const unsound = decide({ nationalId: '2.91033E+13', code: '70001', name: 'موظف تاني', accountId: EG });
check(unsound.kind === 'match' && unsound.basis === 'code_and_name', 'decision: an invented id never decides; code + the same name does', JSON.stringify(unsound));
const unsoundNoName = decide({ nationalId: '2.91033E+13', code: '70001', name: 'اسم مختلف', accountId: EG });
check(unsoundNoName.kind === 'review', 'decision: an invented id with no agreeing name goes to review', JSON.stringify(unsoundNoName));

const byRepetition = decide({
  nationalId: '2.91033E+13', code: '70001', name: 'موظف تاني', accountId: EG,
  codeEvidence: [{ nationalId: '28803031111111', source: 'وارد التأمينات' }, { nationalId: '28803031111111', source: 'بيان المرتبات' }, { nationalId: '28803031111118', source: 'شيت' }],
});
check(byRepetition.kind === 'match' && byRepetition.basis === 'code_repetition' && byRepetition.person.id === 'eg-2', 'decision: the repeated id for the code wins', JSON.stringify(byRepetition));
check(byRepetition.evidence.conflicts.length === 1 && byRepetition.evidence.conflicts[0].nationalId === '28803031111118', 'decision: the losing id is kept as a conflict with its source');

const tie = decide({
  nationalId: null, code: '70001', accountId: EG,
  codeEvidence: [{ nationalId: '28803031111111', source: 'a' }, { nationalId: '28803031111118', source: 'b' }],
});
check(tie.kind === 'review' && tie.basis === 'code_nid_ambiguous', 'decision: a tie is not decided by repetition');

const codeAndName = decide({ nationalId: null, code: '70001', name: 'موظف تانى', accountId: EG });
check(codeAndName.kind === 'match' && codeAndName.basis === 'code_and_name', 'decision: a code with the same name inside the account matches', JSON.stringify(codeAndName));
const codeOtherName = decide({ nationalId: null, code: '70001', name: 'شخص مختلف', accountId: EG });
check(codeOtherName.kind === 'review' && codeOtherName.basis === 'code_and_name_mismatch', 'decision: a code with another name goes to review');
const codeAlone = decide({ nationalId: null, code: '70001', name: '', accountId: EG });
check(codeAlone.kind === 'review', 'decision: a code alone decides nothing');
const noAccount = decide({ nationalId: null, code: '50061', name: 'موظف غاز', accountId: null });
check(noAccount.kind === 'review', 'decision: a code without an account decides nothing');

// ── 4. matchMasterPerson: the code is not an identity ───────────────────────
const withName = person.matchMasterPerson(master, { accountId: EG, code: '70001', name: 'موظف تاني' });
check(withName.ok && withName.person.id === 'eg-2', 'master: code + same name matches inside the account');
const wrongName = person.matchMasterPerson(master, { accountId: EG, code: '70001', name: 'اسم تالت' });
check(!wrongName.ok && wrongName.reason === 'name_differs', 'master: code + another name is refused');
const nameOnly = person.matchMasterPerson(master, { accountId: EG, code: '70001' });
check(!nameOnly.ok && nameOnly.reason === 'name_required', 'master: a code without a name is refused');
const nidWins = person.matchMasterPerson(master, { accountId: MG, nationalId: FULL, code: '50061', name: 'أي اسم' });
check(nidWins.ok && nidWins.by === 'nid' && nidWins.person.id === 'eg-1', 'master: the national id decides even when the code belongs to another company');
const invented = person.matchMasterPerson(master, { accountId: EG, nationalId: '2.91033E+13', code: '70001', name: 'موظف تاني' });
check(invented.ok && invented.by === 'code', 'master: an invented id is never matched; code + the same name is', JSON.stringify(invented));
const inventedNoName = person.matchMasterPerson(master, { accountId: EG, nationalId: '2.91033E+13', code: '70001', name: 'اسم تالت' });
check(!inventedNoName.ok, 'master: an invented id with another name is refused');

// ── 4b. A number Excel only shows in scientific form ───────────────────────
const sheet = {
  A1: { t: 'n', v: 29103300000000, w: '2.91E+13' },
  A2: { t: 'n', v: 29001011234567, w: '29001011234567' },
  A3: { t: 's', v: '29001011234567' },
  A4: { t: 'n', v: 5000, w: '5,000' },
  '!ref': 'A1:A4',
};
const changed = lossyCells.exposeLossyNumbers(sheet);
check(changed === 1 && sheet.A1.v === '2.91E+13' && sheet.A1.t === 's', 'lossy: the cell Excel shows as 2.91E+13 reaches the reader as that text', JSON.stringify(sheet.A1));
check(sheet.A2.v === 29001011234567 && sheet.A4.v === 5000, 'lossy: a normal number and a money cell keep their values');
check(nid.readNationalId(sheet.A1.v).issue === 'scientific_precision_loss', 'lossy: and the reader refuses it instead of inventing digits');

// ── 5. The gate ─────────────────────────────────────────────────────────────
const ok = gate.approveIdentityWrite({ route: 'app/api/import/execute', nationalId: '290 0101 1234567', name: ' موظف ' });
check(ok.ok && ok.nationalId === FULL && ok.name === 'موظف', 'gate: a sound id and a name are approved', JSON.stringify(ok));
const refusedId = gate.approveIdentityWrite({ route: 'app/api/import/execute', nationalId: '2.91033E+13' });
check(!refusedId.ok && refusedId.code === 'NATIONAL_ID_UNSOUND', 'gate: an invented id is refused');
const failedCheck = gate.approveIdentityWrite({ route: 'app/api/import/execute', nationalId: '29099991234567' });
check(!failedCheck.ok && failedCheck.code === 'NATIONAL_ID_FAILS_CHECK', 'gate: an id that does not hold together is refused', JSON.stringify(failedCheck));
const emptyName = gate.approveIdentityWrite({ route: 'app/api/employee/[id]/master', nationalId: FULL, name: '  ' });
check(!emptyName.ok && emptyName.code === 'NAME_EMPTY', 'gate: an empty name is refused');
const unregistered = gate.approveIdentityWrite({ route: 'app/api/new-write-path', nationalId: FULL });
check(!unregistered.ok && unregistered.code === 'ROUTE_NOT_REGISTERED', 'gate: a path that is not registered cannot write an identity');
const missing = gate.approveIdentityWrite({ route: 'app/api/import/execute', nationalId: null, requireNationalId: true });
check(!missing.ok && missing.code === 'NATIONAL_ID_UNSOUND', 'gate: a master identity without an id is refused');
const emptyAllowed = gate.approveIdentityWrite({ route: 'app/api/import/execute', nationalId: '' });
check(emptyAllowed.ok && emptyAllowed.nationalId === null, 'gate: an empty id is not an error unless the write needs one');

// ── 6. The source check: a new write path cannot bypass the gate ────────────
const bypass = `
import { supabaseService } from '@/lib/supabaseServer';
export async function POST() {
  return supabaseService.from('employees_master').update({ national_id: '29001011234567', employee_name: 'x' }).eq('id', 'i');
}`;
const viaGate = `
import { approveIdentityWrite } from '@/lib/identity/writeGate';
export async function POST(req) {
  const w = approveIdentityWrite({ route: 'app/api/import/execute', nationalId: req.nationalId });
  return w;
}`;
const reader = `
import { supabaseService } from '@/lib/supabaseServer';
export async function GET() {
  return supabaseService.from('employees_master').select('id, national_id').eq('national_id', '29001011234567');
}`;
check(!gate.checkIdentityWriteSource('app/api/new-thing/route.ts', bypass).ok, 'source check: a new bypassing write path is caught');
check(gate.checkIdentityWriteSource('app/api/import/execute/route.ts', viaGate).ok, 'source check: a registered path that uses the gate passes');
check(gate.checkIdentityWriteSource('app/api/anything/route.ts', reader).ok, 'source check: a read is not a write');

// The real tree: every file under app/api and lib that writes an identity must
// be registered and must call the gate.
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.ts$/.test(name)) files.push(p);
  }
};
walk('app/api');
walk('lib');
const offenders = [];
for (const f of files) {
  const rel = f.replace(/\\/g, '/');
  const res = gate.checkIdentityWriteSource(rel, readFileSync(f, 'utf8'));
  if (!res.ok) offenders.push(res.reason);
}
check(offenders.length === 0, 'source check: no file in app/api or lib writes an identity outside the gate', offenders.join(' | '));

console.log(`identityEngine: ${pass} passed, ${fail} failed`);
if (failures.length) {
  for (const f of failures) console.log('  FAIL', f);
  process.exit(1);
}
