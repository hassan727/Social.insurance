# مصدر كل قيمة + التعديل اليدوي (Value source + manual override)

فرع العمل: `feat/field-source-and-manual-override` — مبني على `master`، مش مرفوع على الإنتاج، ومافيش أي مايجريشن اتنفذ على قاعدة البيانات.

---

## 1. القواعد السبع ووين اتنفذت

| القاعدة | وين اتنفذت |
| --- | --- |
| 1. تحت كل قيمة اسم الورقة/التاب اللي جاية منه، وبس | `employee_field_sources.source_sheet` + `employee_effective_fields()` + `components/FieldSourceLine.tsx` |
| 2. لو القيمة اتعدلت يدويًا يظهر «تعديل يدوي» | `employee_manual_overrides` + `is_manual` في `employee_effective_fields()` |
| 3. التعديل اليدوي يغلب أي قيمة جديدة من الشيت وما يتمسحش | trigger `zzy_employees_master_overrides` (BEFORE UPDATE) + trigger `zzz_employees_master_manual_override` (يسجل أي تعديل يدوي أوتوماتيك) |
| 4. إجراء واحد يلغي التعديل اليدوي لخانة واحدة | `cancel_manual_override(employee_id, field, by)` |
| 5. آخر قيمة مستوردة تتحفظ حتى مع وجود تعديل يدوي | أعمدة `imported_value / imported_sheet / imported_at` في `employee_field_sources` |
| 6. الخلية الفاضية ما تمسحش قيمة | الشيت بيتقرأ بعد استبعاد الفاضي (`jsonb_each` مع فلتر الفاضي) قبل أي مقارنة |
| 7. الكود الوظيفي مش مفتاح | كل الجداول الجديدة مفتاحها `(employee_id, field_name)`، ومفيش أي index أو قيد فريد على `employee_code` |

## 2. الملفات

```
supabase/migrations/20261215000001_field_sources_and_manual_overrides.sql
supabase/migrations/20261215000001_field_sources_and_manual_overrides.down.sql
test/field-sources-override.test.mjs
lib/effectiveFields.ts
app/api/employee/[id]/field-source/route.ts
components/FieldSourceLine.tsx
components/UnifiedEmployeeCard.tsx        (تعديل: سطر المصدر تحت القيم)
lib/lookupService.ts                      (تعديل: field_sources في تفاصيل الموظف)
```

### الجداول

- **`employee_field_map`** — قائمة الخانات (20 خانة): العمود في الماستر، وأسماء الأعمدة في الشيتات اللي بتحمل نفس الخانة، وهل التعديل اليدوي مسموح. أسماء الأعمدة بتتقارن بعد تطبيع الحروف (الوظيفه = الوظيفة، الحاله = الحالة، ى/ي، ة/ه، أ/ا، الأرقام العربية) فمش محتاج تضيف كل تهجئة بيدك.
- **`employee_field_sources`** — لكل موظف وخانة: آخر قيمة مستوردة + اسم الورقة اللي جابتها (`imported_*`)، والورقة اللي جابت القيمة الموجودة حاليًا في الماستر (`source_*`)، والقيم التانية اللي الشيتات قالتها (`other_values`، للمراجعة بس ومش بتتعرض).
- **`employee_manual_overrides`** — القيمة اليدوية، مين عدّل، إمتى، الحالة (ساري/ملغي). الصفوف الملغية بتفضل كسجل.
- سجل التغييرات: `employee_history` نفسه بنوعين جديدين `manual_override` و `manual_override_cancelled` — مفيش جدول سجل تاني، عشان شاشة التاريخ تقرأه من مكان واحد.

### الدوال

- `employee_effective_fields(employee_id)` — القيمة الفعالة لكل خانة: يدوي لو موجود، وإلا الماستر، وإلا آخر قيمة مستوردة، ومعاها اسم الورقة.
- `set_manual_override(...)` / `cancel_manual_override(...)` — التعديل اليدوي وإلغاؤه.
- `refresh_field_sources(employee_id)` — يعيد حساب المصادر لموظف واحد (بيندرج تلقائي مع أي كتابة على `sheet_data`).
- `preview_field_sources(n)` — معاينة من غير كتابة. `backfill_field_sources(limit, after)` — تعبئة رجعية بجرعات.

## 3. خطوات التطبيق (بالترتيب)

> ⚠️ مفيش حاجة منها اتنفذت. كل الخطوات دي بتحصل لما تقول.

1. **مراجعة قبل أي كتابة** — شوف الجداول والدوال بس (مفيش أي تغيير على البيانات):

   ```sql
   select * from public.employee_field_map order by sort_order;
   ```

2. **تنفيذ المايجريشن** (ملف واحد، جوه transaction، وينفع يتنفذ مرتين):

   ```bash
   npx supabase db push          # أو الصق ملف .sql في SQL Editor
   ```

   الملف بيعمل: 3 جداول + 4 دوال قراءة/كتابة + 4 triggers + helpers. مش بيلمس أي جدول موجود ولا أي صف موجود، ومش بيشغّل أي تعبئة رجعية.

3. **معاينة المصادر** قبل التعبئة (قراءة فقط):

   ```sql
   select * from public.preview_field_sources(50);
   ```

4. **التعبئة الرجعية** للـ 10,379 موظف، بجرعات 500 (كل نداء بيرجع `last_id` تكمل منه):

   ```sql
   select public.backfill_field_sources(500, null);
   -- كرر وانت بتاخد last_id من النتيجة:
   select public.backfill_field_sources(500, '<last_id>');
   ```

   لحد ما `refreshed` تبقى 0. بعد كده أي استيراد بيحدّث المصادر أوتوماتيك.

5. **التحقق** بعد التعبئة:

   ```sql
   -- كل موظف عنده صفوف مصادر؟
   select count(distinct employee_id) from public.employee_field_sources;
   -- كام خانة معاها مصدر فعلي (اسم ورقة)؟
   select count(*) filter (where source_sheet is not null) as with_source,
          count(*) filter (where imported_value is not null) as with_imported,
          count(*) as total
     from public.employee_field_sources;
   -- شكل الكارت لموظف واحد
   select field_name, effective_value, value_origin, source_sheet, is_manual
     from public.employee_effective_fields('<employee-uuid>');
   ```

6. **الرجوع (Rollback)** — ملف `.down.sql`: بيشيل الـ triggers والدوال والجداول، وسايب قيم الماستر زي ما هي (ما بيعيدش كتابة أي قيمة).

## 4. الاختبارات اللي اتعملت

`test/field-sources-override.test.mjs` — PostgreSQL حقيقي محلي (embedded-postgres، غير متصل بالإنتاج): بيطبّق كل مايجريشنات الأساس بالترتيب، بعدين بيانات تجريبية، بعدين المايجريشن الجديد حرفيًا، وبعدين 34 فحص. النتيجة: **كل الفحوصات ناجحة**.

```
PASS  new migration applies clean on a populated database
PASS  spelling variants are one key
PASS  last imported value + its tab (فني / Database)
PASS  effective value comes from the sheet while the master column is empty
PASS  master value is labelled with the tab that carried it
PASS  a value no sheet carries gets no source line (no guessing)
PASS  manual value is the effective one and is labelled as manual
PASS  newer sheet value is kept as the last imported value (rule 5)
PASS  manual value still wins after an import (rule 3)
PASS  a blank cell does not erase the last imported value (rule 6)
PASS  a plain UPDATE cannot overwrite a manual value
PASS  cancel restores the last imported value with its tab (سائق / ارقام وارد التامين)
PASS  a manual edit through edit_employee_profile is recorded as an override
PASS  no index in the new layer mentions the job code (rule 7)
PASS  preview returns rows and writes nothing
PASS  migration is safe to run twice
PASS  reversal drops the layer / reversal keeps the master value it found
```

كمان: `npx tsc --noEmit` نضيف، و `eslint` على الملفات المعدّلة مافيهوش أخطاء جديدة.

## 5. حدود معروفة (مقصودة، محتاجة قرار)

1. **الكود الوظيفي لسه عليه قيد فريد في مكانين** (مخالف للقاعدة 7):
   - `employees_master` → `idx_employees_master_unique_code` (unique على `company_account, employee_code`).
   - `person_identifiers` → `idx_person_ident_current_code` (unique على `account_id, value` حيث `kind='employee_code'`).
   - الطبقة الجديدة مش بتستخدم الكود ولا بتضيف عليه قيد، لكن القيدين الموجودين هما اللي بيمنعوا تكرار الكود فعليًا. شيلهم مش خطوة شكلية: `lib/smartImportService.ts:1708` بيعمل `upsert` بـ `onConflict: 'employee_code,company_account'` وده معتمد على الـ index. لازم يتغير قبل أي `drop index`، وعشان كده عملته تقرير مش تعديل.
2. **التعديل اليدوي** متاح لكل خانة ليها عمود في الماستر (17 خانة، منها الاسم والرقم القومي والكود: مسموح بالعرض بس مش بالتعديل اليدوي — دول بيتحركوا من `edit_master_core` والنقل بين الحسابات بقواعدهم). الخانات اللي بتتقري من صف الشيت مباشرة (طريقة التوريد، رقم الـ CRM، سبب الانتهاء) ليها مصدر واسم ورقة، لكن مفيش تعديل يدوي عليها في الطبقة دي.
3. **سطر المصدر اتركّب في كارت الموظف** (`components/UnifiedEmployeeCard.tsx` — صفحة البحث/الكارت). صفحة ملف الموظف `/employee/[id]` لسه مافيهاش السطر؛ نفس المكوّن `FieldSourceLine` جاهز ليها، والـ API `/api/employee/[id]/field-source` بيرجع المصادر لأي شاشة.
4. **تاريخ مش بيتطابق بصيغ مختلفة**: المقارنة بين قيمة الماستر وقيمة الشيت نصية/رقمية، مش تاريخية. لو نفس التاريخ مكتوب بصيغتين، مفيش سطر مصدر (مافيش تخمين) بدل ما يتحط مصدر غلط.
5. **التعبئة الرجعية بتاخد وقت**: الدالة بتشتغل موظف موظف. 10,379 موظف ÷ 500 في النداء = 21 نداء. الأفضل تشغيلها في وقت مافيهوش استيراد.
