-- حالة صريحة لعملية الاستيراد، عشان انقطاع التنفيذ ما يبانش كعملية مكتملة.
-- (DeepSeek, تقييم a2085df، البند ٤ / اختبار ١١.)
ALTER TABLE public.import_logs ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending'
  CHECK (status IN ('pending', 'running', 'completed', 'failed', 'partial', 'stopped'));
