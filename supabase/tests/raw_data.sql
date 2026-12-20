-- Raw data module: verification checks, uncertainty budgets, worksheet links, cell history, module gate.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as tg from public.equipment where serial_no = 'TG5-40912' \gset
select id as wedge from public.equipment where serial_no = 'SW-05' \gset
select id as yoke from public.equipment where serial_no = 'Y7-2231' \gset
select id as job from public.jobs where title like 'Digester 3%' \gset
set role authenticated;

-- Pass/fail worked out, never typed
:as_casey \g /dev/null
insert into public.equipment_verifications (company_id, equipment_id, reference_id, points, passed) values (:'co', :'tg', :'wedge',
  '[{"label":"Step 2.50","reference":2.5,"measured":2.75,"tolerance":0.1,"unit":"mm"}]', true) returning id as bad \gset
select test.ok('out-of-tolerance check is a fail even if marked pass', (select not passed from public.equipment_verifications where id = :'bad'));
insert into public.equipment_verifications (company_id, equipment_id, points) values (:'co', :'yoke',
  '[{"label":"Lift","reference":4.5,"measured":5.2,"unit":"kg","mode":"at_least"}]') returning id as lift \gset
select test.ok('“at least” point passes above the reference', (select passed from public.equipment_verifications where id = :'lift'));
select test.fails('points must be complete', format($$insert into public.equipment_verifications (company_id, equipment_id, points) values (%L, %L, '[{"label":"x","reference":1}]')$$, :'co', :'tg'), 'needs a label');
select test.fails('reference standard can''t be the instrument itself', format($$insert into public.equipment_verifications (company_id, equipment_id, reference_id, points) values (%L, %L, %L, '[{"label":"x","reference":1,"measured":1,"tolerance":0.1}]')$$, :'co', :'tg', :'tg'), 'check');
select test.ok('technician recorded as the checker', (select checked_by = (select id from public.company_members where invite_email = 'casey@demo.fieldtrace') from public.equipment_verifications where id = :'lift'));
select test.ok('audited', exists (select 1 from public.audit_entries where record_id = :'lift' and action = 'INSERT'));
reset role;
select set_config('ft.workflow', 'on', false), set_config('ft.change_reason', 'Test: age the record', false) \g /dev/null
update public.equipment_verifications set created_at = now() - interval '2 days' where id = :'lift';
select set_config('ft.workflow', '', false) \g /dev/null
set role authenticated;
:as_casey \g /dev/null
select test.fails('old checks can''t be edited, only voided', format($$update public.equipment_verifications set points = '[{"label":"Lift","reference":4.5,"measured":4.0,"unit":"kg","mode":"at_least"}]' where id = %L$$, :'lift'), 'within an hour');

-- Budgets
:as_casey \g /dev/null
select test.fails('technicians can''t write budgets', format($$insert into public.uncertainty_budgets (company_id, name, method_code, components) values (%L, 'x', 'UT', '[]')$$, :'co'), 'row-level security');
:as_sam \g /dev/null
insert into public.uncertainty_budgets (company_id, name, method_code, components, status) values (:'co', 'VT budget', 'VT', '[{"source":"Resolution","value":0.1,"distribution":"rectangular"}]', 'approved') returning id as mb \gset
select test.ok('new budgets always start as drafts', (select status = 'draft' from public.uncertainty_budgets where id = :'mb'));
select test.ok('U from components (normal k=2, rectangular, standard)',
  (public.budget_result('[{"source":"a","value":0.02,"distribution":"normal","k":2},{"source":"b","value":0.0173205,"distribution":"rectangular"},{"source":"c","value":0.01,"distribution":"standard"}]', 2) ->> 'U')::numeric between 0.0346 and 0.0347);
select id as ub from public.uncertainty_budgets where name = 'UT thickness — dual probe gauge' \gset
select test.fails('approved budget is frozen', format($$update public.uncertainty_budgets set coverage_k = 3 where id = %L$$, :'ub'), 'frozen');
select public.revise_budget(:'ub') as v2 \gset
select test.ok('new version is a draft copy, v2', (select version = 2 and status = 'draft' and previous_id = :'ub' from public.uncertainty_budgets where id = :'v2'));
select public.approve_budget(:'v2') \g /dev/null
select test.ok('a current UT Level 3 approves v2; v1 superseded',
  (select status from public.uncertainty_budgets where id = :'v2') = 'approved' and (select status from public.uncertainty_budgets where id = :'ub') = 'superseded');
select test.fails('manager with only VT Level 2 can''t approve the VT budget', format('select public.approve_budget(%L)', :'mb'), 'Level 3');
:as_admin \g /dev/null
select test.fails('admin must name the external Level 3', format('select public.approve_budget(%L)', :'mb'), 'Level 3');
select public.approve_budget(:'mb', 'J. Smith, AINDT L3 VT 1234') \g /dev/null
select test.ok('admin records external Level 3 approval, named in the audit trail',
  (select status from public.uncertainty_budgets where id = :'mb') = 'approved' and exists (select 1 from public.audit_entries where record_id = :'mb' and reason like '%J. Smith%'));

-- Worksheet: links, status, cell history
:as_casey \g /dev/null
select public.start_worksheet((select id from public.job_pack_items where job_id = :'job' order by seq limit 1)) as ws \gset
select test.ok('with the Raw data module a worksheet is a raw data sheet (site)', (select entry from public.worksheets where id = :'ws') = 'site');
insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) values (:'co', :'ws', :'tg');
select test.ok('a failed check today shows as the latest, not hidden behind an earlier pass', (public.worksheet_verification_status(:'ws') -> 0 -> 'same_day' ->> 'id') = :'bad');
update public.equipment_verifications set voided_at = now(), void_reason = 'Probe not zeroed — rechecked' where id = :'bad';
select public.worksheet_verification_status(:'ws') as st \gset
select test.ok('status: today''s passing check found, nothing linked yet', (:'st'::jsonb -> 0 -> 'same_day' ->> 'passed')::boolean and jsonb_array_length(:'st'::jsonb -> 0 -> 'linked') = 0);
insert into public.worksheet_verifications (company_id, worksheet_id, verification_id) values (:'co', :'ws', (:'st'::jsonb -> 0 -> 'same_day' ->> 'id')::uuid);
select test.ok('linked as the before check', (public.worksheet_verification_status(:'ws') -> 0 -> 'linked' -> 0 ->> 'stage') = 'before');
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (:'co', :'ws', 1, '{"location":"A1","value":"12.1"}') returning id as r1 \gset
update public.worksheet_rows set data = '{"location":"A1","value":"12.3"}' where id = :'r1';
select public.worksheet_cell_history(:'ws') as h \gset
select test.ok('cell history: added, then 12.1 → 12.3 by Casey',
  jsonb_array_length(:'h'::jsonb) = 2 and (:'h'::jsonb -> 1 -> 'changes' -> 'value' ->> 'from') = '12.1' and (:'h'::jsonb -> 1 -> 'changes' -> 'value' ->> 'to') = '12.3'
  and (:'h'::jsonb -> 1 ->> 'by') = 'Casey Nguyen' and not (:'h'::jsonb -> 1 -> 'changes') ? 'location');

-- Module gate
reset role;
update public.company_modules set active = false where company_id = :'co' and module_key = 'raw_data';
set role authenticated;
:as_sam \g /dev/null
select test.ok('without the module: nothing visible', not exists (select 1 from public.equipment_verifications) and not exists (select 1 from public.uncertainty_budgets));
select test.fails('without the module: no cell history', format('select public.worksheet_cell_history(%L)', :'ws'), 'Not allowed');
:as_casey \g /dev/null
select public.start_worksheet((select id from public.job_pack_items where job_id = :'job' order by seq offset 1 limit 1)) as ws2 \gset
select test.ok('without the module: results are marked as entered in the office', (select entry from public.worksheets where id = :'ws2') = 'office');
select test.fails('and can''t be relabelled as a raw data sheet', format('update public.worksheets set entry = %L where id = %L', 'site', :'ws2'), 'change only through');
select test.ok('existing raw data sheets keep their label', (select entry from public.worksheets where id = :'ws') = 'site');

select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('raw data: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
