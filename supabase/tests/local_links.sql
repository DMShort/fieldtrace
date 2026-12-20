-- Windows app: set-password links made by a manager (no email), recorded in the audit trail.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as jordan from public.company_members where invite_email = 'tech@demo.fieldtrace' \gset
select id as alex from public.company_members where invite_email = 'admin@demo.fieldtrace' \gset
select id as sam from public.company_members where invite_email = 'manager@demo.fieldtrace' \gset
set role authenticated;
:as_sam \g /dev/null
select test.fails('hosted or self-hosted: refused (they use email)', format('select public.local_password_link(%L)', :'jordan'), 'only for the Windows app');
reset role;
update public.deployment set mode = 'local';
set role authenticated;
:as_jordan \g /dev/null
select test.fails('a technician can''t make links', format('select public.local_password_link(%L)', :'sam'), 'Managers only');
:as_sam \g /dev/null
select test.ok('a manager gets the person''s sign-in email', public.local_password_link(:'jordan') = 'tech@demo.fieldtrace');
select test.ok('the link is counted on their record', (select password_link_count = 1 and password_link_at is not null from public.company_members where id = :'jordan'));
reset role;
select test.ok('and recorded in the audit trail with who issued it', exists (select 1 from audit.log where record_id = :'jordan'
  and 'password_link_count' = any(changed_fields) and reason = 'Set-password link issued by Sam Patel'));
set role authenticated;
:as_sam \g /dev/null
select test.fails('a manager can''t reset an admin', format('select public.local_password_link(%L)', :'alex'), 'Only an admin');
:as_admin \g /dev/null
select test.ok('an admin can reset a manager', public.local_password_link(:'sam') = 'manager@demo.fieldtrace');
insert into public.company_members (company_id, full_name, invite_email, roles) values (:'co', 'Not Yet', 'notyet@demo.fieldtrace', '{technician}');
select test.fails('someone who never signed in gets an invite instead', $$select public.local_password_link((select id from public.company_members where invite_email = 'notyet@demo.fieldtrace'))$$, 'send them an invite');

select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('local links: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
