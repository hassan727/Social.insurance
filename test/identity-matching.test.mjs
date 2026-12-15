// Identity decisions: the code is a value, the national ID is the key, the name is a warning.
// Pure functions — no database, no network.
import { decideIdentity, buildIdentityIndexes, nidKey, codeKey } from '../lib/identityMatching.ts';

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

// ── 7. No national ID: never guessed from code or name ─────────────────────
d = decideIdentity({ national_id: '', employee_code: '1001', employee_name: 'أحمد محمد علي' }, EG, idx);
check('a known code without a national ID goes to review', d.kind === 'review' && d.basis === 'national_id_missing_with_known_code');
d = decideIdentity({ national_id: null, employee_code: null, employee_name: 'اسم بس' }, EG, idx);
check('a row with no identity key goes to review', d.kind === 'review' && d.basis === 'no_identity_key');
d = decideIdentity({ national_id: '123', employee_code: '', employee_name: 'رقم ناقص' }, EG, idx);
check('a truncated national ID is not an identity', d.kind === 'review' && d.basis === 'no_identity_key');

// ── 8. The national ID is compared after its format is unified ─────────────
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

// ── 9. Only exactly 14 digits is an identity ───────────────────────────────
for (const bad of ['2900101', '29001011234', '2900101123456', '290010112345678', '2900101123456789']) {
  check(`length ${bad.length} is not a national ID`, nidKey(bad) === null, String(nidKey(bad)));
}
check('14 digits is a national ID', nidKey('29001011234567') === '29001011234567');
// a master row whose national ID is not 14 digits is not matchable, so a row that only
// carries that number cannot be matched to it
const badIdx = buildIdentityIndexes([{ id: 'z', national_id: '2900101123456', employee_code: '7001', employee_name: 'رقم ناقص', account_id: EG }]);
d = decideIdentity({ national_id: '2900101123456', employee_code: '7001', employee_name: 'رقم ناقص' }, EG, badIdx);
check('a row whose national ID is 13 digits goes to review', d.kind === 'review' && d.basis === 'national_id_missing_with_known_code',
  d.kind + '/' + d.basis);
check('a 13-digit national ID is never indexed', badIdx.byNatId.size === 0);

// ── 10. A new national ID with a code nobody holds is a new person ─────────
d = decideIdentity({ national_id: '29708088901234', employee_code: '9090', employee_name: 'موظف جديد' }, EG, idx);
check('an unknown national ID with a free code is a new person', d.kind === 'new');

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
