# مصدر كل قيمة + التعديل اليدوي (Value source + manual override)

فرع العمل: `feat/field-source-and-manual-override` — مبني على `master`، مش مرفوع على الإنتاج، ومافيش أي مايجريشن اتنفذ على قاعدة البيانات.

---

## 1. القواعد السبع ووين اتنفذت

| القاعدة | وين اتنفذت |
| --- | --- |
| 1. تحت كل قيمة اسم الورقة/التاب اللي جاية منه، وبس | `employee_field_sources.source_sheet` + `employee_effective_fields()` + `components/FieldSourceLine.tsx` |
| 2. لو القيمة اتعدلت يدويًا يظهر «تعديل يدوي» | `employee_manual_overrides` + `is_manual` في `employee_effective_fields()` |
| 3. التعديل اليدوي يغلب أي قيمة جديدة من الشيت وما يتمسحش | trigger `zzy_employees_master_overrides` — **BEFORE UPDATE OF** الأعمدة المحمية بس + trigger `zzz_employees_master_manual_override` (يسجل أي تعديل يدوي أوتوماتيك) |
| 4. إجراء واحد يلغي التعديل اليدوي لخانة واحدة | `cancel_manual_override(employee_id, field, by)` |
| 5. آخر قيمة مستوردة تتحفظ حتى مع وجود تعديل يدوي | أعمدة `imported_value / imported_sheet / imported_at` في `employee_field_sources` |
| 6. الخلية الفاضية ما تمسحش قيمة | الشيت بيتقرأ بعد استبعاد الفاضي قبل أي مقارنة |
| 7. الكود الوظيفي مش مفتاح | كل الجداول الجديدة مفتاحها `(employee_id, field_name)`، ومفيش أي عمود كود ولا قيد فريد عليه |

## 2. الملفات

```
supabase/migrations/20261215000001_field_sources_and_manual_overrides.sql
supabase/migrations/20261215000001_field_sources_and_manual_overrides.down.sql
test/field-sources-override.test.mjs       40 فحص على PostgreSQL حقيقي
test/import-benchmark.mjs                  قياس أثر الأداء (A/B/C/D/E)
lib/effectiveFields.ts
app/api/employee/[id]/field-source/route.ts
components/FieldSourceLine.tsx
components/UnifiedEmployeeCard.tsx         سطر المصدر تحت القيم
lib/lookupService.ts                       field_sources في تفاصيل الموظف
docs/field-sources-and-manual-override.md  هذا الملف
```

### الجداول

- **`employee_field_map`** — قائمة الخانات (20): العمود في الماستر، تهجئات أعمدة الشيت، وهل التعديل اليدوي مسموح.
- **`employee_field_key`** — نفس التهجئات بعد التطبيع (مرآة تتحدث تلقائيًا مع أي تعديل في الخريطة) عشان مطابقة رأس العمود تبقى بحث واحد مش مسح لكل الخريطة.
- **`employee_field_sources`** — لكل موظف وخانة: آخر قيمة مستوردة + التاب اللي جابها (`imported_*`)، والتاب اللي جاب القيمة الموجودة حاليًا في الماستر (`source_*`)، والقيم المخالفة للمراجعة (`other_values`، مش بتتعرض).
- **`employee_manual_overrides`** — القيمة اليدوية، مين عدّل، إمتى، الحالة (ساري/ملغي). الملغي بيفضل كسجل.
- سجل التغييرات: `employee_history` بنوعين جديدين `manual_override` و `manual_override_cancelled`.

### الدوال

`employee_effective_fields(employee_id)` — القيمة الفعالة لكل خانة (يدوي ← ماستر ← آخر مستورد) مع اسم الورقة.
`set_manual_override` / `cancel_manual_override` — التعديل وإلغاؤه.
`refresh_field_sources(employee)` / `refresh_field_sources_for(employee_ids[])` — إعادة حساب المصادر، دفعة واحدة لكل بيان استيراد.
`preview_field_sources(n)` معاينة بدون كتابة، `backfill_field_sources(limit, after)` تعبئة بجرعات.

## 3. نطاق التريجر (المهم للأداء)

التريجرات بتسمع لأعمدة الماستر المحمية بس — الأربعتاشر اللي في `employee_field_map` وليها عمود في الماستر و`is_overridable`:

```
address, current_department, current_job_title, current_region, current_status,
hire_date, insurance_job_title, insurance_number, insurance_salary,
insurance_start_date, insurance_status, last_working_day, phone_number, resignation_date
```

يعني تحديث `consolidated_data` أو `last_updated_at` أو `last_import_id` — وده اللي مسار الاستيراد في التطبيق بيكتبه لكل موظف مطابق — **مش بيوصل للدالة أصلًا**.

القائمة نفسها بتتبني من الخريطة عن طريق `rebuild_employee_override_triggers()`، فأي خانة جديدة تتضاف للخريطة تتضاف للتريجر بأمر واحد، مش بتعديل في المايجريشن.

وجوه الدالة كمان بترفض تشتغل من غير داعي: أول حاجة بتشوف هل أي عمود محمي اتغيّر فعلًا (مقارنة JSONB في الذاكرة)، ولو مفيش تغيير بترجع على طول قبل أي استعلام على `employee_manual_overrides`.

## 4. أثر الأداء (مقاس، مش تقدير)

`test/import-benchmark.mjs` — PostgreSQL حقيقي محلي، 1,500 موظف، كل موظف له 3 صفوف شيت، وكل «استيراد» بيعمل بالظبط اللي التطبيق بيعمله لكل موظف: تحديث `consolidated_data/last_updated_at/last_import_id` من التطبيق + صف شيت جديد بيشغّل الـ merge. الأرقام من تشغيل واحد كامل:

| الحالة | الزمن لـ 1,500 صف | الفرق عن الأساس |
| --- | --- | --- |
| A — الأساس (من غير الطبقة) | 1,497 ms | — |
| B — الطبقة بالتريجر القديم (بدون قائمة أعمدة) | 2,762 ms | +84.5% |
| C — الطبقة بالتريجر المعدّل (UPDATE OF) | 2,661 ms | +77.8% |
| D — C من غير triggers تحديث المصادر | 1,626 ms | +8.6% |
| E — B من غير triggers تحديث المصادر | 1,714 ms | +14.5% |

- **تريجرات التعديل اليدوي وحدها**: 217 ms بالشكل القديم، 129 ms بالشكل المعدّل → **التعديل وفّر 41% من تكلفتها** (89 ms لكل 1,500 صف = 0.06 ms للصف).
- **تحديث المصادر** هو التكلفة الحقيقية: 1,035 ms لكل 1,500 صف (0.69 ms للصف). ده شغل الطبقة الجديدة نفسها، مش التريجر.
- **الإسقاط على شيت غاز** (45,000 صف لكن 10,300 موظف مختلف، والتحديث بيحصل مرة لكل موظف في كل بيان): الاستيراد من 44.9 ثانية إلى 52.9 ثانية تقريبًا (+8 ثواني، +17%). الحالة الأسوأ (كل صف موظف مختلف) بتوصل 79.8 ثانية.

الخلاصة بصراحة: تعديل التريجر قلّل تكلفة تريجرات التعديل اليدوي من 14.5% لـ 8.6%، لكن اللي بيحمّل الاستيراد أكتر هو حساب المصادر. لو الرقم ده مش مقبول، البديل الواضح: نسيبه محسوب وقت القراءة بدل التخزين (الدالة `computed_field_sources` جاهزة، والكارت بيقرأ موظف واحد = 0.4 مللي ثانية) — يعني نشيل التخزين والتريجر خالص. القرار له.

## 5. مسارات الكتابة على الأعمدة المحمية (الفحص المطلوب)

كل مكان في الكود بيكتب على `employees_master`:

| المسار | بيكتب إيه | التريجر بيمسكه؟ |
| --- | --- | --- |
| `lib/smartImportService.ts:1612` (تحديث مباشر من التطبيق لكل موظف مطابق) | `consolidated_data, last_updated_at, last_import_id` بس | لا بيمسكها ولا محتاج — مش أعمدة محمية، وبعد التعديل مش بيشغّل التريجر أصلًا |
| `_smart_consolidate` (الـ merge، بيندرج مع كل صف شيت) | `employee_code, insurance_job_title, consolidated_data, sheet_source_keys, sheet_source_columns, data_completeness_score, last_updated_at` | آه — `insurance_job_title` عمود محمي، والقيمة بتترجع للتعديل اليدوي لو موجود |
| `edit_employee_profile` / `edit_master_core` (التعديل اليدوي) | الأعمدة المحمية | آه — وبيسجل التعديل كـ override أوتوماتيك |
| `apply_conflict_decision` (شاشة مراجعة التعارضات) | عمود واحد ديناميكي حسب التعارض | آه — لو الخانة عليها تعديل يدوي ساري، القرار **مش هيتطبق** (القاعدة 3). `field_conflicts` فاضي حاليًا (0 صف) فمفيش أثر دلوقتي، لكن ده تعارض محتاج قرار: هل موافقة المستخدم على قيمة في شاشة التعارض تبقى هي التعديل اليدوي الجديد؟ |
| `20261128000005_fill_empty_insurance_jobs` + ملفات الـ reversal بتاعته | `insurance_job_title` | آه — تشغيلها تاني مش هيغيّر خانة عليها تعديل يدوي |
| `confirm_account_transfer` / `assign_employee_identity` | حساب، أرقام هوية، `person_uid` | لأ — مش أعمدة محمية |

مفيش أي مسار استيراد بيكتب عمود محمي من غير المرور بالتريجر.

## 6. خطوات التطبيق (بالترتيب — مفيش حاجة منها اتنفذت)

> ⚠️ كل الخطوات دي بتحصل لما تقول.

1. **نسخة احتياطية** للجداول التلاتة اللي ممكن تتأثر (المايجريشن نفسه مش بيكتب فيها، دي شبكة أمان للمراجعة):

   ```sql
   create table backup_employees_master_20261215    as select * from public.employees_master;
   create table backup_sheet_data_20261215          as select * from public.sheet_data;
   create table backup_employee_history_20261215    as select * from public.employee_history;
   ```

   الأحجام الحقيقية (مقاسة 2026-12-15): `employees_master` 81 MB، `sheet_data` 43 MB، `employee_history` 12 MB — يعني النسخ التلاتة ≈ 136 MB على قاعدة حجمها 972 MB. خليهم نسخة واحدة بس وبعد التحقق امسحهم، عشان حد الـ 1.5 GB.

2. **تنفيذ المايجريشن** (ملف واحد، جوه transaction، وينفع يتنفذ مرتين، ومش بيشغّل أي تعبئة):

   ```bash
   npx supabase db push     # أو الصق ملف .sql في SQL Editor
   ```

3. **معاينة قبل أي كتابة**:

   ```sql
   select * from public.preview_field_sources(50);
   ```

4. **تعبئة رجعية بدفعات** (10,379 موظف، 500 في النداء = 21 نداء):

   ```sql
   select public.backfill_field_sources(500, null);          -- خد last_id
   select public.backfill_field_sources(500, '<last_id>');   -- كرر لحد ما refreshed = 0
   ```

5. **معايير التحقق** (لازم التلاتة يعدّوا):

   ```sql
   -- (أ) عدد صفوف المصادر = عدد الأزواج (موظف × خانة) اللي ليها قيمة في صف شيت حالي
   with expected as (
     select count(*)::bigint n
       from (select distinct sd.employee_id, k.field_name
               from public.sheet_data sd
               cross join lateral jsonb_each(sd.row_data) e
               join public.employee_field_key k on k.norm_key = public.norm_sheet_key(e.key)
              where sd.is_latest is true
                and e.value <> 'null'::jsonb
                and (jsonb_typeof(e.value) <> 'string' or btrim(e.value #>> '{}') <> '')) x)
   select (select n from expected) as expected_rows,
          (select count(*) from public.employee_field_sources) as actual_rows;

   -- (ب) صفر فرق في الماستر: مفيش أي قيمة اتغيرت بسبب المايجريشن أو التعبئة
   select count(*) as changed_rows
     from public.employees_master m
     join backup_employees_master_20261215 b on b.id = m.id
    where to_jsonb(m) - 'last_updated_at' is distinct from to_jsonb(b) - 'last_updated_at';

   -- (ج) شكل الكارت لموظف واحد
   select field_name, effective_value, value_origin, source_sheet, is_manual
     from public.employee_effective_fields('<employee-uuid>');
   ```

   لو (أ) مش متساوي: التعبئة ما كملتش. لو (ب) مش صفر: وقف وارجع من النسخة.

6. **الرجوع (Rollback)** — ملف `.down.sql`: بيشيل التريجرات والدوال والجداول، وسايب قيم الماستر زي ما هي.

## 7. الاختبارات

`test/field-sources-override.test.mjs` — PostgreSQL حقيقي محلي (embedded-postgres، مش متصل بالإنتاج): كل مايجريشنات الأساس بالترتيب (53 ملف) + بيانات تجريبية + المايجريشن حرفيًا + 40 فحص. النتيجة: **كلها ناجحة**، ومنها:

- المصدر = اسم التاب، ومفيش سطر مصدر لما مفيش ورقة بتحمل القيمة بالظبط (مفيش تخمين).
- التعديل اليدوي بيغلب استيراد جديد، والمستورد الجديد بيتحفظ (قاعدة 5)، والخانة الفاضية ما بتمسحش (قاعدة 6).
- UPDATE عادي على خانة محمية بيرجع لقيمة التعديل، و UPDATE على `consolidated_data` بس مش بيأثر على حاجة.
- التريجر مبني بـ `UPDATE OF` على الأعمدة المحمية بالظبط (14 من 14)، ومش فيه `consolidated_data` ولا `last_updated_at` ولا `employee_code`.
- `rebuild_employee_override_triggers()` بيتبع الخريطة (خانة جديدة = عمود جديد في التريجر).
- الإلغاء بيرجّع آخر قيمة مستوردة ومعاها اسم الورقة، وسطر في `employee_history`، والإلغاء التاني بيترفض بوضوح.
- المايجريشن آمن مرتين، والـ down بيشيل الطبقة ويسيب قيم الماستر، وينفع يتطبق تاني بعده.

كمان: `npx tsc --noEmit` نضيف، و eslint على الملفات المعدّلة مافيهوش أخطاء جديدة.

## 8. حدود معروفة (مقصودة، محتاجة قرار)

1. **الكود الوظيفي لسه عليه قيد فريد في مكانين** (مخالف للقاعدة 7): `idx_employees_master_unique_code` و `idx_person_ident_current_code`. الطبقة الجديدة مش بتستخدم الكود ولا بتضيف قيد، لكن القيدين الموجودين هما اللي بيمنعوا تكراره فعليًا. شيلهم مش خطوة شكلية: `lib/smartImportService.ts:1708` بيعمل `upsert` بـ `onConflict: 'employee_code,company_account'` ومعتمد على الـ index، لازم يتغير الأول.
2. **التعديل اليدوي** متاح للخانات اللي ليها عمود في الماستر (14). الاسم والرقم القومي والكود ليهم اسم ورقة بس من غير تعديل يدوي.
3. طريقة التوريد ورقم CRM وسبب الانتهاء مصدرهم متسجل، لكن مفيش تعديل يدوي عليهم (قيمتهم في جدول تاني).
4. سطر المصدر اتركّب في كارت الموظف (صفحة البحث). صفحة `/employee/[id]` لسه مافيهاش السطر؛ نفس المكوّن والـ API جاهزين.
5. التواريخ المكتوبة بصيغ مختلفة: مفيش سطر مصدر بدل مصدر غلط.
6. `apply_conflict_decision` على خانة عليها تعديل يدوي ساري = قرار مش هيتطبق (القاعدة 3). محتاج قرار.
