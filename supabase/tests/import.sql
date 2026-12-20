-- Onboarding import from spreadsheets (public.import_records).
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
set role authenticated;
:as_sam \g /dev/null
select test.fails('a manager can''t import', format('select public.import_records(%L, %L, %L, %L)', :'co', 'people', '[{"row":2,"full_name":"X","email":"x@y.co"}]', 'f.xlsx'), 'Only an admin');
:as_admin \g /dev/null
select public.import_records(:'co', 'people', '[{"row":2,"full_name":"Pat Ng","email":"PAT@kestrel.test","roles":["technician"],"employee_no":"E7"},
  {"row":3,"full_name":"Jordan again","email":"tech@demo.fieldtrace"},{"row":4,"full_name":"Lou Reid","email":"lou@kestrel.test","roles":["reviewer","technician"]}]', 'Staff list.xlsx') as r \gset
select test.ok('people: 2 added, the existing one skipped', (:'r'::jsonb->>'created')::int = 2 and (:'r'::jsonb->>'skipped')::int = 1);
select test.ok('emails stored lower case, roles kept', exists (select 1 from public.company_members where invite_email = 'pat@kestrel.test' and employee_no = 'E7')
  and (select roles from public.company_members where invite_email = 'lou@kestrel.test') = '{reviewer,technician}');
reset role;
select test.ok('audit trail says where it came from', exists (select 1 from audit.log where table_name = 'company_members' and reason = 'Imported from Staff list.xlsx'));
set role authenticated;
:as_admin \g /dev/null
select test.fails('all or nothing: a bad row stops the lot, with its row number',
  format('select public.import_records(%L, %L, %L, %L)', :'co', 'qualifications', '[{"row":2,"email":"pat@kestrel.test","method":"UT","level":2},{"row":3,"email":"nobody@x.co","method":"MT","level":2}]', 'q.xlsx'), 'Row 3: no person with email');
select test.ok('…and nothing from that file was added', not exists (select 1 from public.qualifications q join public.company_members m on m.id = q.member_id where m.invite_email = 'pat@kestrel.test'));
select public.import_records(:'co', 'qualifications', '[{"row":2,"email":"pat@kestrel.test","method":"UT","level":2,"cert_number":"A1","expires_on":"2029-02-28"},{"row":3,"email":"pat@kestrel.test","method":"mt","level":1}]', 'q.xlsx') as r \gset
select test.ok('certificates added, scheme defaults to ISO 9712', (:'r'::jsonb->>'created')::int = 2
  and (select scheme from public.qualifications q join public.company_members m on m.id = q.member_id where m.invite_email = 'pat@kestrel.test' and method_code = 'UT') = 'ISO 9712');
select public.import_records(:'co', 'qualifications', '[{"row":2,"email":"pat@kestrel.test","method":"UT","level":2,"cert_number":"A1"}]', 'q.xlsx') as r \gset
select test.ok('importing the same certificate again skips it', (:'r'::jsonb->>'skipped')::int = 1);
select test.fails('unknown method refused', format('select public.import_records(%L, %L, %L, %L)', :'co', 'qualifications', '[{"row":5,"email":"pat@kestrel.test","method":"XX","level":2}]', 'q'), 'Row 5: unknown method');
select public.import_records(:'co', 'eye_tests', '[{"row":2,"email":"pat@kestrel.test","tested_on":"2026-07-15","examiner":"Perth Eye Care","colour_pass":true}]', 'e') as r \gset
select test.ok('eye test expiry defaults to 12 months', (select expires_on from public.eye_tests e join public.company_members m on m.id = e.member_id where m.invite_email = 'pat@kestrel.test') = '2027-07-15');
select public.import_records(:'co', 'clients', '[{"row":2,"client":"Kwinana Fuels","site":"Tank farm","requires_voc":true},{"row":3,"client":"kwinana fuels","site":"Wharf"},{"row":4,"client":"Westbay Alumina","site":"Port"}]', 'c') as r \gset
select test.ok('clients: one new, existing matched by name; 3 sites added', (:'r'::jsonb->>'created')::int = 1 and (:'r'::jsonb->>'skipped')::int = 2 and (:'r'::jsonb->>'extra')::int = 3);
select public.import_records(:'co', 'vocs', '[{"row":2,"email":"pat@kestrel.test","method":"UT","client":"Kwinana Fuels","site":"Wharf","assessed_by":"Sam Patel","assessed_on":"2026-06-01"}]', 'v') as r \gset
select test.ok('VoC matched to client and site', (select s.name from public.vocs v join public.sites s on s.id = v.site_id join public.company_members m on m.id = v.member_id where m.invite_email = 'pat@kestrel.test') = 'Wharf');
select test.fails('VoC for a client that isn''t there', format('select public.import_records(%L, %L, %L, %L)', :'co', 'vocs', '[{"row":2,"email":"pat@kestrel.test","method":"UT","client":"Nope Ltd","assessed_by":"S","assessed_on":"2026-06-01"}]', 'v'), 'import clients first');
select public.import_records(:'co', 'equipment', '[{"row":2,"category":"Thickness gauge","make":"Olympus","model":"38DL","serial_no":"X99","methods":["UT"],"calibrated_on":"2026-02-10","due_on":"2027-02-10","provider":"UCal","cert_number":"C1"}]', 'eq') as r \gset
select test.ok('equipment added with its calibration', (:'r'::jsonb->>'created')::int = 1 and (:'r'::jsonb->>'extra')::int = 1
  and (select c.due_on from public.calibrations c join public.equipment e on e.id = c.equipment_id where e.serial_no = 'X99') = '2027-02-10');
select public.import_records(:'co', 'consumables', '[{"row":2,"product":"SKL-SP2","batch_no":"24K031","methods":["PT"],"expires_on":"2027-11-30"}]', 'cons') as r \gset
select test.ok('consumable batch added', (:'r'::jsonb->>'created')::int = 1);
reset role;
update public.company_modules set active = false where company_id = :'co' and module_key = 'equipment';
set role authenticated;
:as_admin \g /dev/null
select test.fails('equipment needs the Equipment module', format('select public.import_records(%L, %L, %L, %L)', :'co', 'equipment', '[{"row":2,"category":"Yoke","serial_no":"Y1"}]', 'eq'), 'isn''t in your licence');

select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('import: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
