-- Report permissions: write / review / issue per person, review authorisation per method and level,
-- assigned reviewer and review queue, revisions opened by the technician with a reason.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as casey from public.company_members where invite_email = 'casey@demo.fieldtrace' \gset
select id as jordan from public.company_members where invite_email = 'tech@demo.fieldtrace' \gset
select id as sam from public.company_members where invite_email = 'manager@demo.fieldtrace' \gset
select id as riley from public.company_members where invite_email = 'riley@demo.fieldtrace' \gset
select id as job from public.jobs where title like 'Digester 3%' \gset
select id as item from public.job_pack_items where job_id = :'job' order by seq limit 1 \gset
select id as tg5 from public.equipment where serial_no = 'TG5-40912' \gset
set role authenticated;

-- Defaults from roles ------------------------------------------------------------------------------
:as_admin \g /dev/null
select test.ok('technician: write only', (select can_write_reports and not can_review_reports and not can_issue_reports from public.company_members where id = :'jordan'));
select test.ok('manager + reviewer: write, review, issue', (select can_write_reports and can_review_reports and can_issue_reports from public.company_members where id = :'sam'));

-- Changing permissions -----------------------------------------------------------------------------
:as_sam \g /dev/null
select test.fails('no direct edits of permissions', format('update public.company_members set can_review_reports = true where id = %L', :'jordan'), 'People page');
select test.fails('nobody changes their own', format($$select public.set_report_permissions(%L, true, true, true, 'me')$$, :'sam'), 'Someone else');
select test.fails('reason required', format($$select public.set_report_permissions(%L, true, true, false, ' ')$$, :'jordan'), 'reason');
:as_casey \g /dev/null
select test.fails('technicians cannot change permissions', format($$select public.set_report_permissions(%L, true, true, true, 'x')$$, :'jordan'), 'Managers only');
:as_sam \g /dev/null
select public.set_report_permissions(:'jordan', true, true, false, 'Senior tech — approved reviewer by QA manager') \g /dev/null
select test.ok('permission change audited with reason',
  exists (select 1 from public.audit_entries where table_name = 'company_members' and record_id = :'jordan'
           and reason = 'Report permissions: Senior tech — approved reviewer by QA manager' and 'can_review_reports' = any(changed_fields)));
select test.ok('reviewer without method authorisation is blocked', ft.review_blocker(:'jordan', 'UT') like 'Not authorised to review UT%');
select public.grant_review_method(:'jordan', 'UT', 'Level 2 UT, 3 years on nozzle welds') \g /dev/null
select test.fails('no duplicate authorisation', format($$select public.grant_review_method(%L, 'UT', 'again')$$, :'jordan'), 'Already');
select test.ok('authorised for UT at the default level 2', ft.review_blocker(:'jordan', 'UT') is null);
:as_admin \g /dev/null
select test.fails('review level changes only with a reason', format('update public.companies set review_min_level = 3 where id = %L', :'co'), 'People page');
:as_sam \g /dev/null
select public.set_review_min_level(:'co', 3::smallint, 'QP-07 rev 4: Level 3 reviews only') \g /dev/null
select test.ok('company requires Level 3: Level 2 reviewer blocked', ft.review_blocker(:'jordan', 'UT') like 'Needs a current Level 3+%');
select public.set_review_min_level(:'co', 2::smallint, 'Back to Level 2 for the test') \g /dev/null

-- A completed worksheet and a report ------------------------------------------------------------------
:as_casey \g /dev/null
select public.start_worksheet(:'item') as ws \gset
update public.worksheets set content = content || '{"temperature":"24","couplant":"Gel","probe":"5 MHz dual","cal_block":"Step wedge","cal_check":"OK / OK"}' where id = :'ws';
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (:'co', :'ws', 1, '{"location":"A1","value":"12.1"}');
insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) values (:'co', :'ws', :'tg5');
select public.complete_worksheet(:'ws') \g /dev/null
insert into public.reports (company_id, job_id, title) values (:'co', :'job', 'Digester 3 — UT thickness') returning id as rep \gset
insert into public.report_sections (company_id, report_id, worksheet_id, seq) values (:'co', :'rep', :'ws', 1);

select test.ok('eligible reviewers: authorised for the method and did no testing',
  (select array_agg(full_name order by full_name) = array['Jordan Lee', 'Sam Patel'] from public.eligible_reviewers(:'rep')));
select test.fails('cannot submit to someone not authorised', format('select public.submit_report(%L, %L)', :'rep', :'riley'), 'authorised to review');
select public.submit_report(:'rep', :'jordan') \g /dev/null
select test.ok('assigned to the chosen reviewer', (select assigned_reviewer_id = :'jordan' from public.reports where id = :'rep'));
select test.fails('technician cannot review', format('select public.review_report(%L, true)', :'rep'), 'authorised reviewers');

:as_jordan \g /dev/null
select test.ok('in the assigned reviewer''s queue', exists (select 1 from public.review_queue(:'co') where report_id = :'rep' and assigned));
:as_sam \g /dev/null
select test.ok('not in other reviewers'' queues', not exists (select 1 from public.review_queue(:'co') where report_id = :'rep'));
select test.fails('only the assigned reviewer reviews it', format('select public.review_report(%L, true)', :'rep'), 'assigned to Jordan Lee');
select test.fails('reassigning needs a reason', format($$select public.assign_reviewer(%L, %L, '')$$, :'rep', :'sam'), 'reason');
select public.assign_reviewer(:'rep', :'sam', 'Jordan on leave') \g /dev/null
select public.review_report(:'rep', true, 'Checked') \g /dev/null
select test.ok('approved by the reassigned reviewer', (select status = 'approved' and reviewer_id = :'sam' from public.reports where id = :'rep'));

:as_casey \g /dev/null
select test.fails('technician cannot issue', format($$select public.issue_report(%L, 'Westbay QA')$$, :'rep'), 'permission to issue');
:as_admin \g /dev/null
select public.issue_report(:'rep', 'Westbay QA') as issue0 \gset
select test.ok('first issue supersedes nothing', (select snapshot->'supersedes' = 'null'::jsonb or snapshot->'supersedes' is null from public.report_issues where id = :'issue0'));

-- Technician opens a revision -----------------------------------------------------------------------
:as_casey \g /dev/null
select test.fails('revision needs a reason', format($$select public.revise_report(%L, '  ')$$, :'rep'), 'reason');
select public.revise_report(:'rep', 'Reading A1 transcribed wrongly (12.1 → 11.9)') \g /dev/null
select test.ok('technician opened revision 1 with their reason',
  (select status = 'draft' and revision = 1 and revised_by = :'casey' and revision_reason like 'Reading A1%' from public.reports where id = :'rep'));
select public.reopen_worksheet(:'ws', 'Correct A1 per revision 1') \g /dev/null
update public.worksheet_rows set data = '{"location":"A1","value":"11.9"}' where worksheet_id = :'ws' and seq = 1;
select public.complete_worksheet(:'ws') \g /dev/null
select public.submit_report(:'rep') \g /dev/null
select test.ok('unassigned report waits for any authorised reviewer', (select assigned_reviewer_id is null from public.reports where id = :'rep'));
:as_jordan \g /dev/null
select test.ok('unassigned report in every eligible reviewer''s queue', exists (select 1 from public.review_queue(:'co') where report_id = :'rep' and not assigned));
select public.review_report(:'rep', true) \g /dev/null
:as_sam \g /dev/null
select public.issue_report(:'rep', 'Westbay QA') as issue1 \gset
select test.ok('revision 1 says it supersedes revision 0, why and who',
  (select snapshot->'supersedes'->>'revision' = '0' and snapshot->'supersedes'->>'reason' like 'Reading A1%'
      and snapshot->'supersedes'->>'revised_by' = 'Casey Nguyen' and snapshot->'supersedes'->>'issued_at' is not null
      and revision_reason like 'Reading A1%'
     from public.report_issues where id = :'issue1'));
select test.ok('revision 0 kept exactly as issued', public.verify_issue(:'issue0')
  and (select snapshot->'sections'->0->'rows'->0->>'value' = '12.1' from public.report_issues where id = :'issue0'));

-- Raw data revisions and edit log ------------------------------------------------------------------------
select test.ok('reopening submitted raw data opens raw data Rev 1 with the reason',
  (select revision = 1 and revision_reason = 'Correct A1 per revision 1' and revised_by = :'casey' from public.worksheets where id = :'ws'));
select test.ok('edit log: changes before submission have no revision',
  exists (select 1 from public.worksheet_log(:'ws') where table_name = 'worksheet_rows' and action = 'INSERT' and phase = 'Before submission'));
select test.ok('edit log: the corrected reading is logged under Rev 1 with old and new values',
  exists (select 1 from public.worksheet_log(:'ws') where table_name = 'worksheet_rows' and action = 'UPDATE' and phase = 'Rev 1'
            and old_row->'data'->>'value' = '12.1' and new_row->'data'->>'value' = '11.9' and user_name = 'Casey Nguyen'));
select test.ok('edit log: the reopen carries its reason',
  exists (select 1 from public.worksheet_log(:'ws') where table_name = 'worksheets' and reason = 'Raw data revision 1: Correct A1 per revision 1'));
select test.fails('reopen needs a reason', format($$select public.reopen_worksheet(%L, '')$$, :'ws'), 'reason');

-- Write permission ----------------------------------------------------------------------------------------
select public.set_report_permissions(:'casey', false, false, false, 'Trainee period — reports by lead tech') \g /dev/null
:as_casey \g /dev/null
select test.fails('without write permission no new reports', format($$insert into public.reports (company_id, job_id, title) values (%L, %L, 'x')$$, :'co', :'job'), 'row-level security');
select test.fails('without write permission no revisions', format($$select public.revise_report(%L, 'x')$$, :'rep'), 'permission to write');
:as_sam \g /dev/null
select test.fails('removing a method needs a reason', format($$update public.review_authorisations set voided_at = now() where member_id = %L$$, :'jordan'), 'reason');
update public.review_authorisations set voided_at = now(), void_reason = 'Moved to rope access team' where member_id = :'jordan';
select test.ok('removed method blocks review again', ft.review_blocker(:'jordan', 'UT') like 'Not authorised%');
-- Invites
:as_casey \g /dev/null
select test.fails('technicians cannot send invites', format('select public.mark_invited(%L)', :'riley'), 'Managers only');
:as_sam \g /dev/null
select public.mark_invited(:'riley') as invited_email \gset
select test.ok('manager invite returns the address and is recorded',
  :'invited_email' = 'riley@demo.fieldtrace'
  and (select invite_count = 1 and invited_at is not null from public.company_members where id = :'riley')
  and exists (select 1 from public.audit_entries where record_id = :'riley' and reason = 'Invite email sent'));
select test.fails('no invite for someone already signed in', format('select public.mark_invited(%L)', :'casey'), 'already signed in');
select test.ok('audit chain intact', (select ok from public.verify_audit_chain(:'co')));

reset role;
select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('permissions: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
