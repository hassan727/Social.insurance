-- Audit table for corrections of a mistyped national ID in source rows.
-- A correction is allowed only with written evidence (the correct ID appears
-- in the master sheets; the wrong one appears only in the source row).
CREATE TABLE IF NOT EXISTS public.nid_typo_corrections (
  id          bigserial PRIMARY KEY,
  src_table   text NOT NULL,
  row_id      uuid NOT NULL,
  old_nid     text NOT NULL,
  new_nid     text NOT NULL,
  evidence    text NOT NULL,
  confirmed_by text NOT NULL,
  corrected_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.nid_typo_corrections ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service role only" ON public.nid_typo_corrections TO service_role USING (true) WITH CHECK (true);
