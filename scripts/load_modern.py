"""Corrected Modern (account 2) loader for payroll and insurance sheets.

What changed against the first load:
  * no person matching inside the loader at all. person_id is written empty and the
    database links it: account first, then national id, then employee code
    (public.link_source_person_ids -> public.relink_monthly_rows). One rule, one place.
  * duplicate employee codes inside a file are no longer dropped. Every row is kept and
    flagged in raw_data as _dup_code=1 (with _dup_of naming the first row of the group),
    so the sheet's own duplicates stay visible instead of disappearing.
  * nothing else changes: same files, same sheets, same months, same raw_data keys.

Run:  python3 load_modern.py            # dry run, prints the summary and writes the CSVs
      psql -f load.sql                  # the insert itself (unchanged)
"""
import collections
import csv
import json
import re

import openpyxl
import warnings

warnings.simplefilter('ignore')

# The file/sheet/month spec of the first load, unchanged.
INS = [('f1.xlsx', None, 1), ('f14.xlsx', 'فبراير 2026', 2), ('f14.xlsx', 'مارس2026', 3),
       ('f14.xlsx', 'ابريل 2026', 4), ('f14.xlsx', 'مايو 2026', 5), ('f9.xlsx', None, 6),
       ('f11.xlsx', None, 8)]
PAY = [('s101.xlsx', 'مرتب  يناير  2026', 1), ('s102.xlsx', 'مرتب شهر مارس 2026', 3),
       ('s105.xlsx', 'Sheet1', 4), ('s107.xlsx', 'يونيو 2026', 6), ('s111.xlsx', 'مرتب يوليو 2026', 7)]

NID = re.compile(r'^\d{14}$')


def hdr(h, *keys):
    for j, c in enumerate(h):
        c = re.sub(r'\s+', ' ', str(c or '')).strip()
        if any(c.startswith(k) for k in keys):
            return j
    return None


def build(kind, spec, path):
    w = csv.writer(open(path, 'w', newline='', encoding='utf-8'))
    tot = collections.Counter()
    dups = collections.Counter()
    for f, sh, m in spec:
        wb = openpyxl.load_workbook('/downloads/' + f, read_only=True, data_only=True)
        ws = wb[sh] if sh else wb.worksheets[0]
        rows = list(ws.iter_rows(values_only=True))
        h = [re.sub(r'\s+', ' ', str(c or '')).strip() for c in rows[0]]
        ic = hdr(h, 'رقم الاداء')
        nc = hdr(h, 'الرقم القومى', 'الرقم القومي')
        nm = hdr(h, 'الاسم')
        jc = hdr(h, 'الوظيفة')
        rc = hdr(h, 'موقع العمل', 'الموقع')
        insn = hdr(h, 'الرقم التأمينى', 'الرقم التأميني')

        seen = {}          # code -> source row of the first row carrying it
        sr = 0
        for r in rows[1:]:
            sr += 1
            g = lambda j: (str(r[j]).strip() if j is not None and r[j] is not None and str(r[j]).strip() != '' else '')
            code = g(ic)
            if not code:
                continue
            nid = g(nc)
            raw = {h[j] or f'col{j}': (str(v) if v is not None else '') for j, v in enumerate(r) if v is not None}
            raw['_load'] = 'modern-2026-12-05'
            raw['_file'] = f
            raw['_sheet'] = sh or ''
            if code in seen:
                # kept, never dropped: the sheet itself repeats this code
                raw['_dup_code'] = '1'
                raw['_dup_of'] = str(seen[code])
                dups[m] += 1
            else:
                seen[code] = sr

            row = [2, 2026, m, code, nid, g(nm), g(jc), g(rc), '', sr, json.dumps(raw, ensure_ascii=False)]
            if kind == 'ins':
                row.insert(5, g(insn))
            w.writerow(row)
            tot[m] += 1
    print(kind, 'rows per month', dict(sorted(tot.items())), 'total', sum(tot.values()))
    if dups:
        print(kind, 'duplicate codes kept and flagged', dict(sorted(dups.items())), 'total', sum(dups.values()))
    else:
        print(kind, 'duplicate codes kept and flagged: none')
    return tot, dups


if __name__ == '__main__':
    build('ins', INS, '/tmp/loader/ins.csv')
    build('pay', PAY, '/tmp/loader/pay.csv')
    print('person_id is left empty on purpose: the database links it by account + national id, then account + code')
