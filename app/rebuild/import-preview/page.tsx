import ImportPreviewWorkspace from './ImportPreviewWorkspace';
import { isReadOnlyRebuildEnvironment } from '@/lib/rebuild/runtimePolicy';

export const metadata = {
  title: 'معاينة استيراد المصادر | إعادة البناء',
  description: 'فحص ملفات Excel وCSV محليًا قبل اعتماد الاستيراد.',
};

export default function RebuildImportPreviewPage() {
  const readOnly = isReadOnlyRebuildEnvironment();
  return <ImportPreviewWorkspace readOnly={readOnly} />;
}
