-- Equipment register: status with reasons, assignment hand-over, effect on worksheets.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as casey from public.company_members where invite_email = 'casey@demo.fieldtrace' \gset
select id as jordan from public.company_members where invite_email = 'tech@demo.fieldtrace' \gset
select id as fd from public.equipment where serial_no = 'FD200-11873' \gset
set role authenticated;

:as_casey \g /dev/null
select test.fails('technician cannot quarantine equipment', format($$select public.set_equipment_status(%L, 'quarantined', 'x')$$, :'fd'), 'Managers only');
select test.fails('technician cannot assign equipment', format('select public.assign_equipment(%L, %L)', :'fd', :'casey'), 'Managers only');
:as_sam \g /dev/null
select test.fails('status change needs a reason', format($$select public.set_equipment_status(%L, 'quarantined', ' ')$$, :'fd'), 'reason');
select public.set_equipment_status(:'fd', 'quarantined', 'Damaged probe cable — failed daily check') \g /dev/null
select test.ok('quarantined equipment is not usable', (select not usable from public.equipment_status_now where id = :'fd'));
select test.ok('status change recorded with reason',
  exists (select 1 from public.audit_entries where record_id = :'fd' and changed_fields @> '{status}' and reason like 'Damaged probe cable%'));

-- Quarantined kit blocks a worksheet
select id as job from public.jobs where title like 'Digester 3%' \gset
select id as item from public.job_pack_items where job_id = :'job' order by seq limit 1 \gset
:as_casey \g /dev/null
select public.start_worksheet(:'item') as ws \gset
insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) values (:'co', :'ws', :'fd');
select test.ok('quarantined equipment blocks worksheet completion', test.has_problem(:'ws', 'FD200-11873'));
:as_sam \g /dev/null
select public.set_equipment_status(:'fd', 'in_service', 'Cable replaced, checked on V1 block') \g /dev/null
select test.ok('back in service → usable again', (select usable from public.equipment_status_now where id = :'fd') and not test.has_problem(:'ws', 'FD200-11873'));

-- Hand-over
select test.ok('held by Casey at start (demo data)', (select held_by = :'casey' from public.equipment_status_now where id = :'fd'));
select public.assign_equipment(:'fd', :'jordan') \g /dev/null
select test.ok('reassign closes the old assignment and opens a new one',
  (select held_by = :'jordan' from public.equipment_status_now where id = :'fd')
  and (select count(*) = 1 from public.equipment_assignments where equipment_id = :'fd' and assigned_to is null)
  and (select count(*) = 1 from public.equipment_assignments where equipment_id = :'fd' and member_id = :'casey' and assigned_to = current_date));
select public.assign_equipment(:'fd', null) \g /dev/null
select test.ok('returned to store', (select held_by is null from public.equipment_status_now where id = :'fd'));

-- Calibration
insert into public.calibrations (company_id, equipment_id, calibrated_on, due_on, provider, cert_number)
  values (:'co', :'fd', current_date, current_date + 365, 'Perth Cal Lab', 'PCL-60000');
select test.ok('new calibration becomes the current one', (select cal_due_on = current_date + 365 from public.equipment_status_now where id = :'fd'));
delete from public.calibrations where equipment_id = :'fd';
select test.ok('calibration records cannot be deleted (delete removes nothing)', (select count(*) = 2 from public.calibrations where equipment_id = :'fd'));
\i supabase/tests/report.sql
