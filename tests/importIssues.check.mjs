// The import report groups, checked without a database:
//   node --experimental-strip-types tests/importIssues.check.mjs
import { groupImportIssues } from '../lib/importIssues.ts';

let pass = 0, fail = 0;
const check = (ok, label) => { if (ok) pass++; else { fail++; console.log('FAIL', label); } };

const noAtt = Array.from({ length: 12 }, (_, i) => `صف ${4240 + i}: لا توجد أيام حضور لشهر 1 ولا عمود «عدد أيام الحضور» — لم يُستورد الصف؛ يحتاج مراجعة.`);
const spelling = Array.from({ length: 16 }, (_, i) => `الصف ${100 + i}: الاسم في الورقة (محمد على) يختلف عن الاسم في السجل الأساسي (محمد علي) للرقم القومي نفسه. اختلاف الاسم تنبيه للمراجعة وليس شرطًا لرفض المطابقة.`);
const groups = groupImportIssues([...noAtt, ...spelling]);

const att = groups.find((g) => g.kind === 'no_attendance');
check(!!att, 'no-attendance group exists');
check(att.count === 12, 'twelve rows counted');
check(att.firstRow === 4240 && att.lastRow === 4251, 'row span is 4240-4251');
check(att.samples.length === 5, 'five samples kept');

const sp = groups.find((g) => g.kind === 'name_spelling');
check(!!sp && sp.count === 16, 'sixteen spelling notes grouped');
check(sp.severity === 'cosmetic', 'spelling is cosmetic, not a problem');
check(groups[0].kind === 'no_attendance', 'real problems come before cosmetic ones');

const empty = groupImportIssues([]);
check(empty.length === 0, 'nothing in, nothing out');
const other = groupImportIssues(['صف 5: شيء غريب تمامًا', 'صف 6: شيء غريب تمامًا']);
check(other.length === 1 && other[0].count === 2, 'unknown messages still group by their shape');

console.log(fail === 0 ? `ALL PASSED (${pass})` : `${fail} FAILED of ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
