-- Manager dashboard figures.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select ft.seed_demo_activity(:'co') \g /dev/null
select id as casey from public.company_members where invite_email = 'casey@demo.fieldtrace' \gset
select id as job from public.jobs where title like 'Digester 3%' \gset
set role authenticated;

:as_casey \g /dev/null
select test.fails('technicians can''t open the manager dashboard', format('select public.manager_dashboard(%L)', :'co'), 'admins, managers and office');
:as_sam \g /dev/null
select public.manager_dashboard(:'co') as d \gset
select test.ok('hours this week: per-person totals add up',
  (:'d'::jsonb -> 'hours' ->> 'total')::numeric between (select coalesce(sum((p->>'total')::numeric), 0) - 0.2 from jsonb_array_elements(:'d'::jsonb -> 'hours' -> 'people') p)
                                                    and (select coalesce(sum((p->>'total')::numeric), 0) + 0.2 from jsonb_array_elements(:'d'::jsonb -> 'hours' -> 'people') p), :'d'::jsonb ->> 'hours');
select test.ok('submitted time counted for approval',
  (:'d'::jsonb -> 'hours' ->> 'to_approve')::int = (select count(*) from public.time_entries where status = 'submitted'));
select test.ok('job counts by status', (:'d'::jsonb -> 'jobs' ->> 'in_progress')::int = (select count(*) from public.jobs where status = 'in_progress' and voided_at is null));
select test.ok('managers who can see prices get money figures', (:'d'::jsonb -> 'money') ? 'owing' and (:'d'::jsonb -> 'money' ->> 'quotes_open')::int >= 0);

-- Completed fieldwork shows as waiting for a report
:as_casey \g /dev/null
select public.start_worksheet((select id from public.job_pack_items where job_id = :'job' order by seq limit 1)) as ws \gset
update public.worksheets set content = content || '{"temperature":"24","couplant":"Gel","probe":"5 MHz dual","cal_block":"Step wedge","cal_check":"OK / OK"}' where id = :'ws';
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (:'co', :'ws', 1, '{"location":"A1","value":"12.1"}');
insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) select :'co', :'ws', id from public.equipment where serial_no = 'TG5-40912';
select public.complete_worksheet(:'ws') \g /dev/null
:as_sam \g /dev/null
select public.manager_dashboard(:'co') as d \gset
select test.ok('completed fieldwork waiting for a report',
  (:'d'::jsonb -> 'reporting' ->> 'unreported')::int >= 1 and (:'d'::jsonb -> 'reporting' -> 'unreported_list' -> 0 ->> 'job_id') = :'job');
reset role;
select set_config('ft.workflow', 'on', false), set_config('ft.change_reason', 'Test: backdate completion', false) \g /dev/null
update public.worksheets set completed_at = now() - interval '9 days' where id = :'ws';
select set_config('ft.workflow', '', false) \g /dev/null
set role authenticated;
select test.ok('older than the reporting target counts as overdue', ((public.manager_dashboard(:'co') -> 'reporting' ->> 'unreported_overdue')::int) >= 1);
:as_casey \g /dev/null
insert into public.reports (company_id, job_id, title) values (:'co', :'job', 'Dash') returning id as rep \gset
insert into public.report_sections (company_id, report_id, worksheet_id, seq) values (:'co', :'rep', :'ws', 1);
select public.submit_report(:'rep') \g /dev/null
:as_sam \g /dev/null
select test.ok('submitted report shows as waiting for review', (public.manager_dashboard(:'co') -> 'reporting' ->> 'awaiting_review')::int = 1);
select public.review_report(:'rep', true) \g /dev/null
select public.issue_report(:'rep', 'Westbay QA') \g /dev/null
select public.manager_dashboard(:'co') as d \gset
select test.ok('issued: no longer waiting, turnaround about 9 days',
  (:'d'::jsonb -> 'reporting' ->> 'unreported')::int = 0 and (:'d'::jsonb -> 'reporting' ->> 'issued_30d')::int = 1
  and (:'d'::jsonb -> 'reporting' ->> 'turnaround_days')::numeric between 8.9 and 9.1, :'d'::jsonb ->> 'reporting');

-- Getting started checklist
select public.getting_started(:'co') as gs \gset
select test.ok('getting started: counts what''s set up', (:'gs'::jsonb ->> 'jobs')::int > 0 and (:'gs'::jsonb ->> 'people')::int > 0 and (:'gs'::jsonb ->> 'clients')::int > 0
  and (:'gs'::jsonb ->> 'issued')::int = 1 and :'gs'::jsonb ? 'rates' and :'gs'::jsonb ? 'procedures');
:as_casey \g /dev/null
select test.fails('getting started is for admins, managers and office', format('select public.getting_started(%L)', :'co'), 'Not allowed');

select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('dashboard: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
