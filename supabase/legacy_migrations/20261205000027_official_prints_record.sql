-- The official labour print is a record, not a constant: the file and the date
-- printed on it. Every rule that needs the print's as-of date reads this row.
create table if not exists official_prints (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  print_date date not null,
  imported_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table official_prints enable row level security;

insert into official_prints (file_name, print_date, imported_at, notes)
select 'المؤسسه العربيه للتوريدات.xlsx', date '2026-09-22', timestamptz '2026-11-21 02:28:12+00',
       'برنت العمالة الرسمي المستورد — تاريخ البرنت هو تاريخه الذاتي'
where not exists (select 1 from official_prints);
