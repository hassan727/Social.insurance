-- Reversal of 20261128000007: only valid while no person is registered on INT / D05 (run 000006 reversal first if they are).
DELETE FROM public.number_counters WHERE scope IN (SELECT 'ACC:' || id FROM public.company_accounts WHERE account_code IN ('INT','D05'));
DELETE FROM public.company_accounts WHERE account_code IN ('INT','D05')
  AND NOT EXISTS (SELECT 1 FROM public.person_account_numbers n WHERE n.account_id = company_accounts.id);
