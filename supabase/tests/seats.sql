-- Seat limits from the licence.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select count(*) as used from public.company_members where company_id = :'co' and active \gset
reset role;
update public.company_modules set seats = :used where company_id = :'co';
set role authenticated;
:as_admin \g /dev/null
select test.ok('usage: seats and people in use', public.licence_usage(:'co') = jsonb_build_object('seats', :used, 'used', :used));
select test.fails('no seat left: adding a person is refused', format($$insert into public.company_members (company_id, full_name, invite_email, roles) values (%L, 'New Tech', 'new@demo.fieldtrace', '{technician}')$$, :'co'), 'all');
update public.company_members set active = false where invite_email = 'riley@demo.fieldtrace';
select test.ok('deactivating someone frees a seat', (public.licence_usage(:'co') ->> 'used')::int = :used - 1);
insert into public.company_members (company_id, full_name, invite_email, roles) values (:'co', 'New Tech', 'new@demo.fieldtrace', '{technician}');
select test.ok('the freed seat can be used', exists (select 1 from public.company_members where invite_email = 'new@demo.fieldtrace' and active));
select test.fails('re-activating past the limit is refused', $$update public.company_members set active = true where invite_email = 'riley@demo.fieldtrace'$$, 'ask DS Technical');
reset role;
update public.company_modules set seats = null where company_id = :'co';
set role authenticated;
:as_admin \g /dev/null
update public.company_members set active = true where invite_email = 'riley@demo.fieldtrace';
select test.ok('no seat limit: anyone can be added', exists (select 1 from public.company_members where invite_email = 'riley@demo.fieldtrace' and active) and (public.licence_usage(:'co') ->> 'seats') is null);

select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('seats: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
