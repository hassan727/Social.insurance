-- Every monthly payroll / monthly insurance row belongs to exactly one account.
-- 1) Rows saved without an account take the account the operator chose for that upload (import_logs.account_id).
-- 2) From now on the database fills a missing account from the upload's own import record, and refuses the row if it still has none.
-- Applies to every account (EG, MG, GASCO, DMC, ...), present and future.

CREATE OR REPLACE FUNCTION public.monthly_row_requires_account() RETURNS trigger
LANGUAGE plpgsql AS $f$
BEGIN
  IF NEW.account_id IS NULL AND NEW.import_id IS NOT NULL THEN
    SELECT l.account_id INTO NEW.account_id FROM public.import_logs l WHERE l.id = NEW.import_id;
  END IF;
  IF NEW.account_id IS NULL THEN
    RAISE EXCEPTION 'الصف الشهري لا يمكن حفظه بدون حساب (الشركة): اختر الحساب قبل الرفع' USING ERRCODE = '23502';
  END IF;
  RETURN NEW;
END
$f$;

UPDATE public.monthly_payroll_records p SET account_id = l.account_id
  FROM public.import_logs l WHERE l.id = p.import_id AND p.account_id IS NULL AND l.account_id IS NOT NULL;
UPDATE public.monthly_insurance_records p SET account_id = l.account_id
  FROM public.import_logs l WHERE l.id = p.import_id AND p.account_id IS NULL AND l.account_id IS NOT NULL;

DO $m$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['monthly_payroll_records','monthly_insurance_records'] LOOP
    IF EXISTS (SELECT 1 FROM public.monthly_payroll_records WHERE account_id IS NULL) OR EXISTS (SELECT 1 FROM public.monthly_insurance_records WHERE account_id IS NULL) THEN
      RAISE EXCEPTION 'stop: monthly rows without an account remain after the fill';
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS aa_require_account ON public.%I', t);
    EXECUTE format('CREATE TRIGGER aa_require_account BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.monthly_row_requires_account()', t);
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', t, t || '_account_required');
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (account_id IS NOT NULL)', t, t || '_account_required');
  END LOOP;
END $m$;
