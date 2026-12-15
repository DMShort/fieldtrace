-- Job packs → worksheets (with test variables + consumables) → combined report.
-- Run on a fresh database: migrations + supabase/seed/demo.sql. Prints PASS/FAIL per check.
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
create or replace function test.fails(p_name text, p_sql text, p_like text) returns void
language plpgsql as $$
begin
  execute p_sql;
  perform test.ok(p_name, false, 'no error raised');
exception when others then
  perform test.ok(p_name, sqlerrm ilike '%' || p_like || '%', sqlerrm);
end $$;
create or replace function test.has_problem(p_ws uuid, p_like text) returns boolean
language sql as $$ select exists (select 1 from public.worksheet_problems(p_ws) where problem ilike '%' || p_like || '%') $$;
grant execute on all functions in schema test to authenticated;

-- People and a workshop job at a client with no VoC requirement --------------------------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@demo.fieldtrace'),
  ('00000000-0000-0000-0000-0000000000a2', 'manager@demo.fieldtrace'),
  ('00000000-0000-0000-0000-0000000000a3', 'tech@demo.fieldtrace'),
  ('00000000-0000-0000-0000-0000000000a4', 'casey@demo.fieldtrace');
update public.company_members m set user_id = u.id from auth.users u where u.email = m.invite_email;
select id as co from public.companies where is_demo \gset
select id as casey from public.company_members where invite_email = 'casey@demo.fieldtrace' \gset
select id as sam from public.company_members where invite_email = 'manager@demo.fieldtrace' \gset
select id as e_tg from public.equipment where serial_no = 'TG5-40912' \gset
select id as e_yoke from public.equipment where serial_no = 'Y7-2231' \gset
select c.id as client, s.id as site from public.clients c join public.sites s on s.client_id = c.id where c.name = 'Harbour Fabrication' \gset
insert into public.qualifications (company_id, member_id, scheme, method_code, level, cert_number, expires_on)
  values (:'co', :'casey', 'ISO 9712 (AINDT)', 'PT', 2, 'AU-2-3303', current_date + 900);
insert into public.consumables (company_id, product, manufacturer, method_codes, batch_no, expires_on) values
  (:'co', 'Red visible penetrant', 'Example Chem', '{PT}', 'PEN-2291', current_date + 300),
  (:'co', 'Developer (non-aqueous)', 'Example Chem', '{PT}', 'DEV-1180', current_date - 5);
select id as c_pen from public.consumables where batch_no = 'PEN-2291' \gset
select id as c_dev_old from public.consumables where batch_no = 'DEV-1180' \gset
insert into public.jobs (company_id, client_id, site_id, title, status) values (:'co', :'client', :'site', 'Spool S-101 fabrication NDT', 'in_progress') returning id as job \gset
insert into public.job_members (job_id, member_id, company_id) values (:'job', :'casey', :'co');

set role authenticated;
\set as_admin   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}'', false)'
\set as_sam     'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}'', false)'
\set as_jordan  'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}'', false)'
\set as_casey   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}'', false)'

-- 1. Manager builds the job pack -----------------------------------------------------------------
:as_casey \g /dev/null
select test.fails('technician cannot add pack items directly',
  format($$insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope) values (%L, %L, 0, 'UT', 'ut_thickness', 'x')$$, :'co', :'job'), 'row-level security');
:as_sam \g /dev/null
insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope, standard, procedure, acceptance, extent)
  values (:'co', :'job', 0, 'UT', 'ut_thickness', 'Spool S-101 wall thickness', 'AS 4041', 'CN-UT-002 Rev 3', 'Min 5.0 mm', '10 points')
  returning id as i_ut \gset
insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope, standard, procedure, acceptance, extent)
  values (:'co', :'job', 0, 'MT', 'mt_results', 'Spool S-101 butt welds W1–W4', 'AS 4041', 'CN-MT-001 Rev 5', 'AS 4037 Table 9.1', '100%')
  returning id as i_mt \gset
insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope)
  values (:'co', :'job', 0, 'VT', 'vt_results', 'Spool S-102 welds') returning id as i_vt \gset
select test.ok('pack items numbered 1..3', (select array_agg(seq order by seq) = '{1,2,3}' from public.job_pack_items where job_id = :'job'));

-- 2. Technician changes the pack in the field ---------------------------------------------------------
:as_casey \g /dev/null
select test.fails('technique change needs a reason', format($$select public.pack_change_technique(%L, 'PT', 'pt_results', '')$$, :'i_mt'), 'Say why');
select public.pack_change_technique(:'i_mt', 'PT', 'pt_results', 'Spool is 316 stainless — non-magnetic, MT not possible', 'CN-PT-001 Rev 2') as i_pt \gset
select test.ok('MT line kept as replaced', (select status = 'replaced' from public.job_pack_items where id = :'i_mt'));
select test.ok('PT line created from it, scope and acceptance carried over',
  (select method_code = 'PT' and change_type = 'technique_change' and related_item_id = :'i_mt' and scope like 'Spool S-101 butt%'
          and acceptance = 'AS 4037 Table 9.1' and procedure = 'CN-PT-001 Rev 2' from public.job_pack_items where id = :'i_pt'));
select public.pack_add_item(:'job', 'PT', 'pt_results', 'W2 root area — confirm UT indication', 'Confirm suspected crack found by UT', 'supplementary', :'i_ut') as i_sup \gset
select public.pack_change_scope(:'i_vt', 'S-102 not delivered to workshop yet', null, true) \g /dev/null
select test.ok('scope change: item marked not done', (select status = 'not_done' and change_type = 'scope_change' from public.job_pack_items where id = :'i_vt'));
select test.fails('cannot start a worksheet on a not-done item', format('select public.start_worksheet(%L)', :'i_vt'), 'not done');
select test.ok('three field changes waiting for the manager', (select count(*) = 3 from public.pack_changes_to_review where job_id = :'job'));
select test.fails('technician cannot acknowledge changes', format($$select public.pack_acknowledge(%L, 'x')$$, :'i_pt'), 'Managers only');
:as_sam \g /dev/null
select public.pack_acknowledge(:'i_pt', 'Variation sent to client: PT in lieu of MT, same rate') \g /dev/null
select test.ok('acknowledged change leaves the review list', (select count(*) = 2 from public.pack_changes_to_review where job_id = :'job'));
:as_jordan \g /dev/null
select test.fails('technician not on the job cannot change the pack', format($$select public.pack_change_scope(%L, 'x', null, true)$$, :'i_ut'), 'not on this job');
select test.fails('technician not on the job cannot start a worksheet', format('select public.start_worksheet(%L)', :'i_ut'), 'not on this job');

-- 3. UT worksheet: readings + required test variables ----------------------------------------------------
:as_casey \g /dev/null
select public.start_worksheet(:'i_ut') as w_ut \gset
select test.ok('starting twice returns the same worksheet', public.start_worksheet(:'i_ut') = :'w_ut');
select test.ok('worksheet prefilled from the pack', (select content->>'procedure' = 'CN-UT-002 Rev 3' and content->>'acceptance' = 'Min 5.0 mm' and content ? 'test_date' from public.worksheets where id = :'w_ut'));
select test.ok('pack item now in progress', (select status = 'in_progress' from public.job_pack_items where id = :'i_ut'));
update public.worksheets set content = content || '{"nominal": "6.0", "min_allowed": "5.0"}' where id = :'w_ut';
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values
  (:'co', :'w_ut', 1, '{"location":"P1","value":5.9}'), (:'co', :'w_ut', 2, '{"location":"P2","value":5.6}'), (:'co', :'w_ut', 3, '{"location":"P3"}');
insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) values (:'co', :'w_ut', :'e_tg');
select test.ok('blank reading blocks completion', test.has_problem(:'w_ut', 'blank'));
select test.ok('missing test variables listed (couplant, probe, cal check…)',
  test.has_problem(:'w_ut', 'Record the couplant') and test.has_problem(:'w_ut', 'Record the probe') and test.has_problem(:'w_ut', 'calibration check'));
update public.worksheets set content = content || '{"temperature":"85","couplant":"Glycerine gel","probe":"Dual 5 MHz 10 mm","cal_block":"5-step CN-RB-03","cal_check":"Before 3.00/10.00 OK; after OK"}' where id = :'w_ut';
select test.ok('surface temperature outside limits flagged', test.has_problem(:'w_ut', 'Surface temperature is 85'));
update public.worksheets set content = content || '{"temperature":"24"}' where id = :'w_ut';
update public.worksheet_rows set data = data || '{"comment":"No access — clamp"}' where worksheet_id = :'w_ut' and seq = 3;
select test.ok('no problems once recorded', not exists (select 1 from public.worksheet_problems(:'w_ut')));
select public.complete_worksheet(:'w_ut') \g /dev/null
select test.ok('UT worksheet completed, locked, item done',
  (select w.status = 'completed' and w.locked_at is not null and p.status = 'done' from public.worksheets w join public.job_pack_items p on p.id = w.pack_item_id where w.id = :'w_ut'));
select test.fails('completed worksheet rows locked', format($$update public.worksheet_rows set data = '{"location":"P1","value":6}' where worksheet_id = %L and seq = 1$$, :'w_ut'), 'Locked');
select test.fails('completed worksheet header locked', format($$update public.worksheets set content = '{}' where id = %L$$, :'w_ut'), 'locked');
select test.fails('worksheet status cannot be set directly', format($$update public.worksheets set status = 'draft' where id = %L$$, :'w_ut'), 'locked');

-- 4. PT worksheet: light, temperature, dwell, consumables ------------------------------------------------
select public.start_worksheet(:'i_pt') as w_pt \gset
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values
  (:'co', :'w_pt', 1, '{"item":"W1","indication":"None","result":"Accept"}'),
  (:'co', :'w_pt', 2, '{"item":"W2","indication":"Linear","size":"6","comment":"Root toe"}');
insert into public.worksheet_equipment (company_id, worksheet_id, description) values (:'co', :'w_pt', 'Light meter LM-2, S/N 7781, cal due 03/2027');
select test.ok('results row with no Accept/Reject blocks completion', test.has_problem(:'w_pt', 'no result'));
select test.ok('consumables required for PT', test.has_problem(:'w_pt', 'No consumables listed'));
update public.worksheet_rows set data = data || '{"result":"Reject"}' where worksheet_id = :'w_pt' and seq = 2;
update public.worksheets set content = content || '{"penetrant_type":"Fluorescent","surface_temp":"8","dwell_time":"10","dev_time":"10","uv_intensity":"800","ambient_light":"15"}' where id = :'w_pt';
select test.ok('PT surface temperature below 10 °C flagged', test.has_problem(:'w_pt', 'Surface temperature is 8'));
select test.ok('fluorescent: UV-A below 1000 flagged', test.has_problem(:'w_pt', 'UV-A at surface is 800'));
select test.ok('fluorescent: white-light rule not applied', not test.has_problem(:'w_pt', 'White light'));
update public.worksheets set content = content || '{"penetrant_type":"Colour contrast (visible)","surface_temp":"22","white_light":"420"}' where id = :'w_pt';
select test.ok('visible: white light below 500 lx flagged, UV no longer required',
  test.has_problem(:'w_pt', 'White light at surface is 420') and not test.has_problem(:'w_pt', 'UV-A'));
update public.worksheets set content = content || '{"white_light":"780"}' where id = :'w_pt';
insert into public.worksheet_consumables (company_id, worksheet_id, consumable_id) values (:'co', :'w_pt', :'c_pen'), (:'co', :'w_pt', :'c_dev_old');
select test.ok('expired developer batch blocks completion', test.has_problem(:'w_pt', 'DEV-1180 expired'));
update public.worksheet_consumables set voided_at = now(), void_reason = 'Expired batch — replaced' where consumable_id = :'c_dev_old' and worksheet_id = :'w_pt';
insert into public.worksheet_consumables (company_id, worksheet_id, description, batch_no, expires_on) values (:'co', :'w_pt', 'Developer (non-aqueous)', 'DEV-1302', current_date + 200);
select test.ok('PT ready once fixed', not exists (select 1 from public.worksheet_problems(:'w_pt')));
select public.complete_worksheet(:'w_pt') \g /dev/null
select test.ok('consumable batches frozen at completion',
  (select count(*) = 2 and bool_and(snapshot ? 'batch_no') from public.worksheet_consumables where worksheet_id = :'w_pt' and voided_at is null));

select public.start_worksheet(:'i_sup') as w_sup \gset
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (:'co', :'w_sup', 1, '{"item":"W2 root","indication":"Linear","size":"6","result":"Reject"}');
insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) values (:'co', :'w_sup', :'e_yoke');
select test.ok('out-of-cal equipment blocks completion', test.has_problem(:'w_sup', 'Y7-2231'));

-- 5. One combined job report -------------------------------------------------------------------------
insert into public.reports (company_id, job_id, title, content) values (:'co', :'job', 'Spool S-101 — NDT report', '{"summary":"W2 rejected — linear indication at root toe."}')
  returning id as rep, report_number \gset
insert into public.report_sections (company_id, report_id, worksheet_id, seq) values (:'co', :'rep', :'w_ut', 1), (:'co', :'rep', :'w_pt', 2), (:'co', :'rep', :'w_sup', 3);
select test.ok('report numbered from job', :'report_number' like 'FT-%-R01');
select test.ok('incomplete worksheet blocks submitting', exists (select 1 from public.report_problems(:'rep') where problem ilike 'PT — W2 root%'));
update public.report_sections set voided_at = now(), void_reason = 'Supplementary to go in its own report' where report_id = :'rep' and worksheet_id = :'w_sup';
select public.submit_report(:'rep') \g /dev/null
select test.ok('submitted and locked', (select status = 'submitted' and locked_at is not null from public.reports where id = :'rep'));
select test.fails('sections locked once submitted', format($$insert into public.report_sections (company_id, report_id, worksheet_id, seq) values (%L, %L, %L, 9)$$, :'co', :'rep', :'w_sup'), 'Locked');
select test.fails('worksheet in a submitted report cannot be reopened', format($$select public.reopen_worksheet(%L, 'typo')$$, :'w_pt'), 'past draft');
select test.fails('technician cannot review', format('select public.review_report(%L, true)', :'rep'), 'reviewers');

:as_sam \g /dev/null
select test.fails('reviewer must be qualified in every method in the report', format('select public.review_report(%L, true)', :'rep'), 'qualification in PT');
reset role;
insert into public.qualifications (company_id, member_id, scheme, method_code, level, cert_number, expires_on)
  values (:'co', :'sam', 'ISO 9712 (AINDT)', 'PT', 3, 'AU-3-1003', current_date + 900);
set role authenticated;
:as_sam \g /dev/null
select public.review_report(:'rep', true, 'Checked against CN-UT-002 / CN-PT-001') \g /dev/null
:as_admin \g /dev/null
select public.issue_report(:'rep', 'Harbour Fab QA') as issue0 \gset
select test.ok('issued copy verifies', public.verify_issue(:'issue0'));
select test.ok('one report, two technique sections with their own technician, equipment and consumables',
  (select jsonb_array_length(snapshot->'sections') = 2
      and snapshot->'sections'->0->'method'->>'code' = 'UT' and snapshot->'sections'->1->'method'->>'code' = 'PT'
      and snapshot->'sections'->1->'technician'->'qualification'->>'cert_number' = 'AU-2-3303'
      and snapshot->'sections'->0->'equipment'->0->>'serial_no' = 'TG5-40912'
      and jsonb_array_length(snapshot->'sections'->1->'consumables') = 2
      and snapshot->'sections'->1->'content'->>'white_light' = '780'
      and jsonb_array_length(snapshot->'reviewer'->'qualifications') = 2
     from public.report_issues where id = :'issue0'));
select test.ok('client copy has no pack-change or audit data',
  (select not (snapshot::text ~* '(audit|void|non-magnetic|change_reason|replaced|DEV-1180)') from public.report_issues where id = :'issue0'));

-- 6. Revision: reopen a worksheet, fix, reissue -------------------------------------------------------
:as_sam \g /dev/null
select public.revise_report(:'rep', 'W2 repaired and re-tested') \g /dev/null
:as_casey \g /dev/null
select public.reopen_worksheet(:'w_pt', 'Add re-test of W2 after repair') \g /dev/null
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (:'co', :'w_pt', 3, '{"item":"W2 (after repair)","indication":"None","result":"Accept"}');
select public.complete_worksheet(:'w_pt') \g /dev/null
select public.submit_report(:'rep') \g /dev/null
:as_sam \g /dev/null
select public.review_report(:'rep', true) \g /dev/null
:as_admin \g /dev/null
select public.issue_report(:'rep', 'Harbour Fab QA') as issue1 \gset
select test.ok('both revisions kept; rev 0 unchanged',
  (select count(*) = 2 from public.report_issues where report_id = :'rep') and public.verify_issue(:'issue0')
  and (select jsonb_array_length(snapshot->'sections'->1->'rows') = 2 from public.report_issues where id = :'issue0'));
select test.ok('rev 1 has the re-test and the reason',
  (select jsonb_array_length(snapshot->'sections'->1->'rows') = 3 and revision_reason ilike '%repaired%' from public.report_issues where id = :'issue1'));

-- 7. Integrity ---------------------------------------------------------------------------------------------
select test.ok('audit chain intact', (select ok from public.verify_audit_chain(:'co')));
select test.ok('field changes in the audit trail with reasons',
  (select count(*) >= 3 from public.audit_entries where table_name = 'job_pack_items' and reason ~* '(Technique changed|Supplementary|Scope change)'));

reset role;
select case when ok then 'PASS' else 'FAIL' end || '  ' || name || coalesce(case when not ok then '  → ' || detail end, '') from test.results order by n;
select format('%s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
do $$ begin if exists (select 1 from test.results where not ok) then raise exception 'reports tests failed'; end if; end $$;
