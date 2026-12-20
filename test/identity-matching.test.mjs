// Identity decisions: the national ID first, then the code and the name inside the account.
// Pure functions — no database, no network.
import { decideIdentity, buildIdentityIndexes, nidKey, codeKey, nameKey } from '../lib/identityMatching.ts';

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
  if (!cond) failures++;
};

const EG = 1;
const MG = 2;

const people = [
  { id: 'a', person_uid: 'P-0000001', operating_no: 'EG-000001', national_id: '29001011234567', employee_code: '1001', employee_name: 'أحمد محمد علي', account_id: EG },
  { id: 'b', person_uid: 'P-0000002', operating_no: 'EG-000002', national_id: '29102022345678', employee_code: '2002', employee_name: 'محمد حسن سيد', account_id: EG },
  { id: 'c', person_uid: 'P-0000003', operating_no: 'EG-000003', national_id: '29304044567890', employee_code: '1001', employee_name: 'كريم عادل منصور', account_id: EG },
  { id: 'd', person_uid: 'P-0000004', operating_no: 'MG-000001', national_id: '29203033456789', employee_code: '3003', employee_name: 'سيد إبراهيم فؤاد', account_id: MG },
  { id: 'e', person_uid: 'P-0000005', operating_no: 'EG-000004', national_id: '29405055678901', employee_code: null, employee_name: 'موظف نيو بدون كود', account_id: EG },
  // a Modern employee the payroll files created without a code (the real state on 2026-12-20)
  { id: 'f', person_uid: 'P-0000006', operating_no: 'MG-000002', national_id: '29511190101294', employee_code: null, employee_name: 'باسم احمد مصطفى احمد', account_id: MG },
  // two people with one name in one account
  { id: 'g', person_uid: 'P-0000007', operating_no: 'MG-000003', national_id: '29601011234561', employee_code: '7001', employee_name: 'محمد احمد ابراهيم', account_id: MG },
  { id: 'h', person_uid: 'P-0000008', operating_no: 'MG-000004', national_id: '29601011234562', employee_code: '7001', employee_name: 'محمد احمد ابراهيم', account_id: MG },
  // one code, two different people: the name breaks the tie
  { id: 'j', person_uid: 'P-0000010', operating_no: 'MG-000006', national_id: '29701011234564', employee_code: '7101', employee_name: 'سامي فؤاد محمود', account_id: MG },
  { id: 'k', person_uid: 'P-0000011', operating_no: 'MG-000007', national_id: '29701011234565', employee_code: '7101', employee_name: 'سامر فؤاد محمود', account_id: MG },
  // a four-part name whose three-part start is used on the payroll file
  { id: 'i', person_uid: 'P-0000009', operating_no: 'MG-000005', national_id: '29701011234563', employee_code: null, employee_name: 'محمود حميده الصافي حميده', account_id: MG },
];
const idx = buildIdentityIndexes(people);

// ── 1. Same national ID and same code: the person, no promotion ─────────────
let d = decideIdentity({ national_id: '29001011234567', employee_code: '1001', employee_name: 'أحمد محمد علي' }, EG, idx);
check('same NID + same code matches', d.kind === 'match' && d.employee.id === 'a' && d.basis === 'national_id+code');
check('no promotion when the code already exists', d.kind === 'match' && d.promotion === false && d.codeDiffers === false);

// ── 2. The New employee gets his code: promotion on the same record ─────────
d = decideIdentity({ national_id: '29405055678901', employee_code: '5150', employee_name: 'موظف نيو بدون كود' }, EG, idx);
check('a code for a person without one is a promotion', d.kind === 'match' && d.employee.id === 'e' && d.promotion === true);

// ── 3. The code is a value: a changed code does not stop the match ──────────
d = decideIdentity({ national_id: '29102022345678', employee_code: '2003', employee_name: 'محمد حسن سيد' }, EG, idx);
check('a new code for the same person still matches', d.kind === 'match' && d.employee.id === 'b' && d.codeDiffers === true);

// ── 4. The name is a warning, never a condition ────────────────────────────
d = decideIdentity({ national_id: '29102022345678', employee_code: '2002', employee_name: 'محمد حسن سيد أحمد' }, EG, idx);
check('a name difference does not block the match', d.kind === 'match' && d.nameDiffers === true);

// ── 5. A different national ID with a matching code goes to review ──────────
d = decideIdentity({ national_id: '29506066789012', employee_code: '1001', employee_name: 'حد جديد' }, EG, idx);
check('code held by another national ID goes to review', d.kind === 'review' && d.basis === 'code_belongs_to_another_national_id');
check('review names every holder of that code', d.kind === 'review' && d.holders.length === 2,
  d.kind === 'review' ? d.holders.map((h) => h.operating_no).join(',') : '');

// ── 6. A code from another account proves nothing ──────────────────────────
d = decideIdentity({ national_id: '29607077890123', employee_code: '3003', employee_name: 'حد جديد' }, EG, idx);
check('a code that lives in another account is a new person', d.kind === 'new' && d.basis === 'unknown_national_id');

// ── 7. NO national ID: the code AND the name, inside the chosen account ─────
// (the May 2026 payroll file: code + name, no national-ID column at all)
d = decideIdentity({ national_id: '', employee_code: '2002', employee_name: 'محمد حسن سيد' }, EG, idx);
check('no NID + a code unique in the account + his name matches', d.kind === 'match' && d.employee.id === 'b' && d.basis === 'code');
d = decideIdentity({ national_id: null, employee_code: '3003', employee_name: 'سيد إبراهيم فؤاد' }, MG, idx);
check('the same code matches only inside its own account', d.kind === 'match' && d.employee.id === 'd');
d = decideIdentity({ national_id: null, employee_code: '3003', employee_name: 'سيد إبراهيم فؤاد' }, EG, idx);
check('and the same row in the other account is not him', d.kind !== 'match' || d.employee.id !== 'd');

// the code alone is not an identity: one holder, a different name -> review, never a link
d = decideIdentity({ national_id: '', employee_code: '2002', employee_name: 'اسم مختلف تمامًا' }, EG, idx);
check('one holder of the code but another name goes to review', d.kind === 'review' && d.basis === 'code_holder_name_differs');
d = decideIdentity({ national_id: '', employee_code: '2002', employee_name: '' }, EG, idx);
check('no name at all leaves the pair unconfirmed -> review', d.kind === 'review' && d.basis === 'code_holder_name_differs');

// a code two people share in the account: the name picks the one it belongs to
d = decideIdentity({ national_id: '', employee_code: '7101', employee_name: 'سامي فؤاد محمود' }, MG, idx);
check('a shared code with a matching name picks that person', d.kind === 'match' && d.employee.id === 'j' && d.basis === 'code+name');
d = decideIdentity({ national_id: '', employee_code: '1001', employee_name: 'حد تالت' }, EG, idx);
check('a shared code with no matching name goes to review', d.kind === 'review' && d.basis === 'ambiguous_code');
d = decideIdentity({ national_id: '', employee_code: '7001', employee_name: 'محمد احمد ابراهيم' }, MG, idx);
check('a shared code held by two people with that same name goes to review', d.kind === 'review' && d.basis === 'ambiguous_code');

// ── 8. The name never fills in for a code the master does not know ──────────
d = decideIdentity({ national_id: '', employee_code: '52742', employee_name: 'باسم احمد مصطفى احمد' }, MG, idx);
check('an unknown code with a name the master knows goes to review', d.kind === 'review' && d.basis === 'code_unknown_but_name_known');
check('and nothing is written onto that person', d.kind === 'review' && d.holders[0].id === 'f');

// ── 9. No code at all: the name alone, only when it names exactly one person ─
d = decideIdentity({ national_id: '', employee_code: '', employee_name: 'باسم احمد مصطفى احمد' }, MG, idx);
check('no code and one person with that name is that person', d.kind === 'match' && d.employee.id === 'f' && d.basis === 'name');
check('no code to write onto him', d.kind === 'match' && d.promotion === false);
d = decideIdentity({ national_id: '', employee_code: '', employee_name: 'محمد احمد ابراهيم' }, MG, idx);
check('no code and a name two people carry goes to review', d.kind === 'review' && d.basis === 'ambiguous_name');

// ── 10. A row with no identity at all is never a new person ─────────────────
d = decideIdentity({ national_id: null, employee_code: null, employee_name: null }, EG, idx);
check('a row with no identity key goes to review, never a new person', d.kind === 'review' && d.basis === 'no_identity_key');
d = decideIdentity({ national_id: '', employee_code: '', employee_name: 'الاجمالي' }, MG, idx);
check('a totals line is not a person', d.kind === 'review' && d.basis === 'no_identity_key');

// ── 11. An unknown code with no name match is a person the master does not know ─
d = decideIdentity({ national_id: '', employee_code: '9090', employee_name: 'موظف جديد تمامًا' }, MG, idx);
check('an unknown code and an unknown name is a new person, not a refusal', d.kind === 'new' && d.basis === 'code_and_name_not_found');
d = decideIdentity({ national_id: '29708088901234', employee_code: '9091', employee_name: 'موظف جديد' }, EG, idx);
check('an unknown national ID with a free code is a new person', d.kind === 'new');

// ── 12. A national ID that does not hold together falls through to the code ──
d = decideIdentity({ national_id: '2900101123456', employee_code: '2002', employee_name: 'محمد حسن سيد' }, EG, idx);
check('a 13-digit national ID does not block the code+name match', d.kind === 'match' && d.employee.id === 'b');
const badIdx = buildIdentityIndexes([{ id: 'z', national_id: '2900101123456', employee_code: '7001', employee_name: 'رقم ناقص', account_id: EG }]);
d = decideIdentity({ national_id: '2900101123456', employee_code: '7001', employee_name: 'رقم ناقص' }, EG, badIdx);
check('a 13-digit national ID is never indexed', badIdx.byNatId.size === 0);
check('and the row is still the person who holds that code', d.kind === 'match' && d.employee.id === 'z');

// ── 12b. 14 digits that do not hold together never decide identity ──────────
// October 2026 writes the national ID as 2.91033E+13: the cell is 14 digits after
// normalization, but the number it spells is not a real id.
d = decideIdentity({ national_id: '2.91033E+13', employee_code: '3003', employee_name: 'سيد إبراهيم فؤاد' }, MG, idx, false);
check('an unsound national ID falls through to the code+name', d.kind === 'match' && d.employee.id === 'd');
d = decideIdentity({ national_id: '2.91033E+13', employee_code: '3003', employee_name: 'سيد إبراهيم فؤاد' }, MG, idx, true);
check('the same row with a sound id goes to review — the flag is what decides', d.kind === 'review' && d.basis === 'code_belongs_to_another_national_id');
d = decideIdentity({ national_id: '29511190101294', employee_code: '52742', employee_name: 'باسم احمد مصطفى احمد' }, MG, idx, false);
check('an unsound id that matches a master value still finds that person', d.kind === 'match' && d.employee.id === 'f');

// ── 13. The national ID is compared after its format is unified ─────────────
const formats = [
  '29001011234567',
  '2900101123456 7',
  '٢٩٠٠١٠١١٢٣٤٥٦٧',
  '29001011234567.0',
  29001011234567,
  '2.9001011234567E+13',
];
for (const f of formats) {
  check(`format ${JSON.stringify(f)} normalizes to the same person`, nidKey(f) === '29001011234567', String(nidKey(f)));
}
check('code comparison ignores separators', codeKey(' 10-01 ') === '1001');

// ── 14. Only exactly 14 digits is a national ID ────────────────────────────
for (const bad of ['2900101', '29001011234', '2900101123456', '290010112345678', '2900101123456789']) {
  check(`length ${bad.length} is not a national ID`, nidKey(bad) === null, String(nidKey(bad)));
}
check('14 digits is a national ID', nidKey('29001011234567') === '29001011234567');

// ── 15. The name key folds what is not a difference of person ──────────────
check('spaces inside a name do not make a second person', nameKey('عبد الحميد  محمد') === nameKey('عبدالحميد محمد'));
check('ى and ي are one letter', nameKey('مصطفى') === nameKey('مصطفي'));
check('ة and ه are one letter', nameKey('حميده') === nameKey('حميدة'));
check('hamza forms fold', nameKey('أحمد إبراهيم') === nameKey('احمد ابراهيم'));
check('a different name stays different', nameKey('محمد علي') !== nameKey('محمد حسن'));

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
