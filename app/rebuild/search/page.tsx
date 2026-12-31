import RebuildSearchWorkspace from './RebuildSearchWorkspace';
import { isReadOnlyRebuildEnvironment } from '@/lib/rebuild/runtimePolicy';

export const metadata = {
  title: 'بحث الموظفين | إعادة البناء',
  description: 'بحث دقيق بالرقم القومي أو الشركة والكود داخل قاعدة البيانات الجديدة.',
};

export default function RebuildSearchPage() {
  return <RebuildSearchWorkspace readOnly={isReadOnlyRebuildEnvironment()} />;
}
