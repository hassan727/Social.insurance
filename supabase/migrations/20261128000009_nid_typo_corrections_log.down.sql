-- Reversal: restore old NIDs from the log, then drop it.
UPDATE public.monthly_payroll_records t SET national_id = c.old_nid FROM public.nid_typo_corrections c WHERE c.src_table='monthly_payroll_records' AND c.row_id=t.id;
UPDATE public.monthly_insurance_records t SET national_id = c.old_nid FROM public.nid_typo_corrections c WHERE c.src_table='monthly_insurance_records' AND c.row_id=t.id;
UPDATE public.incoming_insurance_records t SET national_id = c.old_nid FROM public.nid_typo_corrections c WHERE c.src_table='incoming_insurance_records' AND c.row_id=t.id;
UPDATE public.resignation_records t SET national_id = c.old_nid FROM public.nid_typo_corrections c WHERE c.src_table='resignation_records' AND c.row_id=t.id;
DROP TABLE public.nid_typo_corrections;
