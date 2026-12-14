-- Reports workflow test. Run on a fresh database: migrations + supabase/seed/demo.sql.
-- Prints PASS/FAIL per check and a final count; exits non-zero on any failure.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned

create schema if not exists test;
create table if not exists test.results (n serial, name text, ok boolean, detail text);
grant usage on schema test to authenticated;
grant all on test.results to authenticated;
grant usage on sequence test.results_n_seq to authenticated;

create or replace function test.ok(p_name text, p_cond boolean, p_detail text default null) returns void
language sql as $$ insert into test.results (name, ok, detail) values (p_name, coalesce(p_cond, false), p_detail) $$;

-- Runs SQL as the current role; passes if it raises an error containing p_like.
create or replace function test.fails(p_name text, p_sql text, p_like text) returns void
language plpgsql as $$
begin
  execute p_sql;
  perform test.ok(p_name, false, 'no error raised');
exception when others then
  perform test.ok(p_name, sqlerrm ilike '%' || p_like || '%', sqlerrm);
end $$;
grant execute on all functions in schema test to authenticated;

-- Users -------------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@demo.fieldtrace'),
  ('00000000-0000-0000-0000-0000000000a2', 'manager@demo.fieldtrace'),
  ('00000000-0000-0000-0000-0000000000a3', 'tech@demo.fieldtrace'),
  ('00000000-0000-0000-0000-0000000000a4', 'casey@demo.fieldtrace');
update public.company_members m set user_id = u.id from auth.users u where u.email = m.invite_email;

select id as co from public.companies where is_demo \gset
select id as job from public.jobs where title like 'Digester 3%' \gset
select id as casey from public.company_members where invite_email = 'casey@demo.fieldtrace' \gset
select id as jordan from public.company_members where invite_email = 'tech@demo.fieldtrace' \gset
select id as e_fd from public.equipment where serial_no = 'FD200-11873' \gset
select id as e_yoke from public.equipment where serial_no = 'Y7-2231' \gset

set role authenticated;
\set as_admin   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}'', false)'
\set as_sam     'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}'', false)'
\set as_jordan  'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}'', false)'
\set as_casey   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}'', false)'

-- 1. Create ----------------------------------------------------------------------------
:as_casey \g /dev/null
insert into public.reports (company_id, job_id, method_code, title, content)
  values (:'co', :'job', 'UT', 'Digester 3 shell thickness', '{"nominal": 12.0, "min_allowed": 10.5, "component": "Digester 3 shell"}')
  returning id as rep, report_number \gset
select test.ok('report number from job number', :'report_number' like 'FT-%-R01', :'report_number');

:as_jordan \g /dev/null
select test.fails('technician not on the job cannot create a report',
  format($$insert into public.reports (company_id, job_id, method_code, title) values (%L, %L, 'UT', 'x')$$, :'co', :'job'), 'row-level security');

-- 2. Readings, equipment, sign checks --------------------------------------------------
:as_casey \g /dev/null
insert into public.report_readings (company_id, report_id, seq, location, value) values
  (:'co', :'rep', 1, 'A1', 11.9), (:'co', :'rep', 2, 'A2', 10.2), (:'co', :'rep', 3, 'A3', null);
insert into public.report_equipment (company_id, report_id, equipment_id) values (:'co', :'rep', :'e_fd');
insert into public.report_equipment (company_id, report_id, equipment_id) values (:'co', :'rep', :'e_yoke') returning id as re_yoke \gset

select test.ok('blank reading blocks signing',
  exists (select 1 from public.report_sign_problems(:'rep') where problem ilike '%blank%'));
select test.ok('out-of-cal equipment blocks signing',
  exists (select 1 from public.report_sign_problems(:'rep') where problem ilike '%Y7-2231%not usable%'));
select test.fails('sign refused while problems remain', format('select public.sign_report(%L)', :'rep'), 'Cannot sign');

update public.report_readings set comment = 'No access — scaffold' where id = (select id from public.report_readings where report_id = :'rep' and seq = 3);
update public.report_equipment set voided_at = now(), void_reason = 'Wrong item selected' where id = :'re_yoke';
select test.ok('no sign problems once fixed', not exists (select 1 from public.report_sign_problems(:'rep')));
select public.sign_report(:'rep') \g /dev/null
select test.ok('signed → submitted and locked', (select status = 'submitted' and locked_at is not null and technician_id = :'casey' from public.reports where id = :'rep'));
select test.ok('equipment snapshot frozen at signing', (select snapshot->>'serial_no' = 'FD200-11873' and snapshot ? 'cal_due_on' from public.report_equipment where report_id = :'rep' and voided_at is null));

-- 3. Locked ------------------------------------------------------------------------------
select test.fails('locked: reading edit blocked', format($$update public.report_readings set value = 12 where report_id = %L and seq = 1$$, :'rep'), 'locked');
select test.fails('locked: new reading blocked', format($$insert into public.report_readings (company_id, report_id, seq, location, value) values (%L, %L, 9, 'Z', 1)$$, :'co', :'rep'), 'locked');
select test.fails('locked: header edit blocked', format($$update public.reports set title = 'x' where id = %L$$, :'rep'), 'locked');
select test.fails('status cannot be set directly', format($$update public.reports set status = 'issued' where id = %L$$, :'rep'), 'locked');
select test.fails('technician cannot review', format('select public.review_report(%L, true)', :'rep'), 'reviewers');

-- 4. Return to draft, fix, re-sign ---------------------------------------------------------
:as_sam \g /dev/null
select test.fails('return needs a comment', format('select public.review_report(%L, false, %L)', :'rep', ''), 'needs fixing');
select public.review_report(:'rep', false, 'A2 is below minimum — confirm with a second reading') \g /dev/null
select test.ok('returned → draft, unlocked', (select status = 'draft' and locked_at is null from public.reports where id = :'rep'));
:as_casey \g /dev/null
update public.report_readings set value = 10.3, comment = 'Re-checked' where report_id = :'rep' and seq = 2;
select test.ok('draft edit allowed after return', (select value = 10.3 from public.report_readings where report_id = :'rep' and seq = 2));
select public.sign_report(:'rep') \g /dev/null

-- 5. Approve and issue ---------------------------------------------------------------------
:as_sam \g /dev/null
select public.review_report(:'rep', true, null) \g /dev/null
select test.ok('approved by reviewer', (select status = 'approved' and reviewer_id is not null from public.reports where id = :'rep'));
:as_casey \g /dev/null
select test.fails('technician cannot issue', format('select public.issue_report(%L, %L)', :'rep', 'Client'), 'can''t issue');
:as_admin \g /dev/null
select public.issue_report(:'rep', 'Westbay QA') as issue0 \gset
select test.ok('issued', (select status = 'issued' from public.reports where id = :'rep'));
select test.ok('issued copy hash verifies', public.verify_issue(:'issue0'));
select test.ok('issued copy has readings, signatures and equipment',
  (select jsonb_array_length(snapshot->'readings') = 3 and snapshot->'technician'->>'name' = 'Casey Nguyen'
          and snapshot->'reviewer'->>'name' = 'Sam Patel' and jsonb_array_length(snapshot->'equipment') = 1
     from public.report_issues where id = :'issue0'));
select test.ok('issued copy carries no audit data',
  (select not (snapshot::text ilike '%audit%' or snapshot ? 'history' or snapshot::text ilike '%void%') from public.report_issues where id = :'issue0'));

-- 6. Revision --------------------------------------------------------------------------------
:as_casey \g /dev/null
select test.fails('technician cannot open a revision', format('select public.revise_report(%L, %L)', :'rep', 'x'), 'managers and reviewers');
:as_sam \g /dev/null
select test.fails('revision needs a reason', format('select public.revise_report(%L, %L)', :'rep', ' '), 'reason');
select public.revise_report(:'rep', 'Client asked to add nozzle N4 readings') \g /dev/null
select test.ok('revision 1 opened as draft', (select status = 'draft' and revision = 1 and locked_at is null from public.reports where id = :'rep'));
:as_casey \g /dev/null
insert into public.report_readings (company_id, report_id, seq, location, value) values (:'co', :'rep', 4, 'N4', 11.4);
select public.sign_report(:'rep') \g /dev/null
:as_sam \g /dev/null
select public.review_report(:'rep', true) \g /dev/null
:as_admin \g /dev/null
select public.issue_report(:'rep', 'Westbay QA') as issue1 \gset
select test.ok('both issued revisions kept', (select count(*) = 2 from public.report_issues where report_id = :'rep'));
select test.ok('rev 0 copy unchanged', public.verify_issue(:'issue0') and (select jsonb_array_length(snapshot->'readings') = 3 from public.report_issues where id = :'issue0'));
select test.ok('rev 1 has new reading and reason',
  (select jsonb_array_length(snapshot->'readings') = 4 and revision_reason ilike '%nozzle N4%' and (snapshot->>'revision')::int = 1 from public.report_issues where id = :'issue1'));

-- 7. VoC requirement -------------------------------------------------------------------------
:as_admin \g /dev/null
insert into public.job_members (job_id, member_id, company_id) values (:'job', :'jordan', :'co');
:as_jordan \g /dev/null
insert into public.reports (company_id, job_id, method_code, title) values (:'co', :'job', 'UT', 'Jordan test') returning id as rep2 \gset
select test.ok('VoC required at this client and missing', exists (select 1 from public.report_sign_problems(:'rep2') where problem ilike '%VoC%'));
select test.ok('second report numbered R02', (select report_number like '%-R02' from public.reports where id = :'rep2'));

-- 8. Integrity -------------------------------------------------------------------------------
:as_admin \g /dev/null
select test.ok('audit chain intact after workflow', (select ok from public.verify_audit_chain(:'co')));
select test.ok('every workflow step audited with a reason',
  (select count(*) >= 8 from public.audit_entries where record_id = :'rep' and table_name = 'reports' and reason is not null));

reset role;
select case when ok then 'PASS' else 'FAIL' end || '  ' || name || coalesce(case when not ok then '  → ' || detail end, '') from test.results order by n;
select format('%s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
do $$ begin if exists (select 1 from test.results where not ok) then raise exception 'reports tests failed'; end if; end $$;
