-- Migration: 20261128000007_accounts_intern_and_disabled5.sql
-- Two regular accounts (like EG/MG/GASCO/DMC), each with its own master numbers (INT-000001..., D05-000001...):
--   INT = an operation inside المؤسسة العربية (sheet label: Intern / intern)
--   D05 = the 5% disabled-employee workers (sheet label: 0.05 / 005)
-- Display names are PROPOSED and must be confirmed by Hassan before production.
-- ROLLBACK: supabase/reversals/20261128000007_accounts_intern_and_disabled5.reversal.sql
SELECT setval('public.company_accounts_id_seq', (SELECT COALESCE(MAX(id), 1) FROM public.company_accounts));
INSERT INTO public.company_accounts(account_code, account_name, aliases, description) VALUES
 ('INT', 'عملية داخل المؤسسة العربية (Intern)', ARRAY['INT','int','Intern','intern','INTERN'], 'operation inside المؤسسة العربية; display name to be confirmed'),
 ('D05', 'عمالة الـ5% (ذوي الهمم)', ARRAY['D05','d05','0.05','005','0.5','5%'], '5% disabled-employee workers; display name to be confirmed')
ON CONFLICT (account_code) DO NOTHING;
