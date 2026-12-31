import ImportBatchReview from './ImportBatchReview';
import { isReadOnlyRebuildEnvironment } from '@/lib/rebuild/runtimePolicy';

export const metadata = {
  title: 'مراجعة دفعة الاستيراد | إعادة البناء',
  description: 'مراجعة صفوف المصدر ونتائج ربط هوية الموظف قبل الاعتماد.',
};

export default async function ImportBatchReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const readOnly = isReadOnlyRebuildEnvironment();
  return <ImportBatchReview batchId={id} readOnly={readOnly} />;
}
