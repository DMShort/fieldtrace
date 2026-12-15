-- Offline timer (device time), demo reset, vendor console, sales enquiries.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d5', 'david.short60@outlook.com');
\set as_vendor 'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000d5","email":"david.short60@outlook.com","role":"authenticated"}'', false)'
\set as_casey_e 'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a4","email":"casey@demo.fieldtrace","role":"authenticated"}'', false)'
select id as job from public.jobs where title like 'Digester 3%' \gset
select id as casey from public.company_members where invite_email = 'casey@demo.fieldtrace' \gset

-- Timer with device time ---------------------------------------------------------------------------
set role authenticated;
:as_casey_e;
select public.start_activity_at('travel', :'job', null, now() - interval '3 hours');
select public.start_activity_at('on_site', :'job', null, now() - interval '2 hours');
select test.ok('device-time start closes the previous entry at that time',
  (select ended_at from public.time_entries where member_id = :'casey' and activity = 'travel' and voided_at is null order by started_at desc limit 1)
   = (select started_at from public.time_entries where member_id = :'casey' and activity = 'on_site' and ended_at is null));
select test.fails('tap earlier than the running timer refused', $$select public.stop_activity_at(now() - interval '5 hours')$$, 'started after this stop');
select test.fails('device clock in the future refused', $$select public.stop_activity_at(now() + interval '2 hours')$$, 'ahead of the real time');
select test.fails('tap older than 14 days refused', $$select public.start_activity_at('admin', null, null, now() - interval '20 days')$$, '14 days');
select public.stop_activity_at(now() - interval '30 minutes');
select test.ok('device-time stop', (select round(extract(epoch from ended_at - started_at) / 60) from public.time_entries
  where member_id = :'casey' and activity = 'on_site' and voided_at is null order by started_at desc limit 1) = 90);
select public.stop_activity_at(now());
select test.ok('stop with nothing running is harmless', true);
select public.start_activity_at('admin', null, null, null) as adm \gset
select test.ok('online start still uses the server clock', (select abs(extract(epoch from started_at - now())) < 5 from public.time_entries where id = :'adm'));
select public.stop_activity_at(null);

-- Vendor ------------------------------------------------------------------------------------------------
select test.ok('technician is not the vendor', not public.am_vendor());
select test.fails('technician cannot list customers', $$select * from public.vendor_companies()$$, 'DS Technical only');
select test.ok('technician cannot read enquiries', (select count(*) from public.sales_enquiries) = 0);
:as_vendor;
select test.ok('vendor recognised by email', public.am_vendor());
select (public.vendor_create_company('Pilbara Inspection Services', 'Ops@PilbaraIS.example', 'Morgan Hale', '{timesheets,commercial}', current_date + 30, 12))->>'admin_member' as newadmin \gset
reset role;
select id as pil from public.companies where name = 'Pilbara Inspection Services' \gset
select test.ok('admin member made with lower-case email', (select invite_email from public.company_members where id = :'newadmin') = 'ops@pilbarais.example');
select test.ok('vendor creates a hosted company with modules, expiry and seats',
  (select count(*) from public.company_modules cm join public.companies c on c.id = cm.company_id
    where c.name = 'Pilbara Inspection Services' and cm.active and cm.seats = 12 and cm.valid_until = current_date + 30) = 3);
set role authenticated;
:as_vendor;
select test.fails('duplicate company name refused', $$select public.vendor_create_company('pilbara inspection services', 'x@y.zz', 'X', '{}', current_date, null)$$, 'already exists');
select test.ok('vendor invite marks and returns the email', public.vendor_mark_invited(:'newadmin') = 'ops@pilbarais.example');
select test.fails('module change needs a reason', format($$select public.vendor_set_module(%L, 'equipment', true, current_date + 365, null, '')$$, :'pil'), 'reason');
select public.vendor_set_module(:'pil', 'equipment', true, current_date + 365, null, 'Added equipment module');
select test.ok('vendor switches a module on', ft.has_module(:'pil', 'equipment'));
select test.ok('vendor list shows customers and the demo', (select count(*) from public.vendor_companies()) = 2
  and (select modules ? 'equipment' from public.vendor_companies() where name = 'Pilbara Inspection Services'));
select test.ok('vendor actions logged', (select count(*) from public.vendor_log) = 3);
insert into public.issued_licences (licence_id, company_name, deployment, modules, valid_until, issued_at, token)
values ('FTL-2026-TEST', 'Goldfields NDT', 'local', '{reports,timesheets}', current_date + 365, current_date, 'FT1.x.y');
select test.ok('vendor registers an issued licence (records who)', (select issued_by from public.issued_licences) = 'david.short60@outlook.com');
:as_casey_e;
select test.ok('others cannot see the licence register', (select count(*) from public.issued_licences) = 0);
select test.fails('others cannot add to the licence register',
  $$insert into public.issued_licences (licence_id, company_name, deployment, modules, valid_until, issued_at, token) values ('X', 'X', 'local', '{}', current_date, current_date, 'x')$$, 'row-level security');
reset role;
select test.ok('module change logged with its reason', exists (select 1 from public.vendor_log where action = 'set_module' and detail->>'reason' = 'Added equipment module'));

-- Enquiries (anyone) ----------------------------------------------------------------------------------------
grant usage on schema test to anon; grant all on test.results to anon; grant usage on sequence test.results_n_seq to anon; grant execute on all functions in schema test to anon;
set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
select public.submit_enquiry('Lee T', 'Kwinana NDT', 'Lee@KwinanaNDT.example', '0400 000 000', '6–15', 'hosted', '{timesheets,bogus}', 'Can we see a demo?');
select public.submit_enquiry('Bot', '', 'bot@spam.example', '', '', '', '{}', 'buy now', 'http://spam');
select test.fails('enquiry needs an email', $$select public.submit_enquiry('X', '', 'nope', '', '', '', '{}', '')$$, 'valid email');
select public.submit_enquiry('Lee T', '', 'lee@kwinanandt.example', '', '', '', '{}', 'again');
select public.submit_enquiry('Lee T', '', 'lee@kwinanandt.example', '', '', '', '{}', 'again');
select test.fails('enquiry flood limited', $$select public.submit_enquiry('Lee T', '', 'lee@kwinanandt.example', '', '', '', '{}', 'again')$$, 'already got your message');
select test.fails('anyone cannot read enquiries', 'select count(*) from public.sales_enquiries', 'permission denied');
reset role;
select test.ok('enquiry stored, honeypot dropped, unknown modules removed',
  (select count(*) from public.sales_enquiries) = 3 and (select modules from public.sales_enquiries order by created_at limit 1) = '{timesheets}'
  and not exists (select 1 from public.sales_enquiries where email = 'bot@spam.example'));

-- Demo reset -------------------------------------------------------------------------------------------------
select id as olddemo from public.companies where is_demo \gset
select count(*) as auditbefore from audit.log \gset
select test.fails('ordinary deletes still blocked', 'delete from public.jobs where true', 'cannot be deleted');
select ft.reset_demo() as newdemo \gset
select test.ok('demo rebuilt as a fresh company', :'newdemo'::uuid <> :'olddemo'::uuid and (select count(*) from public.companies where is_demo) = 1);
select test.ok('old demo records gone', (select count(*) from public.jobs where company_id = :'olddemo') = 0
  and (select count(*) from public.time_entries where company_id = :'olddemo') = 0 and (select count(*) from public.company_members where company_id = :'olddemo') = 0);
select test.ok('demo data back (jobs, people, rates)', (select count(*) from public.jobs where company_id = :'newdemo') = 3
  and (select count(*) from public.rate_items where company_id = :'newdemo') = 10);
select test.ok('demo sign-ins relinked', (select count(*) from public.company_members where company_id = :'newdemo' and user_id is not null) = 4);
select test.ok('customer company untouched', (select count(*) from public.company_members m join public.companies c on c.id = m.company_id where c.name = 'Pilbara Inspection Services') = 1);
select test.ok('audit log never deleted (old demo entries kept)', (select count(*) from audit.log where company_id = :'olddemo') > 0 and (select count(*) from audit.log) > :auditbefore);
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
select test.ok('audit chains still verify', not exists (select 1 from audit.verify_chain(:'olddemo')) and not exists (select 1 from audit.verify_chain(:'newdemo')));
select ft.reset_demo();
update public.company_members set user_id = '00000000-0000-0000-0000-0000000000a2' where invite_email = 'manager@demo.fieldtrace' and user_id is null;
set role authenticated;
:as_sam;
select test.fails('demo cannot send invite emails', format('select public.mark_invited(%L)', (select id from public.company_members where invite_email = 'riley@demo.fieldtrace')), 'demo');
reset role;
select test.ok('reset runs again cleanly', (select count(*) from public.companies where is_demo) = 1);

select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('sales: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
