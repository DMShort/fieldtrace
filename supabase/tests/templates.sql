-- UT weld, ET surface and MFL tank floor worksheets.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as job from public.jobs where title like 'Crane beam%' \gset
select id as casey from public.company_members where invite_email = 'casey@demo.fieldtrace' \gset
select id as fd from public.equipment where serial_no = 'FD200-11873' \gset
select id as fmx from public.equipment where serial_no = 'FMX-2207' \gset
select id as cp from public.equipment where serial_no = 'CP-02' \gset
insert into public.job_members (job_id, member_id, company_id) values (:'job', :'casey', :'co');
select test.ok('library has the new techniques', (select count(*) = 3 from public.technique_library where template in ('ut_weld','et_surface','mfl_floor')));
set role authenticated;

:as_sam \g /dev/null
insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope) values (:'co', :'job', 0, 'UT', 'ut_weld', 'CB-1 flange butt welds') returning id as i_utw \gset
insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope) values (:'co', :'job', 0, 'MFL', 'mfl_floor', 'TK-104 floor') returning id as i_mfl \gset
insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope) values (:'co', :'job', 0, 'ET', 'et_surface', 'CB-1 painted welds') returning id as i_et \gset

-- UT weld
:as_casey \g /dev/null
select public.start_worksheet(:'i_utw') as w_utw \gset
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (:'co', :'w_utw', 1, '{"item":"FW1","indication":"None","result":"Accept"}');
insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) values (:'co', :'w_utw', :'fd');
select test.ok('UT weld: sensitivity set-up required',
  test.has_problem(:'w_utw', 'reference sensitivity') and test.has_problem(:'w_utw', 'transfer correction') and test.has_problem(:'w_utw', 'scanning sensitivity') and test.has_problem(:'w_utw', 'probes'));
update public.worksheets set content = content || '{"thickness":"16","probes":"0° 5 MHz; 45°/60°/70° 4 MHz","couplant":"Gel","cal_block":"IIW V1, V2","reference":"DAC","ref_sensitivity":"48","transfer_correction":"4","scan_sensitivity":"Ref +6 dB","temperature":"70","cal_check":"OK before/after"}' where id = :'w_utw';
select test.ok('UT weld: 70 °C outside 0–60 flagged', test.has_problem(:'w_utw', 'Surface temperature is 70'));
update public.worksheets set content = content || '{"temperature":"28"}' where id = :'w_utw';
select public.complete_worksheet(:'w_utw') \g /dev/null
select test.ok('UT weld completed', (select status = 'completed' from public.worksheets where id = :'w_utw'));

-- MFL floor: Casey holds MFL L2 in the demo data
select public.start_worksheet(:'i_mfl') as w_mfl \gset
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values
  (:'co', :'w_mfl', 1, '{"item":"P7","location":"1200 / 3400","side":"Bottom","loss":"45","remaining":"3.3","result":"Repair"}'),
  (:'co', :'w_mfl', 2, '{"item":"P9","location":"800 / 600","side":"Top","loss":"22"}');
insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) values (:'co', :'w_mfl', :'fmx'), (:'co', :'w_mfl', :'cp');
select test.ok('MFL: threshold, cal plate, coverage, prove-up required',
  test.has_problem(:'w_mfl', 'reporting threshold') and test.has_problem(:'w_mfl', 'calibration plate') and test.has_problem(:'w_mfl', 'floor coverage') and test.has_problem(:'w_mfl', 'prove-up'));
select test.ok('MFL: row without a result blocks completion', test.has_problem(:'w_mfl', 'no result'));
update public.worksheet_rows set data = data || '{"result":"Monitor"}' where worksheet_id = :'w_mfl' and seq = 2;
update public.worksheets set content = content || '{"tank_id":"TK-104","nominal":"6","scanner":"Floormap-X FMX-2207","threshold":"120","cal_plate":"CP-02","sensitivity_check":"20% pit each pass","coverage":"92","prove_up":"UT of all ≥ threshold"}' where id = :'w_mfl';
select test.ok('MFL: threshold over 100% flagged', test.has_problem(:'w_mfl', 'Reporting threshold is 120'));
update public.worksheets set content = content || '{"threshold":"20"}' where id = :'w_mfl';
select public.complete_worksheet(:'w_mfl') \g /dev/null
select test.ok('MFL completed with Repair / Monitor results', (select status = 'completed' from public.worksheets where id = :'w_mfl'));

-- ET: Casey holds ET L2
select public.start_worksheet(:'i_et') as w_et \gset
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (:'co', :'w_et', 1, '{"item":"W3","indication":"Linear","length":"12","result":"Reject"}');
insert into public.worksheet_equipment (company_id, worksheet_id, description) values (:'co', :'w_et', 'ET instrument, S/N 3301, cal due 05/2027');
update public.worksheets set content = content || '{"instrument_setup":"Gain 52 dB","probe":"Pencil absolute","frequency":"100","reference_block":"0.5/1/2 mm notches","sensitivity_check":"1 mm = 80% FSH","cal_check":"OK"}' where id = :'w_et';
select test.ok('ET ready with settings recorded', not exists (select 1 from public.worksheet_problems(:'w_et')));
select public.complete_worksheet(:'w_et') \g /dev/null

-- One combined report across UT weld, MFL and ET
insert into public.reports (company_id, job_id, title) values (:'co', :'job', 'CB-1 / TK-104 NDT') returning id as rep \gset
insert into public.report_sections (company_id, report_id, worksheet_id, seq) values (:'co', :'rep', :'w_utw', 1), (:'co', :'rep', :'w_mfl', 2), (:'co', :'rep', :'w_et', 3);
select public.submit_report(:'rep') \g /dev/null
:as_sam \g /dev/null
select public.review_report(:'rep', true) \g /dev/null
:as_admin \g /dev/null
select public.issue_report(:'rep', 'Client') as iss \gset
select test.ok('issued report has all three sections with their own columns',
  (select jsonb_array_length(snapshot->'sections') = 3
      and snapshot->'sections'->1->'rows'->0->>'remaining' = '3.3'
      and snapshot->'sections'->0->'content'->>'transfer_correction' = '4'
      and snapshot->'sections'->2->'content'->>'frequency' = '100'
      and jsonb_array_length(snapshot->'reviewer'->'qualifications') = 3
     from public.report_issues where id = :'iss'));
\i supabase/tests/report.sql
