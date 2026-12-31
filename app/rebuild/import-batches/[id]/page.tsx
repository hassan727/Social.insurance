import ImportBatchReview from './ImportBatchReview';

export const metadata = {
  title: 'مراجعة دفعة الاستيراد | إعادة البناء',
  description: 'مراجعة صفوف المصدر ونتائج ربط هوية الموظف قبل الاعتماد.',
};

export default async function ImportBatchReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ImportBatchReview batchId={id} />;
}
