-- Procedures register, client-specific library entries, procedure limits and procedure-aware VoCs.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as job from public.jobs where title like 'Digester 3%' \gset
select id as westbay from public.clients where name = 'Westbay Alumina' \gset
select id as ut3 from public.procedures where number = 'CN-UT-002' and revision = '3' \gset
select id as wa from public.procedures where number = 'WA-UT-004' \gset
select id as hf from public.procedures where number = 'HF-MT-01' \gset
select id as lib_ut from public.technique_library where name = 'UT thickness survey — pressure equipment' \gset

select test.ok('demo: client procedure, revision history, library linked',
  (select status from public.procedures where number = 'CN-UT-002' and revision = '2') = 'superseded'
  and (select client_id from public.procedures where id = :'wa') = :'westbay'
  and (select procedure from public.technique_library where id = :'lib_ut') = 'CN-UT-002 Rev 3'
  and (select count(*) from public.technique_library where client_id = :'westbay') = 1);
select test.ok('digester pack items use the Westbay procedure',
  (select bool_and(procedure_id = :'wa' and procedure = 'WA-UT-004 Rev 2') from public.job_pack_items where job_id = :'job'));

set role authenticated;
-- Creating and approving ------------------------------------------------------------------------------
:as_jordan;
select test.fails('technician cannot add procedures', format($$insert into public.procedures (company_id, number, revision, title, method_code) values (%L, 'X', '1', 'X', 'PT')$$, :'co'), 'row-level security');
:as_admin;
insert into public.procedures (company_id, number, revision, title, method_code, standard)
values (:'co', 'CN-PT-009', '1', 'PT — stainless welds', 'PT', 'AS 2062') returning id as pt \gset
select test.fails('cannot insert as approved', format($$insert into public.procedures (company_id, number, revision, title, method_code, status) values (%L, 'Y', '1', 'Y', 'PT', 'approved')$$, :'co'), 'starts as a draft');
select test.fails('cannot approve by editing the status', format($$update public.procedures set status = 'approved' where id = %L$$, :'pt'), 'Approve / Revise');
update public.procedures set title = 'PT — stainless and duplex welds' where id = :'pt';
insert into public.procedure_rules (company_id, procedure_id, template, key, label, min_value, max_value, unit)
values (:'co', :'pt', 'pt_visible', 'surface_temp', 'Surface temperature', 10, 50, '°C');
select test.ok('draft can be edited, limits added', (select title from public.procedures where id = :'pt') = 'PT — stainless and duplex welds');
select test.fails('admin with no Level 3 needs an external L3', format('select public.approve_procedure(%L)', :'pt'), 'Level 3');
select public.approve_procedure(:'pt', 'J. Citizen, AINDT L3 PT #3-4471');
select test.ok('external Level 3 recorded', (select status || '|' || approved_external from public.procedures where id = :'pt') = 'approved|J. Citizen, AINDT L3 PT #3-4471');
select test.fails('approved procedure is locked', format($$update public.procedures set title = 'x' where id = %L$$, :'pt'), 'make a new revision');
select test.fails('approved limits are locked', format($$insert into public.procedure_rules (company_id, procedure_id, template, key, label) values (%L, %L, 'pt_visible', 'x', 'X')$$, :'co', :'pt'), 'new revision');
select test.fails('controlled copy frozen once approved',
  format($$insert into public.attachments (company_id, record_table, record_id, path, file_name, mime, size_bytes, sha256) values (%L, 'procedures', %L, %L, 'p.pdf', 'application/pdf', 10, repeat('a', 64))$$, :'co', :'pt', :'co' || '/procedures/p.pdf'), 'can''t be changed');

-- Revising -------------------------------------------------------------------------------------------------
:as_sam;
select public.revise_procedure(:'ut3', '4', 'Couplant temperature range tightened') as ut4 \gset
select test.fails('only one draft revision at a time', format($$select public.revise_procedure(%L, '5', 'x')$$, :'ut3'), 'already a draft');
insert into public.procedure_rules (company_id, procedure_id, template, key, label, min_value, max_value, unit)
values (:'co', :'ut4', 'ut_thickness', 'temperature', 'Surface temperature', 0, 45, '°C');
select test.fails('draft revision cannot go on a job', format($$insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope, procedure_id) values (%L, %L, 0, 'UT', 'ut_thickness', 'x', %L)$$, :'co', :'job', :'ut4'), 'still a draft');
select public.approve_procedure(:'ut4');
select test.ok('Sam (UT Level 3) approves in-house; Rev 3 superseded',
  (select status from public.procedures where id = :'ut4') = 'approved' and (select status || '|' || superseded_by from public.procedures where id = :'ut3') = 'superseded|' || :'ut4'
  and (select approved_external is null from public.procedures where id = :'ut4'));
select test.ok('library entry moved to the new revision', (select procedure_id || '|' || procedure from public.technique_library where id = :'lib_ut') = :'ut4' || '|CN-UT-002 Rev 4');
select test.fails('superseded revision cannot go on new work', format($$insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope, procedure_id) values (%L, %L, 0, 'UT', 'ut_thickness', 'x', %L)$$, :'co', :'job', :'ut3'), 'superseded');
select test.fails('procedure must match the method', format($$insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope, procedure_id) values (%L, %L, 0, 'MT', 'mt_visible', 'x', %L)$$, :'co', :'job', :'ut4'), 'is for UT');
insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope, procedure_id)
values (:'co', :'job', 0, 'UT', 'ut_thickness', 'Nozzle N5 — company procedure', :'ut4') returning id as item4 \gset
select test.ok('pack item gets the procedure text from the register', (select procedure from public.job_pack_items where id = :'item4') = 'CN-UT-002 Rev 4');
select public.withdraw_procedure(:'hf', 'Client moved to AS 1171 direct');
select test.fails('withdrawn procedure cannot go on new work', format($$insert into public.technique_library (company_id, name, method_code, template, procedure_id) values (%L, 'x', 'MT', 'mt_visible', %L)$$, :'co', :'hf'), 'withdrawn');

-- Limits from the procedure on the worksheet -----------------------------------------------------------------
:as_casey;
select public.start_worksheet((select id from public.job_pack_items where job_id = :'job' and procedure_id = :'wa' order by created_at limit 1)) as ws_wa \gset
select test.ok('worksheet limits come from the client procedure', (select source || '|' || max_value from public.worksheet_rules(:'ws_wa') where key = 'temperature') = 'procedure|50');
select test.ok('other limits still the defaults', (select source from public.worksheet_rules(:'ws_wa') where key = 'couplant') = 'default');
update public.worksheets set content = content || '{"temperature": "55"}' where id = :'ws_wa';
select test.ok('procedure limit enforced (55 °C over the client''s 50 °C)', exists (select 1 from public.worksheet_problems(:'ws_wa') p where p.problem like 'Surface temperature is 55%50%'));
select test.ok('Casey''s WA-UT-004 VoC counts for the Westbay procedure', not exists (select 1 from public.worksheet_problems(:'ws_wa') p where p.problem like '%VoC%'));

-- VoC to a different procedure doesn't count ---------------------------------------------------------------------
select public.start_worksheet(:'item4') as ws4 \gset
select test.ok('company procedure limits apply on the other item', (select max_value from public.worksheet_rules(:'ws4') where key = 'temperature') = 45);
select test.ok('VoC to WA-UT-004 does not cover CN-UT-002', exists (select 1 from public.worksheet_problems(:'ws4') p where p.problem = 'This client/site requires a current UT VoC for procedure CN-UT-002.'));
reset role;
insert into public.vocs (company_id, member_id, method_code, client_id, assessed_by, assessed_on, expires_on)
select :'co', id, 'UT', :'westbay', 'Westbay QA', current_date, current_date + 365 from public.company_members where invite_email = 'casey@demo.fieldtrace';
set role authenticated;
:as_casey;
select test.ok('a VoC with no procedure covers the method', not exists (select 1 from public.worksheet_problems(:'ws4') p where p.problem like '%VoC%'));
reset role;
select test.ok('approvals and revisions in the audit trail', (select count(*) from audit.log where table_name = 'procedures' and reason like 'Procedure CN-UT-002 Rev 4 approved%') >= 1
  and exists (select 1 from audit.log where reason = 'Procedure CN-UT-002 Rev 4 drafted: Couplant temperature range tightened'));

select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('procedures: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
