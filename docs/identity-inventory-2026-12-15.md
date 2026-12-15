# حصر الاعتماد على `employee_code` و `account_employee_uid` و `person_uid`
### Social.insurance، برانش `identity/code-not-identifier`، 15 ديسمبر 2026
> قراءة فقط من قاعدة الإنتاج (SELECT فقط، مع `default_transaction_read_only`). مفيش أي تنفيذ على الإنتاج ولا لمس للشيتات.

---

## 1. القرار: المعرّف الرسمي للشخص

**الدليل من الإنتاج (15 ديسمبر، قراءة فقط):**

| الفحص | النتيجة |
|---|---|
| صفوف `employees_master` / `persons` | 10,379 / 10,363 |
| `person_uid` مكرر | 16 حالة فقط، كلها شخص واحد له صفين في **حسابين مختلفين** (حسابه + D05 حساب الـ5%) |
| صفوف مكررة بنفس (person_id, account_id) | صفر |
| صفوف `person_uid` مختلف عن `persons.person_uid` | صفر |
| أشخاص عندهم أكتر من رقم قومي حالي | صفر |
| رقم قومي واحد لأكتر من شخص | صفر |
| كود مكرر داخل نفس الحساب | صفر (حاليًا) |
| صفوف بدون كود | 1,061 (دول «النيو» اللي لسه ما خدوش كود) |
| صفوف بدون رقم قومي | صفر |
| رقم قومي مش 14 رقم | 2 صفوف |

**النتيجة:** الـ16 حالة مش عيب بيانات، دي الشخص الواحد وله صف في كل حساب، وده التصميم. `employees_master` مش جدول أشخاص، هو صف لكل شخص لكل حساب.

**القرار:**
- **`persons.id` (UUID)** هو المعرّف الداخلي الرسمي، وهو أصلًا الـFK اللي كل جداول المصادر بتشاور عليه.
- **`persons.person_uid` (P-0000001)** هو الرقم الرسمي المقروء للشخص، فريد في `persons`، وما بيتغيرش أبدًا.
- **`employees_master.person_uid`** نسخة مرآة، اتقفلت بمفتاح أجنبي على `persons(person_uid)` فمستحيل تشاور على شخص تاني.
- **الرقم الموحد لكل حساب** فضل زي ما هو: `person_account_numbers.operating_no` (EG-000123).
- **`employee_code`** قيمة عادية، مش معرف.

---

## 2. الجداول والأعمدة

| الجدول | العمود | الدور | الحالة |
|---|---|---|---|
| `persons` | `person_uid` | المعرّف الرسمي (عرض + مطابقة) | فريد، ما اتغيرش |
| `person_identifiers` | `value` (kind=employee_code) | تاريخ الأكواد لكل شخص | القيد الفريد اتشال، بقى سجل مش معرف |
| `person_identifiers` | `value` (kind=national_id) | مفتاح الهوية | فريد على مستوى الشخص (اتأكد) + قيد جديد: رقم قومي حالي واحد لكل شخص |
| `employees_master` | `person_id` | المعرّف الداخلي (FK) | قيد جديد: صف واحد لكل شخص لكل حساب |
| `employees_master` | `person_uid` | عرض + مطابقة | FK جديد على `persons(person_uid)` |
| `employees_master` | `employee_code` | عرض + بحث + كتابة | قيد فريد اتشال |
| `employees_master` | `account_employee_uid` | عرض فقط (لافتة) | قيد فريد اتشال، باقي للعرض |
| `monthly_payroll_records` | `employee_code` | عرض + دليل مطابقة | فهرس عادي، ما اتغيرش |
| `monthly_insurance_records` | `employee_code` | عرض + دليل مطابقة | فهرس عادي، ما اتغيرش |
| `incoming_insurance_records` | `employee_code` | عرض + دليل مطابقة | فهرس عادي، ومفتاح الصف (`row_key`) بقى بالرقم القومي بدل الكود والاسم |
| `incoming_insurance_records` | `process_id` (جديد) | مطابقة/كتابة | معرّف العملية: مفتاح الصف بدون الحالة. قيد فريد جزئي على الصفوف الجديدة بس (`keyed_by='process'`) |
| `incoming_insurance_records` | `keyed_by` (جديد) | كتابة | `row_key` = صف قديم، `process` = صف مكتوب بالمسار الجديد |
| `incoming_status_events` (جديد) | - | كتابة/عرض | تاريخ الحالات: من/إلى/الوقت/المصدر/الاستيراد، مع قيد يمنع تكرار نفس الحالة من نفس الاستيراد |
| `incoming_insurance_records` | `insurance_state` / `procedure_status` / `supply_status` (جديد) | عرض | المعنى المفصول: مؤمن/غير مؤمن، تم التأمين/جاري التأمين/تم التجهيز، تم التوريد/لم يتم/غير محدد |
| `incoming_insurance_records` | `has_contradiction` / `contradiction_reason` (جديد) | عرض | «مناقضه» بتتحفظ كنص، والعلم ما بيتحطش غير لما حد يتحقق |
| `incoming_insurance_records` | `status_raw` / `activity_state` (جديد) | عرض | النص الخام + الشكل المقروء (نشط/غير نشط/غير محددة/غير معروف/غير مصنفة) |
| `resignation_records` | `employee_code` | عرض | فهرس عادي |
| `search_history` | `employee_code` | بحث (سجل عمليات) | القيد الفريد اليومي اتشال |
| `account_review_decisions` | `employee_code` | عرض/قرار مراجعة | ما اتغيرش |
| `audit_run_records` | `employee_code` | عرض | ما اتغيرش |
| `people_registration_log` | `employee_code`, `person_uid` | سجل تسجيل | ما اتغيرش |
| `employee_monthly_summary` (view) | `employee_code` | عرض | ما اتغيرش |
| `v_pending_conflicts` (view) | `employee_code` | عرض | ما اتغيرش |
| `v_unassigned_monthly_records` (view) | `employee_code` | عرض | ما اتغيرش |
| `data_discrepancies` | `raw_employee_code` | عرض/دليل | ما اتغيرش |

---

## 3. الفهارس والقيود

| الفهرس | النوع قبل | الحالة بعده | التصنيف |
|---|---|---|---|
| `idx_employees_master_unique_code` (company_account, employee_code) | UNIQUE | **اتشال**، والبحث مغطى بـ`idx_employees_master_company_code` | كتابة (كان بيمنع التكرار) |
| `idx_employees_master_account_emp_uid` | UNIQUE | **اتشال**، بقى `idx_employees_master_account_emp_uid_lookup` عادي | عرض |
| `idx_person_ident_current_code` (account_id, value) | UNIQUE | **اتشال**، بقى `idx_person_ident_code_lookup` عادي | مطابقة/سجل |
| `idx_search_history_unique_code_day` | UNIQUE | **اتشال**، بقى `idx_search_history_code_day` عادي | بحث |
| `persons_person_uid_key` | UNIQUE | باقي | المعرّف الرسمي |
| `idx_employees_master_person_uid_account` | UNIQUE (person_uid, account_id) | باقي (بقى مضمون بالقيد الجديد) | المعرّف الرسمي |
| `idx_employees_master_person_account` | جديد | UNIQUE (person_id, COALESCE(account_id,0)) | كتابة (صف واحد لكل شخص لكل حساب) |
| `employees_master_person_uid_fkey` | جديد | FK على `persons(person_uid)` | كتابة |
| `idx_person_ident_current_nid` | UNIQUE | باقي (اتأكد) | مطابقة |
| `idx_person_ident_one_current_nid` | جديد | UNIQUE (person_id) WHERE current national_id | كتابة |
| فهارس `idx_payroll_code`, `idx_ins_code`, `idx_incoming_ins_code`, `idx_res_code` | عادية | باقية | بحث/دليل |

---

## 4. الدوال في قاعدة البيانات (24 دالة)

| الدالة | الأعمدة | التصنيف | الإجراء |
|---|---|---|---|
| `resolve_employee_account_uid()` (trigger) | code, uid | كتابة | باقية، الـuid لافتة مش معرف |
| `assign_employee_identity()` (trigger) | code, person_uid | كتابة | **اتعدلت**: الرفع يملا كود فاضي فقط (ترقية) ويكتب `code_assigned`، ومستحيل يكتب فوق كود موجود إلا بتعديل يدوي |
| `guard_employee_master()` | person_uid | كتابة (حماية) | باقية زي ما هي |
| `compute_account_employee_uid()` | code | عرض | باقية (بتستخدمها التحويلات، بقت للعرض فقط) |
| `edit_master_core()` | code | كتابة (تعديل يدوي) | **اتعدلت**: ما ترفضش كود مكرر، وترجّع `code_shared_with`؛ ترفض رقم قومي لشخص تاني؛ بتعدل صف واحد بس |
| `edit_employee_profile()` | code | كتابة | باقية (بتنادي `edit_master_core`) |
| `confirm_identity_correction()` | code, person_uid | كتابة | باقية، ترفض الرقم القومي بتاع شخص تاني |
| `confirm_account_transfer()` | code, uid | كتابة | **اتعدلت**: بلوك `uid_collision` اتشال، بقى `person_already_in_account` |
| `apply_due_company_transfers()` | code, uid | كتابة | **اتعدلت**: نفس القاعدة |
| `monthly_row_match()` | code | مطابقة | **اتعدلت**: الرقم القومي بس هو اللي يختار شخص. `codep` بقى `NULL` دايمًا (مفيش `LIMIT 1` بالكود)، وعمود جديد `code_holders` للعرض، والتصنيفات: `both` / `nid_only` / `review_code_only` / `neither`. تصنيف `conflict` اتشال لأن الكود المشترك مكانش بيعمل تعارض حقيقي |
| `relink_monthly_rows()` | code | مطابقة | **اتعدلت**: بتربط بالرقم القومي بس، وبتسجّل `code_holders`، و`conflicts_left` بقيت دايمًا صفر |
| `resolve_person_without_nid()` | code | مطابقة | **اتعدلت**: مفيش مطابقة بكود واسم خالص. رقم قومي 14 رقم بس هو اللي يحل شخص، وأي حاجة تانية `review` |
| `log_source_row_change()` (trigger) | - | كتابة | **اتصلحت**: `raw_data` فاضي مكانش بيكسر التريجر |
| `get_person_timeline()` | code, person_uid | عرض | باقية |
| `person_source_records()`, `exact_person_rows()`, `testx_person_rows()` | code, person_uid | عرض | باقية |
| `person_official_identity()` | جديد | عرض | ترجّع المعرّف الرسمي لأي صف |
| `incoming_process_key()` | جديد | مطابقة | مفتاح العملية بدون الحالة (رقم قومي، وإلا كود، وإلا اسم) + الحساب + نوع الاستمارة + التاريخ + بداية الاشتراك |
| `log_incoming_status_change()` (trigger) | جديد | كتابة | بيسجّل حدث حالة بس لما الحالة تتغير فعلاً، وما بيكررش نفس الحالة من نفس الاستيراد |
| `upsert_incoming_batch()` | جديد | كتابة | مسار الكتابة الوحيد لوارد التأمين: بيحدّد العملية وبيحدّث صفها الحالي أو ينشئه، والحالة بتتسجل حدث |
| `incoming_status_split()` | جديد | عرض | خريطة القيمة الخام للثلاث أعمدة + سبب المناقضة + حالة النشاط، في مكان واحد |
| `apply_incoming_status_split()` (trigger) | جديد | كتابة | بيملا الأعمدة المشتقة من الخام، وما بيمسحش الخام، وما بيصفّرش مناقضة متحققة لو الخام ما اتغيرش |
| `register_people_from_account_sheets()` | code, person_uid | كتابة/مطابقة | باقية، محتاجة مراجعة لاحقة (بتقرا الكود من الشيتات) |
| `register_unknown_account_person()` | code, person_uid | كتابة | باقية، محتاجة مراجعة لاحقة |
| `import_source_records()` | code | كتابة | باقية، بتستقبل الكود كقيمة |
| `upsert_sheet_data()` | code | كتابة | باقية |
| `_smart_consolidate()`, `calculate_employee_completeness()` | code | عرض/حساب | باقية |
| `migrate_historical_records()` | code | كتابة (تاريخية) | باقية، مش مسار حالي |
| `assistant_run_query()` | code | عرض (SQL حر) | باقية |

---

## 5. مسارات التطبيق (app / lib / components)

| الملف | التصنيف | الحالة |
|---|---|---|
| `lib/identityMatching.ts` | مطابقة | **جديد**: قواعد الهوية في مكان واحد (رقم قومي بعد توحيد الصيغة، الكود قيمة، الاسم تنبيه) |
| `lib/smartImportService.ts` | مطابقة + كتابة | **اتعدل**: بيستخدم القواعد الجديدة، ومسار ترقية «النيو» للكود على نفس السجل، و upsert وارد التأمين بقى على `row_key` (الرقم القومي) بدل `(employee_code, company_account)` اللي مكانش له فهرس فريد أصلًا |
| `lib/lookupService.ts` | عرض + بحث | **محتاج متابعة**: `getPersonKey()` بتجمّع الناس بالكود لما مفيش رقم قومي، لازم تبقى `person_uid` |
| `lib/accountSearch.ts` | بحث | البحث بالكود صحيح، بس لازم الواجهة تعرض كل اللي شايلين نفس الكود |
| `app/api/lookup/search-history/route.ts` | بحث + كتابة (سجل) | القيد اليومي الفريد اتشال فبقى التسجيل الآمن |
| `app/api/checklist/route.ts` | عرض + كتابة | بيقرا/يكتب الكود كقيمة، ما اتغيرش |
| `lib/matchingEngine.ts` | مطابقة | **محتاج متابعة**: بيماتش بالكود (`employee_code`) كمسار مستقل |
| `lib/officialPrintMatchingService.ts` | مطابقة | **محتاج متابعة**: الكود مستخدم كمفتاح بديل (سطر 706) |
| `lib/duplicatePeople.ts` | مطابقة | **محتاج متابعة**: بيقارن الأكواد لاكتشاف تكرار الأشخاص، هيعتبر الناس اللي بتشارك كود تكرار |
| `lib/activityStatus.ts` | عرض/تشخيص | بيقرا الكود للعرض |
| `lib/dynamicQueryBuilder.ts` | عرض | ترتيب/أعمدة افتراضية بالكود |
| `lib/employeeCode.ts` | عرض | قائمة أسماء أعمدة الكود في الشيتات |
| `lib/importMapping.ts`, `lib/excelParser.ts` | مطابقة/قراءة | قراءة عمود الكود من الشيت |
| `lib/accountResolution.ts` | مطابقة | بيجمع الكود كدليل مع الرقم القومي، القرار بالرقم القومي |
| `app/api/person-search/route.ts`, `app/api/employee/route.ts`, `app/api/employee/[id]/route.ts`, `app/api/employee/[id]/master/route.ts` | عرض + بحث | ما اتغيروش |
| `app/api/conflicts/route.ts`, `app/api/data-check/route.ts`, `app/api/data-quality/*`, `app/api/database-control/route.ts` | عرض | ما اتغيروش |
| `lib/reportsEngine.ts`, `lib/reports/monthlyStatement.ts`, `lib/monthLighting.ts`, `lib/employeeSnapshot.ts` | عرض | الكود بيظهر في التقارير كقيمة. **اتعدل**: التقارير بتقرا `v_incoming_current` (صف لكل عملية) بدل عدّ صفوف الوارد |
| `lib/lookupService.ts`, `lib/dataQualityEngine.ts`, `lib/employeeReconciliation.ts` | عرض/بحث | **اتعدلوا**: بيقروا `v_incoming_current` فالحالة اللي بتظهر هي الحالية مش حالة صف قديم، والحالة التأمينية بقت من `insurance_state` (والخام جنبها في `insurance_status_raw`)، وفلتر النشاط في فحص الجودة بقى `activity_state='نشط'` بدل قيم `status` المخلوطة |
| `components/UnifiedEmployeeCard.tsx`, `components/EmployeeCoreAndTimeline.tsx`, `components/SearchOperationsLogPanel.tsx`, `components/EmployeeChecklistPanel.tsx`, `components/CrossSheetReportsView.tsx` | عرض | ما اتغيروش |
| `app/lookup/page.tsx`, `app/employees/page.tsx`, `app/employee/[id]/page.tsx`, `app/data-quality/page.tsx`, `app/insurance-letter/page.tsx` | عرض + بحث | ما اتغيروش |

---

## 6. الملفات على البرانش

**مايجريشنز (`supabase/migrations/`):**

| الملف | الغرض |
|---|---|
| `20261215000001_employee_code_is_a_value_not_an_identifier.sql` (+ down) | شيل الأربع قيود الفريدة على الكود، وفشل مقفول لو أي قيد فريد فضل |
| `20261215000002_national_id_unique_at_person_level.sql` (+ down) | رقم قومي حالي واحد لكل شخص، شخص واحد لكل رقم قومي، `v_identity_drift`، `person_official_identity()` |
| `20261215000003_official_person_identity.sql` (+ down) | صف واحد لكل شخص لكل حساب + FK على `persons(person_uid)` |
| `20261215000004_edit_master_core_shared_code.sql` (+ down) | التعديل اليدوي: كود مكرر مسموح ومُبلَّغ، رقم قومي لشخص تاني مرفوض |
| `20261215000005_master_guard_and_transfers_shared_codes.sql` | ترقية الكود (ملء فقط) + التحويلات بقت بالشخص مش بالكود |
| `20261215000006_matching_stops_treating_code_as_identity.sql` | المطابقة: الكود ما يربطش لوحده، الاسم مش مفتاح |
| `20261215000007_source_row_log_null_raw_data.sql` | إصلاح تريجر سجل التغييرات مع `raw_data` فاضي |
| `20261215000008_incoming_rows_keyed_by_national_id.sql` (+ down) | مفتاح صف وارد التأمين بقى الرقم القومي بدل الكود + الاسم (20,003 صف، صفر تصادم) |
| `20261215000009_incoming_process_and_status_history.sql` (+ down) | معرّف العملية (بدون الحالة) + جدول تاريخ الحالات + تريجر الحالة + `v_incoming_current` و`v_incoming_current_status` + `upsert_incoming_batch()` |
| `20261215000010_incoming_status_split.sql` (+ down) | فصل معنى الحالة: `insurance_state` + `procedure_status` + `supply_status` + `has_contradiction` + `contradiction_reason` + `status_raw` + `activity_state`. القيم الخام ما اتلمستش |

**كود التطبيق:** `lib/identityMatching.ts` (جديد)، `lib/smartImportService.ts` (مطابقة + ترقية).

**اختبارات:** `test/identity-code-not-identifier.test.mjs` (Postgres حقيقي محلي + كل المايجريشنز + 59 فحص)، `test/identity-matching.test.mjs` (27 فحص على القواعد نفسها).

---

## 7. الاختبارات

**النجاح هنا للاختبارات الجديدة بس** (الهوية والمصادر والرجوع)، على قاعدة PostgreSQL محلية (embedded)، كل المايجريشنز بتاعة الريبو، بيانات تجريبية بس.

فيه اختبارات قديمة كانت فاشلة **قبل** الشغل ده، ولسه فاشلة بنفس الأرقام — مش من الشغل ده ومش اتصلحت فيه. الأرقام دي متأكد منها بتشغيلها على `master` (`1a00c96`) وعلى برانش التكامل، والنتيجة واحدة:

| الاختبار | قبل الشغل (master) | بعد الشغل |
|---|---|---|
| `test/account-isolation.test.mjs` | 5 ناجح / 9 فاشل | 5 / 9 (زي ما هو) |
| `tests/exportStatement.check.mjs` | 17 / 1 | 17 / 1 |
| `tests/importMapping.check.mjs` | 27 / 1 | 27 / 1 |
| `tests/monthlyStatement.check.mjs` | 36 / 2 | 36 / 2 |
| `tests/subscriptionDates.check.mjs` | 50 / 2 | 50 / 2 |
| `test/real-pg-isolation.test.mjs` | مكسور من الأصل (بيشغّل ملفات `.down.sql` كأنها مايجريشنز ويستثني مايجريشنز 25 نوفمبر) | اتصلح، وبقى ناجح |
| `test/upgrade-path.test.mjs` | فاشل من الأصل (`column r.account_id does not exist`) | اتصلح، وبقى ناجح (22/22) |

الاختبارات الجديدة اللي بتغطي الشغل ده:

| الاختبار | بيثبت إيه |
|---|---|
| `test/identity-code-not-identifier.test.mjs` | 59 فحص على قواعد الهوية على Postgres حقيقي |
| `test/identity-matching.test.mjs` | 27 فحص على دوال المطابقة نفسها (بدون قاعدة) |
| `test/migration-rollback.test.mjs` | 000004..000007: السلوك القديم ← الجديد ← بعد كل `.down.sql` (نفس الإجابات) ← إعادة التطبيق (نفس الجديد) |
| `test/incoming-row-key-rollback.test.mjs` | مفتاح 000008: الـdown بيرجّع نفس المفتاح بالحرف، ويفشل بصوت عالي لو الصفوف هتندمج |
| `test/identity-trigger-protocol.test.mjs` | trigger الهوية: قديم ضد جديد على 13 مسار كتابة + كتابة متزامنة + فشل في نص المعاملة |
| `scripts/verify-rollback.mjs` | كل المايجريشنز على قاعدة فاضية، كل `.down.sql` بالترتيب العكسي، ثم up تاني |
| `scripts/measure-000008-lock.mjs` | قياس قفل 000008 على 20,003 صف و200,300 صف |

كل الفحوصات اللي تحت ناجحة:

| الاختبار | النتيجة |
|---|---|
| شخصين مختلفين بنفس الكود في نفس الحساب | مسموح |
| صف تاني لنفس الشخص في نفس الحساب | مرفوض |
| نفس الشخص في حسابين (EG + D05) | مسموح، نفس `person_uid` |
| رقم قومي معروف لصف جديد | يروح لنفس الشخص، مش شخص جديد |
| إعطاء رقم قومي شخص تاني | مرفوض (`identity_conflict`) |
| `person_uid` مش موجود في `persons` | مرفوض |
| `edit_master_core` بكود مكرر | ناجح + `code_shared_with` فيه أصحاب الكود |
| `edit_master_core` برقم قومي لشخص تاني | مرفوض + اسم صاحب الرقم |
| تعديل B ما بيلمسش A | ناجح |
| ترقية «نيو» (كود فاضي) | نفس السجل، نفس الشخص، `code_assigned` في التاريخ |
| رفع يحاول يكتب فوق كود موجود | الكود القديم رجع، والـuid اتبنى على الصح |
| تعديل يدوي يغيّر كود موجود | مسموح |
| تحويل حساب مع كود مشترك | مش مرفوض |
| تحويل لحساب الشخص فيه صف بالفعل | مرفوض `person_already_in_account` |
| صف مطابق بالكود بس | `review_code_only` بدون ربط |
| اسم فريد لوحده | مراجعة، مش مطابقة |
| كود + اسم بالظبط | مراجعة (مفيش مطابقة بيهم) |
| رقم قومي 7 أو 13 أو 15 أو 16 رقم | مش هوية، مراجعة |
| رقم قومي 14 رقم | هوية، مطابقة |
| إعادة رفع نفس عملية وارد التأمين | صف واحد يتحدث |
| شخصين بنفس الكود في وارد التأمين | صفين منفصلين |
| عملية جديدة في وارد التأمين | صف واحد + حدث حالة واحد |
| إعادة رفع نفس الحالة | صفر حدث جديد، صف واحد |
| تغيير الحالة | نفس الصف + حدث تاني، والحالة الحالية من آخر حدث |
| صفين لعملية واحدة (شكل الـ310 مجموعة) | الصفوف بتفضل زي ما هي ومترابطة بمعرّف العملية، والعرض بيرجّع صف واحد حالي |
| «مؤمن عليه» / «غير مؤمن» | `insurance_state` = مؤمن / غير مؤمن، والخام زي ما هو |
| «جارى التامين» / «تم التامين» / «تم التجهيز» | `procedure_status` = جاري التأمين / تم التأمين / تم التجهيز |
| «تم التوريد» | `supply_status` = تم التوريد، والفاضي = غير محدد |
| «مناقضه» | `contradiction_reason` = مناقضه، و`has_contradiction` = false لحد التحقق |
| `status` = Active/active/Not Active/not Active/0/فاضي/Salary 9 | نشط / نشط / غير نشط / غير نشط / غير محددة / غير معروف / غير مصنفة، والخام في `status_raw` |
| مناقضة متحققة ثم إعادة رفع بنفس القيمة | العلم والنص بيفضلوا زي ما هما |

---

## 8. خطوات التطبيق على الإنتاج (مكتوبة، **مش منفذة**)

1. **نسخة احتياطية** كاملة من `public` (schema + data) وتوثيق `pg_dump` output.
2. **فحوصات ما قبل التطبيق** (SELECT فقط، 3 استعلامات): تكرار `(person_id, account_id)`، اختلاف `person_uid` عن `persons`، أكتر من رقم قومي حالي لشخص. النتيجة المتوقعة صفر (اتأكدت النهارده)، والمايجريشنز بتفشل لو فيه غير كده.
3. تطبيق بالترتيب: `20261215000001`، `000002`، `000003` (دي اللي فيها قيود، وممكن تحتاج قفل قصير على `employees_master`).
4. `000004`، `000005`، `000006`، `000007` (دوال، بدون قفل بيانات).
4b. `000008` (إعادة بناء `row_key` في وارد التأمين + الفهرس الفريد؛ بتفشل لو هتدمج صفوف، والفحص المسبق بيطبع عدد الصفوف والمفاتيح).
4c. `000009` (معرّف العملية + تاريخ الحالات). دي بتكتب بيانات إضافية: `process_id` لكل الصفوف + حدث حالة أساسي لكل صف (20,003 حدث، مصدره `legacy_backfill`)، وما بتحذفش ولا تدمج أي صف. الفحص المسبق بيطبع عدد الصفوف والمفاصل، وبيفشل لو فيه تكرار (process, status, import) — في الإنتاج صفر.
4d. `000010` (فصل الحالة). بتضيف أعمدة وتملاها من القيم الخام؛ ما بتكتبش على `insurance_status` ولا `status`. التوزيع المتوقع: مؤمن 10,484 / غير مؤمن 186 / تم التأمين 6,006 / جاري التأمين 627 / تم التجهيز 442 / تم التوريد 845 / مناقضة 19 / فاضي 1,394، وحالة النشاط: نشط 135 / غير نشط 715 / غير محددة 244 / غير معروف 2,377 / غير مصنفة 2,811.
5. تشغيل `select * from v_identity_drift;` (لازم يرجّع صفر صفوف).
6. **بعدها بس**: نشر كود التطبيق (البرانش) على Vercel، لأن `smartImportService` بيعتمد على القواعد الجديدة.
7. اختبار رفع تجريبي: ملف فيه موظف «نيو» وكوده، وموظف بكود مكرر، وصف برقم قومي مختلف لنفس الكود. النتيجة المتوقعة: ترقية، وكود مشترك مقبول، وصف مراجعة.
8. **التراجع**: ملفات `.down.sql` للقيود (1، 2، 3)، والدوال بترجع بإعادة تشغيل مايجريشناتها القديمة (مكتوب في رأس كل ملف). التراجع عن 1 بيفشل لو بقى فيه كود مكرر، وده مقصود.

---

## 9. أسئلة ومخاطر مفتوحة

1. **صف بدون رقم قومي 14 رقم** بقى بيروح مراجعة بدل ما يتعمل له موظف جديد، وده يشمل الصفين اللي أرقامهم القومية مش 14 رقم (اتستبعدوا من المطابقة الآلية بقرار المستخدم، مفيش تصحيح تخميني).
2. **وارد التأمين:** الحالة خرجت من المفتاح وبقت أحداث. الصفوف القديمة (310 مجموعات، 620 صف) اترابطت بمعرّف العملية وما اتدمجتش. المتبقي قرار في **عمود الحالة نفسه** (القسم 10).
3. **`lib/duplicatePeople.ts`** هيعتبر الناس اللي بتشارك كود «تكرار». محتاج تعديل ليقارن بالرقم القومي/`person_uid`.
4. **`lib/lookupService.getPersonKey()`** بتجمّع بالكود لما مفيش رقم قومي.
5. **`lib/matchingEngine.ts` و`lib/officialPrintMatchingService.ts`** فيهم مطابقة بالكود كمسار بديل.
6. **2 صفوف** برقم قومي مش 14 رقم في الماستر. ما اتلمسوش. محتاجين تصحيح يدوي من الماستر.
7. **1,061 صف بدون كود**: دول «النيو». الترقية بتملا الكود أول ما ييجي في أي رفع.

---

## 10. فصل عمود الحالة في وارد التأمين (منفذ في المايجريشن 10)

### أ) الـ310 مجموعة: إيه هي بالظبط؟
| السؤال | الجواب من البيانات |
|---|---|
| تغيّرات حالة متتابعة لنفس العملية؟ | **2 مجموعات بس**: «جارى التامين» (بدون رقم تأميني) ثم «تم التامين» (برقم تأميني). الاتنين في نفس اليوم 21/11/2026. |
| تكرار من إعادة استيراد؟ | **308 مجموعات**: نفس العملية، نفس الحالة، الفرق الوحيد الرقم التأميني (اتصحح أو اتضاف). |
| عمليات مستقلة بتشترك في باقي عناصر المفتاح؟ | **صفر دليل**: مفيش مجموعة بتختلف في `crm_number` ولا `supply_method` ولا `note`. |
| الترتيب قابل للاستعادة؟ | **أيوه**: كل مجموعة صفوفها من استيرادين مختلفين، و`created_at` و`import_logs.created_at` بيرتبوهم، والحالة نفسها بتأكد الاتجاه (جارى ← تم). |

### ب) هل ممكن عمليتين مستقلتين لنفس الشخص بنفس (رقم قومي + حساب + نوع استمارة + تاريخ + بداية اشتراك)؟
- مفيش ولا حالة في البيانات: صفر تركيبة (شخص + حساب + نوع استمارة + تاريخ) عندها أكتر من تاريخ بداية اشتراك.
- داخل الـ310 مجموعة، مفيش أي اختلاف في CRM أو طريقة التوريد أو الملاحظة.
- النتيجة: المفتاح كافي للبيانات الحالية. **الخطر النظري الوحيد**: عمليتين من نفس النوع لنفس الشخص بدون `form_type` ولا `record_date` ولا `subscription_start_date` (دول 40% من الصفوف ناقصة عندها التواريخ). لو عايز ضمانة قوية، المرجع الطبيعي هو **رقم الـCRM**، بس موجود في 758 صف بس (3.8%)، فمينفعش يكون جزء إلزامي. القرار للمستخدم.

### ج) العمود الواحد بيخلط 4 حاجات (20,003 صف)

| القيمة الحالية | العدد | البُعد الحقيقي | اللي محتاج فصل |
|---|---|---|---|
| مؤمن عليه | 10,484 | الحالة التأمينية | عمود `insurance_state` |
| غير مؤمن | 186 | الحالة التأمينية | نفس العمود |
| جارى التامين | 627 | حالة الإجراء | عمود `procedure_state` |
| تم التامين | 6,006 | حالة الإجراء | نفس العمود |
| تم التجهيز | 442 | حالة التوريد | عمود `supply_state` |
| تم التوريد | 845 | حالة التوريد | نفس العمود |
| مناقضه | 19 | مش حالة، دي علامة مشكلة | علم/جدول المناقضات |
| (فاضي) | 1,394 | غير مسجل | يتسجل كـ«غير مسجل» مش فاضي |

يعني: **3 أعمدة حالة + علم مناقضة**، وكل واحد ليه تاريخ أحداثه. الأحداث الحالية (`incoming_status_events`) بتسجل القيمة الخام، فأي فصل مستقبلي يقدر يتحوّل من نفس الأحداث من غير فقد تاريخ.

**وملاحظة على عمود `status` كمان** (منفصل عن `insurance_status`): فيه 6 قيم بتخلط حالة النشاط بكود مرتب: `Salary 9` (2,811)، فاضي (2,377)، `Not Active` (644)، `0` (244)، `active` (135)، `not Active` (71). ده كمان محتاج فصل (حالة نشاط + كود مرتب/درجة).

**`supply_method`** فيه قيم زي «سيستم التأمينات الاجتماعية» (6,740)، «عجوزه» (524)، «هرم» (182)، «توكن» (151)، «علاء» (115)، «مكتب الهرم» (19): دي طريقة توريد فعلاً، بس «توكن» و«علاء» شكلهم قناة/شخص مش طريقة، محتاجين تأكيد من المستخدم.

### د) اللي اتنفذ في المايجريشن 10
- الأعمدة المضافة: `insurance_state`، `procedure_status`، `supply_status`، `has_contradiction`، `contradiction_reason`، `status_raw`، `activity_state`، مع قيود CHECK على القيم المسموحة.
- **اسم عمود الحالة التأمينية `insurance_state` مش `insurance_status`**: لأن `insurance_status` هو العمود الخام اللي لازم يفضل زي ما جاله من الشيت. لو سميناه بنفس الاسم كنا هنكتب فوق القيم الخام، وده اللي منعته.
- القيم الخام ما اتلمستش: `insurance_status` و`status` ما دخلوش في أي SET، والـtrigger بيقرا منهم بس.
- «مناقضه»: بتتحفظ كنص في `contradiction_reason`، و`has_contradiction` بيفضل false لحد ما حد يتحقق. لو الخام ما اتغيرش، إعادة الرفع ما بتصفّرش التحقق.
- رقم CRM: مرجع اختياري بيظهر في `v_incoming_current_status` باسم `crm_reference`، ومش جزء من مفتاح العملية، واختلافه ما بيتحسبش تعارض.
- `supply_method` ما اتلمسش: «توكن» و«علاء» زي ما هم.
- القراءة الجديدة: `v_incoming_current_status` بترجّع `raw_insurance_status` + الثلاث أعمدة + حالة النشاط + المناقضة + مرجع CRM، و`lookupService` بيعرض `insurance_state` ويحط الخام جنبه في `insurance_status_raw`.
