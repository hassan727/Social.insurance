# مصدر كل قيمة + التعديل اليدوي (Value source + manual override)

فرع العمل: `feat/field-source-and-manual-override` — مبني على `master`، مش مرفوع على الإنتاج، ومافيش أي مايجريشن اتنفذ على قاعدة البيانات.

---

## 1. القواعد السبع ووين اتنفذت

| القاعدة | وين اتنفذت |
| --- | --- |
| 1. تحت كل قيمة اسم الورقة/التاب اللي جاية منه، وبس | `computed_field_sources()` بتحسب التاب وقت القراءة + `employee_effective_fields()` + `components/FieldSourceLine.tsx` |
| 2. لو القيمة اتعدلت يدويًا يظهر «تعديل يدوي» | `employee_manual_overrides` + `is_manual` في `employee_effective_fields()` |
| 3. التعديل اليدوي يغلب أي قيمة جديدة من الشيت وما يتمسحش | trigger `zzy_employees_master_overrides` — **BEFORE UPDATE OF** الأعمدة المحمية بس + trigger `zzz_employees_master_manual_override` (يسجل أي تعديل يدوي أوتوماتيك) |
| 4. إجراء واحد يلغي التعديل اليدوي لخانة واحدة | `cancel_manual_override(employee_id, field, by)` |
| 5. آخر قيمة مستوردة متاحة دايمًا حتى مع تعديل يدوي | نفس الحساب وقت القراءة (`imported_value`) + `imported_value_when_set` محفوظ على صف التعديل |
| 6. الخلية الفاضية ما تمسحش قيمة | الشيت بيتقرأ بعد استبعاد الفاضي قبل أي مقارنة |
| 7. الكود الوظيفي مش مفتاح | مفيش أي عمود كود ولا قيد فريد عليه في الطبقة؛ مفتاح التعديل `id` والتفريد `(employee_id, field_name)` |

## 2. الفكرة: المصادر بتتحسب وقت القراءة، مش متخزنة

المصادر بتتحسب من `sheet_data` لما الكارت يطلب (`computed_field_sources` / `employee_effective_fields`). التصميم الأول كان بيخزّن صف لكل موظف وخانة ويحدّثه مع كل بيان استيراد؛ القياس على PostgreSQL حقيقي قال إن ده بيكلّف 0.69 مللي لكل موظف ويزوّد استيراد شيت غاز كامل ~17%، بينما قراءة موظف واحد بتكلّف ~0.6 مللي. فالمصادر مابقتش بتتخزن:

- مسار الاستيراد مافيهوش أي شغل جديد للطبقة (مفيش trigger على `sheet_data` أصلًا).
- مفيش حاجة تبقى قديمة: التاب اللي تحت القيمة هو التاب اللي القيمة جاية منه دلوقتي.

## 3. الملفات

```
supabase/migrations/20261215000011_field_sources_and_manual_overrides.sql
supabase/migrations/20261215000011_field_sources_and_manual_overrides.down.sql
test/field-sources-override.test.mjs        46 فحص على PostgreSQL حقيقي
test/import-benchmark.mjs                   قياس أثر الأداء (A/B/C) + تكلفة قراءة الكارت
lib/effectiveFields.ts
app/api/employee/[id]/field-source/route.ts
components/FieldSourceLine.tsx
components/UnifiedEmployeeCard.tsx          سطر المصدر تحت القيم
lib/lookupService.ts                        field_sources في تفاصيل الموظف
docs/field-sources-and-manual-override.md   هذا الملف
```

### الجداول (صغيرة، ومفيش صف لكل قيمة)

- **`employee_field_map`** — قائمة الخانات (20): العمود في الماستر، تهجئات أعمدة الشيت، وهل التعديل اليدوي مسموح.
- **`employee_field_key`** — التهجئات بعد التطبيع (مرآة تتحدث تلقائيًا مع أي تعديل في الخريطة).
- **`employee_manual_overrides`** — صف لكل تعديل يدوي: القيمة، الحالة (ساري/ملغي)، المصدر (`manual_edit` / `conflict_decision`)، مين وإمتى، **القيمة اللي الشيت كان شايلها لحظة التعديل** (`imported_value_when_set` + التاب + رقم الاستيراد)، رقم التعارض لو جاء من شاشة التعارضات، والتعديل اللي استبدله (`replaces_override_id`)، والقيمة اللي رجعت عند الإلغاء (`restored_value`).

مفيش جدول سجل جديد: سجل التغييرات في `employee_history` بنوعين `manual_override` / `manual_override_cancelled`، ونوع `conflict_decision_override` للاعتماد من شاشة التعارضات.

### الدوال

- `computed_field_sources(employee_ids[])` — مصدر كل خانة وقيمة آخر استيراد، محسوب.
- `employee_effective_fields(employee_id)` — القيمة الفعالة (يدوي ← ماستر ← آخر مستورد) مع اسم الورقة.
- `set_manual_override` / `cancel_manual_override` / `write_manual_value` (الكاتب الوحيد).
- `employee_field_import_history(employee_id, field)` — **تاريخ كل قيمة استوردتها الشيتات للخانة**، مع رقم الاستيراد والتاريخ، والصفوف القديمة (اللي اتغطت) موجودة — مفيش حذف لأي استيراد.
- `preview_field_sources(n)` — معاينة بدون كتابة.

## 4. الإلغاء: بيرجّع آخر قيمة مستوردة وقت الإلغاء

مثال من القرار: مستورد `0100` → تعديل يدوي `0111` → استيراد جديد `0122` → **الإلغاء يرجّع `0122`**.

- `imported_value_when_set` على صف التعديل بيفضل `0100` (دليل: الشيت كان شايل إيه وقت التعديل).
- `cancel_manual_override` بيحسب آخر قيمة مستوردة **دلوقتي** من `sheet_data` ويرجّعها، ويكتب `restored_value` + `restored_sheet` + `restored_import_id` على الصف وفي `employee_history`.
- الاختبار بيغطي نفس المثال حرفيًا.

## 5. شاشة التعارضات: الموافقة بقت تعديل يدوي

`apply_conflict_decision` (نفس التوقيع، فالشاشة مش محتاجة تعديل):
- لو الخانة قابلة للتعديل اليدوي: الموافقة بتمر من `write_manual_value` أصلًا، فبتبقى **تعديل يدوي جديد** يغلب اللي قبله، ومتسجل بـ: نوع (`conflict_decision_override`)، القيمة السابقة، القيمة المعتمدة، مرجع التعارض، الوقت، مين وافق، والتعديل اليدوي اللي استبدله.
- لو الخانة مش قابلة للتعديل (الاسم/الرقم القومي/الكود): نفس السلوك القديم بالظبط (كتابة مباشرة + `conflict_resolved`).

## 6. أثر الأداء (مقاس)

`test/import-benchmark.mjs` — PostgreSQL حقيقي محلي، 1,500 موظف × 3 صفوف شيت، وكل «استيراد» بيعمل اللي التطبيق بيعمله لكل موظف (تحديث `consolidated_data/last_updated_at/last_import_id` + صف شيت جديد بيشغّل الـ merge):

| الحالة | الزمن لـ 1,500 صف | الفرق |
| --- | --- | --- |
| A — الأساس بدون الطبقة | 1,482 ms | — |
| B — الطبقة بالتريجر القديم (بدون قائمة أعمدة) | 1,712 ms | +15.5% |
| C — الطبقة بالتريجر المعدّل (UPDATE OF) | 1,627 ms | +9.7% |

- **الاستيراد رجع لزمن الأساس تقريبًا**: الإسقاط على شيت غاز (45,000 صف / 10,300 موظف) = 44.5 ثانية → 45.5 ثانية (+1 ثانية).
- التريجر المعدّل وفّر 85 ms من 1,500 صف (5% من تكلفة الطبقة في الاستيراد) — والباقي هو تريجرات التعديل اليدوي نفسها (فحص الـ override لما عمود محمي بيتغير فعلًا).
- **قراءة الكارت**: 0.58 مللي لكل موظف جوه قاعدة البيانات، و2.78 مللي مع رحلة الشبكة في الساندبوكس (نداء واحد لكل كارت).

## 7. مسارات الكتابة على الأعمدة المحمية (فحص مطلوب)

| المسار | بيكتب إيه | التريجر بيمسكه؟ |
| --- | --- | --- |
| `lib/smartImportService.ts:1612` | `consolidated_data, last_updated_at, last_import_id` بس | مش بيشغّل التريجر أصلًا (مش أعمدة محمية) |
| `_smart_consolidate` (الـ merge مع كل صف شيت) | `employee_code, insurance_job_title, consolidated_data, …` | آه — `insurance_job_title` محمي، والقيمة بترجع للتعديل اليدوي |
| `edit_employee_profile` / `edit_master_core` | الأعمدة المحمية | آه — وبيتسجل override أوتوماتيك |
| `apply_conflict_decision` | عمود واحد حسب التعارض | آه — وبقى **تعديل يدوي جديد** (قسم 5) |
| `20261128000005_fill_empty_insurance_jobs` + الـ reversal | `insurance_job_title` | آه — تشغيلها تاني مش هيغيّر خانة عليها تعديل يدوي |
| `confirm_account_transfer` / `assign_employee_identity` | حساب/هوية | لأ — مش أعمدة محمية |

مفيش أي مسار استيراد بيكتب عمود محمي من غير المرور بالتريجر.

## 8. خطوات التطبيق (بالترتيب — مفيش حاجة منها اتنفذت)

> ⚠️ كل الخطوات دي بتحصل لما تقول.

1. **نسخة احتياطية** (شبكة أمان للمراجعة — المايجريشن نفسه مش بيكتب في الجداول دي):

   ```sql
   create table backup_employees_master_20261215 as select * from public.employees_master;
   create table backup_sheet_data_20261215       as select * from public.sheet_data;
   create table backup_employee_history_20261215 as select * from public.employee_history;
   ```

   الأحجام الحقيقية (مقاسة 2026-12-15): 81 MB + 43 MB + 12 MB ≈ 136 MB على قاعدة 972 MB. نسخة واحدة وبعد التحقق امسحهم (حد الـ1.5 GB).

2. **تنفيذ المايجريشن** (ملف واحد، جوه transaction، آمن مرتين، ومش بيكتب أي بيانات):

   ```bash
   npx supabase db push     # أو الصق ملف .sql في SQL Editor
   ```

3. **معاينة بدون كتابة**:

   ```sql
   select * from public.preview_field_sources(50);
   ```

4. **معايير التحقق** (التلاتة لازم يعدّوا):

   ```sql
   -- (أ) صفر فرق في الماستر: المايجريشن ما غيّرش أي قيمة
   select count(*) as changed_rows
     from public.employees_master m
     join backup_employees_master_20261215 b on b.id = m.id
    where to_jsonb(m) - 'last_updated_at' is distinct from to_jsonb(b) - 'last_updated_at';

   -- (ب) مفيش أي استيراد اتمسح
   select (select count(*) from public.sheet_data) as sheet_rows_now,
          (select count(*) from backup_sheet_data_20261215) as sheet_rows_before;

   -- (ج) شكل الكارت لموظف واحد
   select field_name, effective_value, value_origin, source_sheet, is_manual
     from public.employee_effective_fields('<employee-uuid>');
   ```

5. **الرجوع (Rollback)** — ملف `.down.sql`: بيشيل التريجرات والدوال والجداول، بيرجّع `apply_conflict_decision` لسلوكه القديم، وبيسيب قيم الماستر وصفوف الشيت زي ما هي.

مفيش تعبئة رجعية: مفيش بيانات بتتخزن، فأول قراءة بعد المايجريشن بتلاقي المصادر جاهزة.

## 9. الاختبارات

`test/field-sources-override.test.mjs` — PostgreSQL حقيقي محلي: كل مايجريشنات الأساس بالترتيب (53 ملف) + بيانات + المايجريشن حرفيًا + **46 فحص، كلها ناجحة**، ومنها:

- المصدر = اسم التاب، ومفيش سطر لما مفيش ورقة بتحمل القيمة بالظبط (مفيش تخمين).
- مفيش جدول مصادر ومفيش trigger على `sheet_data`.
- التعديل اليدوي بيغلب استيراد جديد، والمستورد الجديد بيظهر كـ «آخر قيمة مستوردة».
- الخلية الفاضية ما بتمسحش قيمة.
- **مثال الإلغاء بالحرف**: 0100 → تعديل 0111 → استيراد 0122 → إلغاء = 0122، و`imported_value_when_set` = 0100.
- UPDATE عادي على خانة محمية بيرجع لقيمة التعديل، وUPDATE على `consolidated_data` بس مش بيأثر.
- التريجر بـ `UPDATE OF` على 14 عمود بالظبط، و`rebuild` بيتبع الخريطة.
- تعديل من `edit_employee_profile` بيتسجل override أوتوماتيك.
- موافقة على تعارض = تعديل يدوي جديد (origin/conflict_id/replaces_override_id + سجل فيه السابق والمعتمد والتعارض ومين وافق)، وخانة الهوية بتفضل بالسلوك القديم.
- `employee_field_import_history` بترجّع القيم القديمة والحديثة مع الاستيراد.
- المايجريشن آمن مرتين، والـ down بيشيل الطبقة ويسيب قيم الماستر وصفوف الشيت.

كمان: `npx tsc --noEmit` نضيف، و eslint على الملفات المعدّلة مافيهوش أخطاء جديدة.

## 10. حدود معروفة (مقصودة، محتاجة قرار)

1. **الكود الوظيفي لسه عليه قيد فريد في مكانين** في قاعدة الإنتاج: `idx_employees_master_unique_code` و `idx_person_ident_current_code`. الطبقة الجديدة مش بتستخدم الكود ولا بتضيف قيد، لكن القيدين الموجودين هما اللي بيمنعوا تكراره فعليًا. شيلهم مش خطوة شكلية: `lib/smartImportService.ts:1708` بيعمل `upsert` بـ `onConflict: 'employee_code,company_account'` ومعتمد على الـ index.
2. التعديل اليدوي متاح للـ14 خانة اللي ليها عمود في الماستر. الاسم/الرقم القومي/الكود ليهم اسم ورقة بس.
3. طريقة التوريد ورقم CRM وسبب الانتهاء مصدرهم متسجل، لكن مفيش تعديل يدوي عليهم (قيمتهم في جدول تاني).
4. سطر المصدر اتركّب في كارت الموظف (صفحة البحث). صفحة `/employee/[id]` لسه مافيهاش السطر؛ نفس المكوّن والـ API جاهزين.
5. التواريخ المكتوبة بصيغ مختلفة: مفيش سطر مصدر بدل مصدر غلط.

## 11. حالة 2026-12-15 (بعد المراجعة المستقلة على 3f23cbf)

اللي اتنفذ بعد المراجعة:
- الاختبارين الجديدين اتضافوا لـ `scripts/run-tests.mjs` (`test/conflict-types-declared.test.mjs` و`test/generalized-overrides.test.mjs`)، و`npm test` بقى بيشغلهم: 26 suite، صفر فشل، و5 suites معروفة الفشل من قبل.
- الأنواع المعلنة اللي مكانش ليها لافتة في شاشة المراجعة (`s6_without_end_date`, `termination_reason_conflict`) بقى ليها SPEC عربي في `app/api/conflicts/route.ts`، فمفيش صف بيظهر بلافتة إنجليزية خام.

متبقي معروف (مقصود، مش منفذ):
1. **سطر المصدر بقى تحت كل قيمة في الكارت** (2026-12-15، بعد ملاحظة المراجعة): بلوك «بيانات الموظف للاستمارات» كان أصلًا بياخد `source` لكل خانة من الخريطة، والأقسام اللي بره طبقة المصادر (Medical، Bank ACC.، Deductions، وعمود ملاحظات Database) بقى تحت كل قيمة فيها سطر باسم التاب الحقيقي اللي القيمة جاية منه. اللي لسه مش مغطى: تفاصيل المناقضات (شيت المنقاضات) بتعرض قيم من غير سطر لكل صف — عنوان القسم بس هو اللي بيسمّي الورقة.
2. `confirmed_by` في مسارات التعديل ليه قيمة افتراضية «بطاقة الموظف»؛ الأفضل ييجي من الجلسة/المستخدم بدل الافتراضي.
3. سياسات RLS على `employee_field_map` و`employee_manual_overrides` و`employee_national_id_changes` مفتوحة للـ service role؛ التنضيف لاحقًا لتقتصر على service_role صريح.
4. `imported_value_when_set` مش متسجل لتعديل بنطاق استمارة (بيتسجل لتعديل الموظف) — التسجيل محتاج قراءة صف المصدر الخاص بالاستمارة.
5. بعد تعديل الرقم القومي، `sheet_data.row_national_id` للصفوف القديمة بيفضل على الرقم القديم لحد إعادة الرفع؛ التقرير بيقول عددهم في `links_on_old` ومفيش إعادة ربط تلقائية.
