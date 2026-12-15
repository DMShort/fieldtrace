-- Company test-condition limits.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as job from public.jobs where title like 'Crane beam%' \gset
select id as casey from public.company_members where invite_email = 'casey@demo.fieldtrace' \gset
select id as lm from public.equipment where serial_no = 'LM2-7781' \gset
select id as pen from public.consumables where batch_no = 'PEN-2291' \gset
insert into public.job_members (job_id, member_id, company_id) values (:'job', :'casey', :'co');
insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope) values (:'co', :'job', 0, 'PT', 'pt_results', 'CB-1 welds') returning id as item \gset
set role authenticated;

-- A PT worksheet that passes the default rules
:as_casey \g /dev/null
select public.start_worksheet(:'item') as ws \gset
update public.worksheets set content = content || '{"penetrant_type":"Colour contrast (visible)","surface_temp":"22","dwell_time":"10","dev_time":"10","white_light":"780"}' where id = :'ws';
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (:'co', :'ws', 1, '{"item":"W1","result":"Accept"}');
insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) values (:'co', :'ws', :'lm');
insert into public.worksheet_consumables (company_id, worksheet_id, consumable_id) values (:'co', :'ws', :'pen');
select test.ok('passes the default limits', not exists (select 1 from public.worksheet_problems(:'ws')));
select test.fails('technician cannot change limits',
  format($$select public.set_company_rule(%L, 'pt_results', 'white_light', 'White light at surface', true, 1000, null, 'lx', 'penetrant_type', 'Colour contrast (visible)', 'x')$$, :'co'), 'Only admins');

-- Company tightens white light to 1000 lx for visible PT (e.g. a client spec)
:as_sam \g /dev/null
select test.fails('reason required', format($$select public.set_company_rule(%L, 'pt_results', 'white_light', 'White light', true, 1000, null, 'lx', 'penetrant_type', 'Colour contrast (visible)', '')$$, :'co'), 'reason');
select public.set_company_rule(:'co', 'pt_results', 'white_light', 'White light at surface', true, 1000, null, 'lx', 'penetrant_type', 'Colour contrast (visible)', 'CN-PT-001 Rev 2 cl. 6.3 — client spec WA-QS-11') as r_wl \gset
select test.ok('tighter company limit applies', test.has_problem(:'ws', 'White light at surface is 780'));
select test.ok('tighter limit not flagged as looser', (select not looser and source = 'company' from public.effective_rules(:'co') where template = 'pt_results' and key = 'white_light'));
select test.ok('fluorescent UV rule unaffected by the visible-light override', (select source = 'default' from public.effective_rules(:'co') where template = 'pt_results' and key = 'uv_intensity'));

-- Company adds a requirement that has no default
select public.set_company_rule(:'co', 'pt_results', 'removal', 'Excess removal method', true, null, null, null, null, null, 'CN-PT-001 Rev 2 cl. 7.1') \g /dev/null
select test.ok('new company requirement enforced', test.has_problem(:'ws', 'Record the excess removal method'));

-- Loosening is allowed but flagged
select public.set_company_rule(:'co', 'pt_results', 'surface_temp', 'Surface temperature', true, 5, 60, '°C', null, null, 'Procedure qualified for 5–60 °C (CN-PT-001 App. B)') \g /dev/null
select test.ok('looser-than-default flagged', (select looser from public.effective_rules(:'co') where template = 'pt_results' and key = 'surface_temp'));
:as_casey \g /dev/null
update public.worksheets set content = content || '{"surface_temp":"55","white_light":"1200","removal":"Solvent"}' where id = :'ws';
select test.ok('looser company limit applies — 55 °C accepted, passes company limits', not exists (select 1 from public.worksheet_problems(:'ws')));

-- Reset back to default
:as_sam \g /dev/null
select public.set_company_rule(:'co', 'pt_results', 'white_light', 'White light at surface', true, 1100, null, 'lx', 'penetrant_type', 'Colour contrast (visible)', 'Client spec revised') \g /dev/null
select test.ok('replacing a limit keeps one active row and voids the old one',
  (select count(*) filter (where voided_at is null) = 1 and count(*) filter (where void_reason like 'Replaced:%') = 1
     from public.template_rules where company_id = :'co' and key = 'white_light'));
select (select rule_id from public.effective_rules(:'co') where template = 'pt_results' and key = 'surface_temp') as r_temp \gset
select public.reset_company_rule(:'r_temp', 'Back to standard range') \g /dev/null
select test.ok('reset returns to default', (select source = 'default' and max_value = 50 from public.effective_rules(:'co') where template = 'pt_results' and key = 'surface_temp'));
select test.ok('default limit applies again', test.has_problem(:'ws', 'Surface temperature is 55'));
select test.ok('limit changes in the audit trail with reasons',
  (select count(*) >= 3 from public.audit_entries where table_name = 'template_rules' and reason ~ '(CN-PT-001|standard range)'));

-- Another company isn't affected
reset role;
select ft.provision_company('Other NDT', 'admin@other.test', 'Oscar', '{}') as other \gset
select test.ok('other company keeps defaults', (select bool_and(source = 'default') from public.effective_rules(:'other')) is not false
  and not exists (select 1 from public.template_rules where company_id = :'other'));
\i supabase/tests/report.sql
