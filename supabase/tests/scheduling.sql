-- Scheduling board: bookings, rosters, leave and the problems flagged on each booking.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as job from public.jobs where title like 'Digester 3%' \gset
select id as job2 from public.jobs where title like 'Crane beam%' \gset
select id as casey from public.company_members where invite_email = 'casey@demo.fieldtrace' \gset
select id as jordan from public.company_members where invite_email = 'tech@demo.fieldtrace' \gset
select id as riley from public.company_members where full_name = 'Riley Brooks' \gset
-- Plan in the future so certificates' real dates matter
-- (test database only) let the test call the internal checks directly
grant execute on function ft.booking_problems(uuid), ft.roster_on(uuid, date) to authenticated;
select (current_date + 3) as d0 \gset
set role authenticated;

:as_casey \g /dev/null
select test.fails('technicians can''t book people', format($$insert into public.job_bookings (company_id, job_id, member_id, starts_on, ends_on) values (%L, %L, %L, %L, %L)$$, :'co', :'job', :'casey', :'d0', :'d0'), 'row-level security');

:as_sam \g /dev/null
insert into public.job_bookings (company_id, job_id, member_id, starts_on, ends_on) values (:'co', :'job', :'casey', :'d0', :'d0'::date + 4) returning id as b1 \gset
select test.ok('qualified, current technician: no problems', ft.booking_problems(:'b1') = '[]'::jsonb, ft.booking_problems(:'b1')::text);
select test.ok('booking puts them on the job team', exists (select 1 from public.job_members where job_id = :'job' and member_id = :'casey'));
select test.fails('end before start refused', format($$insert into public.job_bookings (company_id, job_id, member_id, starts_on, ends_on) values (%L, %L, %L, %L, %L)$$, :'co', :'job', :'casey', :'d0', (:'d0'::date - 1)), 'check');

-- Double booking
insert into public.job_bookings (company_id, job_id, member_id, starts_on, ends_on) values (:'co', :'job2', :'casey', :'d0'::date + 3, :'d0'::date + 6) returning id as b2 \gset
select test.ok('double booking flagged on both', ft.booking_problems(:'b1') @> '[{"kind":"clash"}]' and ft.booking_problems(:'b2') @> '[{"kind":"clash"}]', ft.booking_problems(:'b1')::text);

-- Leave
insert into public.member_leave (company_id, member_id, starts_on, ends_on, kind) values (:'co', :'casey', :'d0'::date + 1, :'d0'::date + 2, 'annual');
select test.ok('leave flagged', ft.booking_problems(:'b1') @> '[{"kind":"leave"}]');

-- Roster: 5 on 5 off 5 on 5 off 4 on 4 off, starting d0 - 5 → d0 is the first day off
insert into public.member_rosters (company_id, member_id, starts_on, pattern, label) values (:'co', :'jordan', :'d0'::date - 5, '{5,5,5,5,4,4}', '5/5 5/5 4/4');
select test.ok('roster: on, then off, then on again', ft.roster_on(:'jordan', :'d0'::date - 1) and not ft.roster_on(:'jordan', :'d0') and not ft.roster_on(:'jordan', :'d0'::date + 4) and ft.roster_on(:'jordan', :'d0'::date + 5));
select test.ok('roster repeats every 28 days', ft.roster_on(:'jordan', :'d0'::date + 23) and not ft.roster_on(:'jordan', :'d0'::date + 19) and ft.roster_on(:'jordan', :'d0'::date - 5 + 28));
select test.ok('no roster: unknown', ft.roster_on(:'riley', :'d0') is null);
select test.fails('odd-length pattern refused', format($$insert into public.member_rosters (company_id, member_id, starts_on, pattern) values (%L, %L, %L, '{5,5,4}')$$, :'co', :'riley', :'d0'), 'check');
insert into public.job_bookings (company_id, job_id, member_id, starts_on, ends_on) values (:'co', :'job', :'jordan', :'d0'::date + 3, :'d0'::date + 6) returning id as b3 \gset
select test.ok('booked on R&R days flagged with the count', ft.booking_problems(:'b3') @> '[{"kind":"roster","text":"Rostered off (R&R) on 2 days"}]', ft.booking_problems(:'b3')::text);

-- Competence
select test.ok('no qualification for the job''s method flagged', (select p from public.check_booking(:'job', :'riley', :'d0', :'d0'::date + 1) p) @> '[{"kind":"qualification","text":"No UT qualification"}]');
select test.ok('check_booking leaves nothing behind', not exists (select 1 from public.job_bookings where member_id = :'riley') and not exists (select 1 from public.job_members where member_id = :'riley' and job_id = :'job')
  and not exists (select 1 from public.audit_entries where reason = 'Booking check'));
reset role;
select set_config('ft.workflow', 'on', false), set_config('ft.change_reason', 'Test: cert expiry', false) \g /dev/null
update public.qualifications set expires_on = :'d0'::date + 2 where member_id = :'casey' and method_code = 'UT';
select set_config('ft.workflow', '', false) \g /dev/null
set role authenticated;
:as_sam \g /dev/null
select test.ok('certificate expiring during the booking flagged', ft.booking_problems(:'b1') @> '[{"kind":"qualification"}]' and ft.booking_problems(:'b1')::text like '%during the booking%', ft.booking_problems(:'b1')::text);
reset role;
select set_config('ft.workflow', 'on', false), set_config('ft.change_reason', 'Test: site VoC', false) \g /dev/null
update public.sites set requires_voc = true where id = (select site_id from public.jobs where id = :'job');
select set_config('ft.workflow', '', false) \g /dev/null
set role authenticated;
:as_sam \g /dev/null
select test.ok('site needing a VoC: missing VoC flagged', ft.booking_problems(:'b3') @> '[{"kind":"voc"}]', ft.booking_problems(:'b3')::text);

-- Board
select public.schedule_board(:'co', :'d0', :'d0'::date + 13) as board \gset
select test.ok('board: people, bookings with problems, R&R days',
  jsonb_array_length(:'board'::jsonb -> 'bookings') = 3
  and (select jsonb_array_length(p -> 'off') = 9 from jsonb_array_elements(:'board'::jsonb -> 'people') p where p ->> 'member_id' = :'jordan')
  and (select p ->> 'roster' = '5/5 5/5 4/4' from jsonb_array_elements(:'board'::jsonb -> 'people') p where p ->> 'member_id' = :'jordan'));
select test.fails('range limited', format('select public.schedule_board(%L, %L, %L)', :'co', :'d0', (:'d0'::date + 200)), '3 months');
:as_casey \g /dev/null
select public.schedule_board(:'co', :'d0', :'d0'::date + 13) as mine \gset
select test.ok('technicians see only their own schedule',
  jsonb_array_length(:'mine'::jsonb -> 'people') = 1 and (select bool_and(b ->> 'member_id' = :'casey') from jsonb_array_elements(:'mine'::jsonb -> 'bookings') b)
  and :'mine'::jsonb -> 'unstaffed' = '[]' and not (:'mine'::jsonb ->> 'planner')::boolean);

-- Remove a booking (void with reason, audited)
:as_sam \g /dev/null
update public.job_bookings set voided_at = now(), void_reason = 'Client moved the shutdown' where id = :'b2';
select test.ok('removed booking: gone from board, clash cleared, audited', not ft.booking_problems(:'b1') @> '[{"kind":"clash"}]'
  and exists (select 1 from public.audit_entries where record_id = :'b2' and action = 'VOID'));

select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('scheduling: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
