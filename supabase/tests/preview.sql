-- Report preview before issuing: what the client copy will show, nothing frozen.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
insert into public.reports (company_id, job_id, title) select :'co', id, 'Preview test' from public.jobs where company_id = :'co' limit 1 returning id as rep \gset
set role authenticated;
:as_jordan \g /dev/null
select public.preview_report(:'rep') as p \gset
select test.ok('a member can preview a draft report', (:'p'::jsonb ->> 'preview')::boolean and (:'p'::jsonb ->> 'report_number') is not null);
select test.ok('marked not issued', (:'p'::jsonb -> 'issued_at') = 'null'::jsonb);
select test.ok('carries the company branding the issued copy would', :'p'::jsonb -> 'company' ? 'name');
reset role;
select test.ok('previewing freezes nothing', not exists (select 1 from public.report_issues where report_id = :'rep'));
set role authenticated;
:as_jordan \g /dev/null
select test.fails('another company''s report can''t be previewed', format('select public.preview_report(%L)', gen_random_uuid()), 'not found');

select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('preview: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
