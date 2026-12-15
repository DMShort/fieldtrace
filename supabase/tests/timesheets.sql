-- Timesheets: timer, overlaps, pay split (OT, weekend, holiday, midnight), week submit / return / approve.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as casey from public.company_members where invite_email = 'casey@demo.fieldtrace' \gset
select id as jordan from public.company_members where invite_email = 'tech@demo.fieldtrace' \gset
select id as sam from public.company_members where invite_email = 'manager@demo.fieldtrace' \gset
select id as job from public.jobs where title like 'Digester 3%' \gset
select id as crane from public.jobs where title like 'Crane beam%' \gset
set role authenticated;

-- Timer ----------------------------------------------------------------------------------------
:as_casey \g /dev/null
select public.start_activity('travel', :'job') as t1 \gset
select test.ok('timer starts', (select ended_at is null and activity = 'travel' from public.time_entries where id = :'t1'));
select public.start_activity('on_site', :'job') as t2 \gset
select test.ok('starting another activity stops the running one',
  (select ended_at is not null from public.time_entries where id = :'t1')
  and (select count(*) = 1 from public.time_entries where member_id = :'casey' and ended_at is null));
select test.fails('cannot time a job you are not on', format($$select public.start_activity('on_site', %L)$$, :'crane'), 'not on that job');
select test.fails('job needed for on-site time', $$select public.start_activity('on_site', null)$$, 'check');
select public.stop_activity() \g /dev/null
select test.ok('stop ends the timer', not exists (select 1 from public.time_entries where member_id = :'casey' and ended_at is null));

-- A past week, entered manually (Perth time). Week starting Mon 7 Dec 2026.
insert into public.time_entries (company_id, member_id, job_id, activity, started_at, ended_at, source) values
  (:'co', :'casey', :'job', 'travel',  '2026-12-07 06:00+08', '2026-12-07 07:00+08', 'manual'),
  (:'co', :'casey', :'job', 'on_site', '2026-12-07 07:00+08', '2026-12-07 12:00+08', 'manual'),
  (:'co', :'casey', null,   'break',   '2026-12-07 12:00+08', '2026-12-07 12:30+08', 'manual'),
  (:'co', :'casey', :'job', 'on_site', '2026-12-07 12:30+08', '2026-12-07 16:30+08', 'manual'),  -- Mon: 10 h worked incl. travel
  (:'co', :'casey', :'job', 'on_site', '2026-12-08 22:00+08', '2026-12-09 02:00+08', 'manual'),  -- night shift across midnight
  (:'co', :'casey', :'job', 'reporting', '2026-12-10 08:00+08', '2026-12-10 12:00+08', 'manual'), -- Thu: public holiday
  (:'co', :'casey', :'job', 'on_site', '2026-12-12 08:00+08', '2026-12-12 13:00+08', 'manual'),  -- Sat 5 h
  (:'co', :'casey', :'job', 'on_site', '2026-12-13 08:00+08', '2026-12-13 10:00+08', 'manual');  -- Sun 2 h
select test.fails('overlapping time refused',
  format($$insert into public.time_entries (company_id, member_id, job_id, activity, started_at, ended_at) values (%L, %L, %L, 'on_site', '2026-12-07 11:00+08', '2026-12-07 13:00+08')$$, :'co', :'casey', :'job'),
  'overlaps');
select test.fails('cannot insert pre-approved time',
  format($$insert into public.time_entries (company_id, member_id, job_id, activity, started_at, ended_at, status) values (%L, %L, %L, 'on_site', '2026-12-01 08:00+08', '2026-12-01 09:00+08', 'approved')$$, :'co', :'casey', :'job'),
  'workflow');

:as_sam \g /dev/null
insert into public.public_holidays (company_id, day, name) values (:'co', '2026-12-10', 'Test holiday');

:as_casey \g /dev/null
create temp table d as select * from public.timesheet_days(:'co', '2026-12-07', '2026-12-13', :'casey');
select test.ok('weekday: 10 h → 7.6 ordinary, 2 OT first, 0.4 OT after, break unpaid',
  (select worked = 10 and ordinary = 7.6 and ot_first = 2 and ot_after = 0.4 and breaks = 0.5 and travel = 1 from d where day = '2026-12-07'),
  (select row(d.*)::text from d where day = '2026-12-07'));
select test.ok('night shift split at local midnight (2 h + 2 h)',
  (select worked = 2 from d where day = '2026-12-08') and (select worked = 2 from d where day = '2026-12-09'));
select test.ok('public holiday hours at holiday rate', (select day_type = 'holiday' and holiday = 4 and ordinary = 0 from d where day = '2026-12-10'));
select test.ok('Saturday: 2 h first rate, 3 h after', (select saturday_first = 2 and saturday_after = 3 from d where day = '2026-12-12'));
select test.ok('Sunday all at Sunday rate', (select sunday = 2 from d where day = '2026-12-13'));
select test.fails('technician cannot read someone else''s pay split',
  format('select * from public.timesheet_days(%L, %L, %L, %L)', :'co', '2026-12-07', '2026-12-13', :'jordan'), 'Not allowed');

:as_jordan \g /dev/null
select test.ok('technicians only see their own time', not exists (select 1 from public.time_entries where member_id = :'casey'));
:as_sam \g /dev/null
select test.ok('managers see everyone''s time', exists (select 1 from public.time_entries where member_id = :'casey'));
update public.pay_rules set travel_paid = false where company_id = :'co';
select test.ok('unpaid travel drops out of worked hours',
  (select worked = 9 from public.timesheet_days(:'co', '2026-12-07', '2026-12-07', :'casey')));
update public.pay_rules set travel_paid = true where company_id = :'co';

-- Week workflow ------------------------------------------------------------------------------------
:as_casey \g /dev/null
select test.ok('submit locks the week', public.submit_week('2026-12-07') = 8);
select test.fails('submitted time cannot be edited',
  format($$update public.time_entries set notes = 'x' where member_id = %L and started_at = '2026-12-12 08:00+08'$$, :'casey'), 'submitted');
select test.fails('technician cannot approve', format($$select public.review_week(%L, '2026-12-07', true)$$, :'casey'), 'Managers only');
select test.ok('today''s timer entries are not swept into the old week',
  (select count(*) = 2 from public.time_entries where member_id = :'casey' and status = 'open'));

:as_sam \g /dev/null
select test.fails('returning needs a reason', format($$select public.review_week(%L, '2026-12-07', false, ' ')$$, :'casey'), 'what needs changing');
select public.review_week(:'casey', '2026-12-07', false, 'Saturday should be on the crane job') \g /dev/null
select test.ok('returned week is open again', not exists (select 1 from public.time_entries where member_id = :'casey' and status = 'submitted'));
select test.ok('return reason in the audit trail',
  exists (select 1 from public.audit_entries where table_name = 'time_entries' and reason = 'Returned: Saturday should be on the crane job'));

:as_casey \g /dev/null
update public.time_entries set notes = 'Fixed per manager' where member_id = :'casey' and started_at = '2026-12-12 08:00+08';
select public.submit_week('2026-12-07') \g /dev/null
:as_sam \g /dev/null
select public.review_week(:'casey', '2026-12-07', true) \g /dev/null
select test.ok('approved with approver and time',
  (select bool_and(status = 'approved' and approved_by = :'sam' and approved_at is not null) from public.time_entries
    where member_id = :'casey' and started_at < '2026-12-14'));
select test.fails('approved time cannot be edited',
  format($$update public.time_entries set notes = 'y' where member_id = %L and started_at = '2026-12-13 08:00+08'$$, :'casey'), 'submitted');
insert into public.time_entries (company_id, member_id, job_id, activity, started_at, ended_at, source)
  values (:'co', :'sam', :'job', 'on_site', '2026-12-08 08:00+08', '2026-12-08 12:00+08', 'manual');
select public.submit_week('2026-12-07') \g /dev/null
select test.fails('nobody approves their own timesheet', format($$select public.review_week(%L, '2026-12-07', true)$$, :'sam'), 'Someone else');

reset role;
select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('timesheets: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
