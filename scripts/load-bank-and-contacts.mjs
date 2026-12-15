#!/usr/bin/env node
// Load «Bank ACC.» and the phone/address values from the gas and modern sheets
// into public.bank_accounts and public.employee_contacts (Hassan, 2026-12-15).
//
// Read-only unless --apply. The payload is produced from the sheets by
// tools google-sheets read-range and handed in as JSON:
//   { bank: [ { national_id, employee_code, employee_name, saib, cib, adib,
//               dopay, transfer_bank, source, note, raw_data } ],
//     contacts: [ { national_id, employee_code, employee_name, kind, value,
//                   source_sheet, source_column, raw_data } ] }
//
// Idempotent: bank upserts on national_id, contacts upsert on
// (national_id, kind, source_sheet, source_column, value). Running it twice
// changes nothing the second time and never deletes a row.
//
// It writes to these two tables only. No other table is read or written.
import { writeFileSync, existsSync, readFileSync } from 'node:fs';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  process.exit(2);
}
const apply = process.argv.includes('--apply');
const fileArg = process.argv.indexOf('--file');
const file = fileArg > -1 ? process.argv[fileArg + 1] : '/tmp/payload.json';
if (!existsSync(file)) {
  console.error(`payload not found: ${file}`);
  process.exit(2);
}
const payload = JSON.parse(readFileSync(file, 'utf8'));
const bank = payload.bank || [];
const contacts = payload.contacts || [];
const LOG = process.env.LOAD_LOG || '/tmp/load-bank-contacts.json';
const LOCK = LOG + '.lock';
if (apply && existsSync(LOCK)) {
  console.error(`refusing to run again: ${LOCK} exists`);
  process.exit(3);
}

const headers = {
  apikey: key,
  Authorization: `Bearer ${key}`,
  'Content-Type': 'application/json',
};

const summarise = (rows, kind) => {
  const people = new Set(rows.map((r) => r.national_id).filter(Boolean));
  return { rows: rows.length, people: people.size, kind };
};

async function upsert(table, onConflict, rows, batch = 500) {
  let sent = 0;
  const failures = [];
  for (let i = 0; i < rows.length; i += batch) {
    const slice = rows.slice(i, i + batch);
    const r = await fetch(`${url}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(slice),
    });
    if (!r.ok) {
      failures.push({ batch_start: i, status: r.status, body: (await r.text()).slice(0, 400) });
      break;
    }
    sent += slice.length;
    if (sent % 2000 === 0) console.log(`  ${table}: ${sent}/${rows.length}`);
  }
  return { sent, failures };
}

const bankPhones = summarise(bank, 'bank');
const phoneRows = contacts.filter((c) => c.kind === 'phone');
const addressRows = contacts.filter((c) => c.kind === 'address');
console.log('payload:', JSON.stringify({
  bank: bankPhones,
  phones: summarise(phoneRows, 'phone'),
  addresses: summarise(addressRows, 'address'),
  contact_rows: contacts.length,
}));

if (!apply) {
  console.log('dry run — nothing written. Pass --apply to load.');
  process.exit(0);
}

writeFileSync(LOCK, new Date().toISOString());
const started = new Date().toISOString();
const bankRes = await upsert('bank_accounts', 'national_id', bank);
const contactRes = await upsert(
  'employee_contacts',
  'national_id,kind,source_sheet,source_column,value',
  contacts
);

const log = {
  started,
  finished: new Date().toISOString(),
  bank: { expected: bank.length, sent: bankRes.sent, failures: bankRes.failures },
  contacts: { expected: contacts.length, sent: contactRes.sent, failures: contactRes.failures },
};
writeFileSync(LOG, JSON.stringify(log, null, 2));
console.log(JSON.stringify(log, null, 2));
if (bankRes.failures.length || contactRes.failures.length) process.exit(1);
