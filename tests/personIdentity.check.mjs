// Plain node check for lib/personIdentity.ts — the rule that a functional code is
// a value, not an identifier.
//   node tests/personIdentity.check.mjs
//
// The module reads its normalizers from lib/identityMatching.ts (one implementation of
// "what a national ID / a code is"), so the two files are compiled together and loaded
// as CommonJS — the same pattern tests/identity-keys.check.mjs uses.
// Fixtures are synthetic (invented ids and names), never real employees.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'person-identity-'));
execFileSync(join(process.cwd(), 'node_modules/.bin/tsc'), [
  '--target', 'es2022', '--module', 'commonjs', '--outDir', out,
  'lib/personIdentity.ts', 'lib/identityMatching.ts',
], { stdio: 'inherit' });
const require = createRequire(import.meta.url);
const {
  asAccountId,
  codeKey,
  isValidNid,
  matchMasterPerson,
  needsReview,
  normCode,
  normNid,
} = require(join(out, 'personIdentity.js'));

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

// ── Fixture: the same code on two different people, one in each company ──────
const EG = 1;
const MG = 2;
const master = [
  { id: 'm-eg-50061', account_id: EG, national_id: '29001011234567', employee_code: '50061', employee_name: 'موظف غاز' },
  { id: 'm-mg-50061', account_id: MG, national_id: '29502027654321', employee_code: '50061', employee_name: 'موظف مودرن' },
  { id: 'm-eg-70001', account_id: EG, national_id: '28803031111111', employee_code: '70001', employee_name: 'موظف بلا كود مكرر' },
];

// 1. The same code in the two companies never crosses.
const egHit = matchMasterPerson(master, { accountId: EG, code: '50061', name: 'موظف غاز' });
check(egHit.ok && egHit.person.id === 'm-eg-50061', 'code 50061 in EG picks the EG person', JSON.stringify(egHit));
const mgHit = matchMasterPerson(master, { accountId: MG, code: '50061', name: 'موظف مودرن' });
check(mgHit.ok && mgHit.person.id === 'm-mg-50061', 'code 50061 in MG picks the MG person', JSON.stringify(mgHit));
const mgAsText = matchMasterPerson(master, { accountId: '2', code: ' 50061 ', name: 'موظف مودرن' });
check(mgAsText.ok && mgAsText.person.id === 'm-mg-50061', 'a text account id and a padded code still scope to MG');

// 2. No account: a code decides nothing, and the row is marked for review.
const noAccount = matchMasterPerson(master, { code: '50061' });
check(!noAccount.ok && noAccount.reason === 'no_account', 'a code without an account is refused', JSON.stringify(noAccount));
check(needsReview('no_account') === true, 'no_account needs a human');

// 3. The national id decides on its own, in every account.
const byNid = matchMasterPerson(master, { accountId: MG, nationalId: '29001011234567' });
check(byNid.ok && byNid.by === 'nid' && byNid.person.id === 'm-eg-50061', 'the national id finds the person even when the account differs');
const byNidSpaced = matchMasterPerson(master, { nationalId: '290 0101 1234567' });
check(byNidSpaced.ok && byNidSpaced.person.id === 'm-eg-50061', 'spaces inside the national id do not break the match');

// 4. A national id that is not in the master never falls back to a code.
const unknownNid = matchMasterPerson(master, { accountId: EG, nationalId: '29912311234567', code: '50061' });
check(!unknownNid.ok && unknownNid.reason === 'not_found', 'an unknown national id does not fall back to the code', JSON.stringify(unknownNid));

// 5. One national id on two master rows: the program refuses to choose.
const dupNid = [
  ...master,
  { id: 'm-eg-dup', account_id: EG, national_id: '29001011234567', employee_code: '99999', employee_name: 'صف مكرر' },
];
const ambiguous = matchMasterPerson(dupNid, { nationalId: '29001011234567' });
check(!ambiguous.ok && ambiguous.reason === 'ambiguous' && ambiguous.candidates.length === 2, 'two rows with one national id go to review');

// 6. One code twice inside the same account: review, never a coin toss.
const dupCode = [...master, { id: 'm-eg-50061-b', account_id: EG, national_id: '29001019999999', employee_code: '50061', employee_name: 'نفس الكود في نفس الحساب' }];
const dupCodeHit = matchMasterPerson(dupCode, { accountId: EG, code: '50061' });
check(!dupCodeHit.ok && dupCodeHit.reason === 'ambiguous', 'a code repeated inside one account goes to review');

// 7. Placeholders are not codes, and nothing is identified by nothing.
const placeholder = matchMasterPerson(master, { accountId: EG, code: '0' });
check(!placeholder.ok && placeholder.reason === 'no_identity', "a '0' cell is not a code");
check(normCode('—') === '' && normCode(' 00123 ') === '00123', 'placeholders empty out, real codes keep their zeros');
check(matchMasterPerson(master, {}).reason === 'no_identity', 'no id and no code identifies nobody');

// 7b. No usable national id: the code and the name inside the account decide
// (Hassan, 2026-12-20). A payroll file may carry no national-ID column at all.
const noNid = matchMasterPerson(master, { accountId: MG, code: '50061', name: 'موظف مودرن' });
check(noNid.ok && noNid.by === 'code' && noNid.person.id === 'm-mg-50061', 'no national id: the code inside the account is the person');
const badNid = matchMasterPerson(master, { accountId: MG, nationalId: '2.95020E+13', code: '50061', name: 'موظف مودرن' });
check(badNid.ok && badNid.person.id === 'm-mg-50061', 'a national id that is not 14 digits does not block the code');
const byNameOnly = matchMasterPerson(master, { accountId: MG, name: 'موظف مودرن' });
check(byNameOnly.ok && byNameOnly.by === 'name' && byNameOnly.person.id === 'm-mg-50061', 'no code at all: the name inside the account finds him');
const spacedName = matchMasterPerson(master, { accountId: EG, name: 'موظف  غاز' });
check(spacedName.ok && spacedName.person.id === 'm-eg-50061', 'spaces inside a name do not make a second person');
const sharedCodeNamed = matchMasterPerson([...master, { id: 'm-eg-50061-c', account_id: EG, national_id: '29001019999998', employee_code: '50061', employee_name: 'شخص آخر' }], { accountId: EG, code: '50061', name: 'شخص آخر' });
check(sharedCodeNamed.ok && sharedCodeNamed.by === 'code+name' && sharedCodeNamed.person.id === 'm-eg-50061-c', 'a shared code is broken by the name');
const wrongName = matchMasterPerson(master, { accountId: MG, code: '50061', name: 'اسم مختلف' });
check(!wrongName.ok && wrongName.reason === 'ambiguous', 'a code whose holder has another name is not a link');
const unknownCodeKnownName = matchMasterPerson(master, { accountId: MG, code: '99999', name: 'موظف مودرن' });
check(!unknownCodeKnownName.ok && unknownCodeKnownName.reason === 'ambiguous', 'an unknown code is not filled in by a known name');
const nobody = matchMasterPerson(master, { accountId: EG, code: '12345', name: 'غير موجود' });
check(!nobody.ok && nobody.reason === 'not_found', 'an unknown code and an unknown name find nobody');

// 8. Key builders refuse to build a global code key.
check(codeKey(EG, '50061') === '1:50061' && codeKey(MG, '50061') === '2:50061', 'a code key always carries its account');
check(codeKey(null, '50061') === null && codeKey(EG, '') === null, 'no account or no code means no key at all');
check(normNid('2900101-1234567') === '29001011234567', 'a national id is read as digits');
check(isValidNid('29001011234567') && !isValidNid('2900101123'), '14 digits is a full national id');
check(asAccountId(0) === null && asAccountId('EG') === null && asAccountId(2) === 2, 'only a real account id is an account');

console.log(`personIdentity: ${pass} passed, ${fail} failed`);
if (failures.length) {
  for (const f of failures) console.log('  FAIL', f);
  process.exit(1);
}
