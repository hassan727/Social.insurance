import ImportPreviewWorkspace from './ImportPreviewWorkspace';

export const metadata = {
  title: 'معاينة استيراد المصادر | إعادة البناء',
  description: 'فحص ملفات Excel وCSV محليًا قبل اعتماد الاستيراد.',
};

export default function RebuildImportPreviewPage() {
  const readOnly = process.env.VERCEL_ENV === 'preview' || process.env.PREVIEW_READ_ONLY === '1';
  return <ImportPreviewWorkspace readOnly={readOnly} />;
}
