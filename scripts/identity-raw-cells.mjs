// What the RAW sheet cells would have become — READ ONLY (GET only).
//
// The exact store keeps every cell as the sheet displays it. This walks those
// cells and answers: how many national-id-looking cells carry a value whose
// precision is already lost (scientific with fewer than 14 significant digits),
// which the deployed cleanNationalId turned into fourteen invented digits.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { readNationalId } = require('/tmp/build/identity/nidFormat.js');
const { checkNationalId } = require('/tmp/build/nationalId.js');

const KEY = readFileSync('/home/sandbox/.vault/supabase-service-role-key-fafce2/password', 'utf8').trim();
const BASE = 'https://cwahfoeehmlppifffapx.supabase.co/rest/v1/';
const HEADERS = { apikey: KEY, Authorization: `Bearer ${KEY}` };

function cleanNationalId(val) {
  if (val === null || val === undefined || val === '') return null;
  let str = '';
  if (typeof val === 'number') {
    str = BigInt(Math.round(val)).toString();
  } else {
    str = String(val).trim();
    str = str.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    if (/^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/.test(str)) {
      try {
        const num = Number(str);
        if (!isNaN(num)) str = BigInt(Math.round(num)).toString();
      } catch { /* noop */ }
    }
  }
  if (/^\d+\.0+$/.test(str)) str = str.slice(0, str.indexOf('.'));
  if (!/^\d[\d\s-]*$/.test(str)) return null;
  const digits = str.replace(/[\s-]/g, '');
  return digits.length >= 7 ? digits : null;
}

const out = { rows: 0, cells: 0, idLike: 0, acceptedBefore: 0, acceptedAfter: 0, invented: 0, scientificCells: 0, bySheet: {}, samples: [] };
const size = 1000;
for (let from = 0; ; from += size) {
  const url = `${BASE}sheet_data?select=id,row_data,sheet_id&order=id.asc`;
  const res = await fetch(url, { headers: { ...HEADERS, Range: `${from}-${from + size - 1}` } });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`);
  const rows = await res.json();
  for (const row of rows) {
    out.rows++;
    const data = row.row_data || {};
    for (const value of Object.values(data)) {
      if (value === null || value === undefined || value === '') continue;
      const text = String(value).trim();
      if (!/^\d[\d\s.\-+eE]*$/.test(text)) continue;
      const before = cleanNationalId(value);
      if (!before || before.length !== 14) continue;
      out.cells++;
      const read = readNationalId(value);
      const afterOk = !!read.digits && checkNationalId(read.digits).ok;
      if (afterOk) { out.acceptedBefore++; out.acceptedAfter++; continue; }
      out.acceptedBefore++;
      if (!read.digits) {
        out.invented++;
        if (/[eE][+-]?\d+/.test(text)) out.scientificCells++;
        const sheet = row.sheet_id || 'unknown';
        out.bySheet[sheet] = (out.bySheet[sheet] || 0) + 1;
        if (out.samples.length < 5) out.samples.push({ written: text.slice(0, 20), inventedAs: before, issue: read.issue });
      }
    }
  }
  if (rows.length < size) break;
  if (out.rows > 120000) break;
}
console.log(JSON.stringify(out, null, 2));
