-- Photos and attachments: worksheet photos lock with the results, scans on records, report snapshot, edit log.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as job from public.jobs where title like 'Digester 3%' \gset
select id as crane from public.jobs where title like 'Crane beam%' \gset
select id as item from public.job_pack_items where job_id = :'job' order by seq limit 1 \gset
select id as tg5 from public.equipment where serial_no = 'TG5-40912' \gset
select id as qual from public.qualifications where cert_number = 'AU-2-3301' \gset
\set h1 '''aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'''
\set h2 '''bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'''
set role authenticated;

:as_casey \g /dev/null
select public.start_worksheet(:'item') as ws \gset
update public.worksheets set content = content || '{"temperature":"24","couplant":"Gel","probe":"5 MHz dual","cal_block":"Step wedge","cal_check":"OK / OK"}' where id = :'ws';
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (:'co', :'ws', 1, '{"location":"A1","value":"12.1"}') returning id as row1 \gset
insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) values (:'co', :'ws', :'tg5');
insert into public.attachments (company_id, worksheet_id, row_id, path, file_name, mime, size_bytes, sha256, caption)
  values (:'co', :'ws', :'row1', :'co' || '/ws/' || :'ws' || '/p1.jpg', 'IMG_0001.jpg', 'image/jpeg', 182000, :h1, 'A1 — general view') returning id as p1 \gset
insert into public.attachments (company_id, worksheet_id, path, file_name, mime, size_bytes, sha256, caption, in_report)
  values (:'co', :'ws', :'co' || '/ws/' || :'ws' || '/p2.jpg', 'IMG_0002.jpg', 'image/jpeg', 90000, :h2, 'Access scaffold', false);
select test.ok('uploader recorded', (select uploaded_by = (select id from public.company_members where invite_email = 'casey@demo.fieldtrace') from public.attachments where id = :'p1'));
select test.fails('path must be under the company folder', format($$insert into public.attachments (company_id, worksheet_id, path, file_name, mime, size_bytes, sha256) values (%L, %L, 'other/x.jpg', 'x.jpg', 'image/jpeg', 1, %L)$$, :'co', :'ws', repeat('c', 64)), 'check');
select test.fails('file details cannot be swapped', format($$update public.attachments set sha256 = %L where id = %L$$, repeat('d', 64), :'p1'), 'can''t be changed');
update public.attachments set caption = 'A1 — general view, looking north' where id = :'p1';
select public.complete_worksheet(:'ws') \g /dev/null
select test.fails('photos lock with submitted results', format($$update public.attachments set caption = 'x' where id = %L$$, :'p1'), 'locked');
select test.fails('no new photos on locked results', format($$insert into public.attachments (company_id, worksheet_id, path, file_name, mime, size_bytes, sha256) values (%L, %L, %L, 'x.jpg', 'image/jpeg', 1, %L)$$, :'co', :'ws', :'co' || '/ws/x.jpg', repeat('e', 64)), 'locked');

-- Report snapshot carries the report photos only
insert into public.reports (company_id, job_id, title) values (:'co', :'job', 'Digester 3 — UT') returning id as rep \gset
insert into public.report_sections (company_id, report_id, worksheet_id, seq) values (:'co', :'rep', :'ws', 1);
select test.ok('snapshot: report photos with caption, row and hash; excluded photo left out',
  (select jsonb_array_length(s->'sections'->0->'photos') = 1
      and s->'sections'->0->'photos'->0->>'caption' = 'A1 — general view, looking north'
      and s->'sections'->0->'photos'->0->>'row' = '1' and s->'sections'->0->'photos'->0->>'item' = 'A1'
      and s->'sections'->0->'photos'->0->>'sha256' = :h1
     from (select ft.report_snapshot(:'rep') as s) x));

-- Raw data revision: removing a photo is logged under Rev 1
select public.reopen_worksheet(:'ws', 'Wrong photo on A1') \g /dev/null
select test.fails('removing a photo needs a reason', format($$update public.attachments set voided_at = now() where id = %L$$, :'p1'), 'reason');
update public.attachments set voided_at = now(), void_reason = 'Wrong photo' where id = :'p1';
select test.ok('edit log shows photos, before submission and in Rev 1',
  exists (select 1 from public.worksheet_log(:'ws') where table_name = 'attachments' and action = 'INSERT' and phase = 'Before submission')
  and exists (select 1 from public.worksheet_log(:'ws') where table_name = 'attachments' and action = 'VOID' and phase = 'Rev 1'));

-- Not on the job: no photos
:as_jordan \g /dev/null
select test.fails('only the job team adds results photos', format($$insert into public.attachments (company_id, worksheet_id, path, file_name, mime, size_bytes, sha256) values (%L, %L, %L, 'x.jpg', 'image/jpeg', 1, %L)$$, :'co', :'ws', :'co' || '/ws/y.jpg', repeat('f', 64)), 'row-level security');

-- Scans on records
select test.fails('technicians cannot attach certificate scans', format($$insert into public.attachments (company_id, record_table, record_id, path, file_name, mime, size_bytes, sha256) values (%L, 'qualifications', %L, %L, 'cert.pdf', 'application/pdf', 1, %L)$$, :'co', :'qual', :'co' || '/qualifications/c.pdf', repeat('1', 64)), 'row-level security');
:as_sam \g /dev/null
insert into public.attachments (company_id, record_table, record_id, path, file_name, mime, size_bytes, sha256)
  values (:'co', 'qualifications', :'qual', :'co' || '/qualifications/' || :'qual' || '/cert.pdf', 'AU-2-3301.pdf', 'application/pdf', 400000, repeat('2', 64));
select test.ok('certificate scan attached', exists (select 1 from public.attachments where record_id = :'qual' and file_name = 'AU-2-3301.pdf'));
select test.fails('record must exist in the company', format($$insert into public.attachments (company_id, record_table, record_id, path, file_name, mime, size_bytes, sha256) values (%L, 'calibrations', %L, %L, 'c.pdf', 'application/pdf', 1, %L)$$, :'co', gen_random_uuid(), :'co' || '/calibrations/z.pdf', repeat('3', 64)), 'another company');
select test.ok('audited', (select count(*) >= 5 from public.audit_entries where table_name = 'attachments'));
select test.ok('audit chain intact', (select ok from public.verify_audit_chain(:'co')));

reset role;
select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('attachments: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
