import { getEmployeeFullDetails } from '@/lib/lookupService';
(async () => {
  for (const nid of process.argv.slice(2)) {
    const d: any = await getEmployeeFullDetails({ national_id: nid });
    console.log(JSON.stringify({ nid, code: d?.identifiers?.employee_code ?? null, source: d?.identifiers?.employee_code_source ?? null }));
  }
  process.exit(0);
})();
