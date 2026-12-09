import { loadActivityContext, loadActivityContextForPerson, computeActivity } from '@/lib/activityStatus';
import { supabaseService } from '@/lib/supabaseServer';
const IDS = ['490b6aaf-6eba-47e9-a3c7-fe3d3d608f4f'];
(async () => {
  const full = await loadActivityContext();
  const { data } = await supabaseService.from('employees_master').select('*').in('id', IDS);
  for (const row of data ?? []) {
    const a = computeActivity(row as any, full);
    const b = computeActivity(row as any, await loadActivityContextForPerson({
      national_id: (row as any).national_id, employee_code: (row as any).employee_code,
      employee_name: (row as any).employee_name, company_account: (row as any).company_account,
    } as any));
    console.log((row as any).employee_name, '| table-wide:', a.state, a.months.length, '| per-person:', b.state, b.months.length,
      '| same:', JSON.stringify(a.months) === JSON.stringify(b.months) && a.state === b.state);
  }
})();
