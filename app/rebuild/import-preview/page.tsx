import Link from 'next/link';
import ImportPreviewWorkspace from './ImportPreviewWorkspace';
import { isReadOnlyRebuildEnvironment } from '@/lib/rebuild/runtimePolicy';

export const metadata = {
  title: 'معاينة استيراد المصادر | إعادة البناء',
  description: 'فحص ملفات Excel وCSV محليًا قبل اعتماد الاستيراد.',
};

export default function RebuildImportPreviewPage() {
  const readOnly = isReadOnlyRebuildEnvironment();
  return (
    <>
      <div dir="rtl" className="mx-auto flex max-w-7xl justify-end px-4 pt-5 md:px-8">
        <Link href="/rebuild/sources" className="rounded-lg border border-white/15 px-3 py-2 text-sm font-bold text-slate-200 hover:bg-white/5">
          متابعة كل المصادر وسجل الاستيراد
        </Link>
      </div>
      <ImportPreviewWorkspace readOnly={readOnly} />
    </>
  );
}
