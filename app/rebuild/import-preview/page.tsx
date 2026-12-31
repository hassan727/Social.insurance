import ImportPreviewWorkspace from './ImportPreviewWorkspace';

export const metadata = {
  title: 'معاينة استيراد المصادر | إعادة البناء',
  description: 'فحص ملفات Excel وCSV محليًا قبل اعتماد الاستيراد.',
};

export default function RebuildImportPreviewPage() {
  return <ImportPreviewWorkspace />;
}
