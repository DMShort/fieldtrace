-- Sales, demo and vendor admin (plus the offline timesheet timer).
--
--  1. Timer with device time: start_activity_at / stop_activity_at. Online the app sends no time and the
--     server clock is used; with no signal the taps are queued and sent later with the time on the device.
--  2. Self-resetting demo: ft.seed_demo() builds the demo company; ft.reset_demo() removes the demo company's
--     records and builds it again (run nightly by pg_cron where available). The audit log is append-only and is
--     never deleted, even for the demo: old demo entries stay, under the old demo company id.
--  3. Vendor console (DS Technical): vendor admins by email; list customers, create a hosted company and
--     invite its admin, switch modules / expiry, register licence keys issued for self-hosted and local installs.
--  4. Sales enquiries from the public sales page (anyone may submit, with limits; only the vendor reads them).

-- 1. Timer ------------------------------------------------------------------------------------------------------
create or replace function ft.clock_time(p_at timestamptz)
returns timestamptz language plpgsql stable set search_path = '' as $$
begin
  if p_at is null then return now(); end if;
  if p_at > now() + interval '5 minutes' then raise exception 'The time on this device is ahead of the real time — check the phone''s clock.'; end if;
  if p_at < now() - interval '14 days' then raise exception 'That clock tap is more than 14 days old — add the time by hand instead.'; end if;
  return p_at;
end $$;

create or replace function public.start_activity_at(p_activity public.time_activity, p_job uuid default null, p_notes text default null, p_at timestamptz default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_member uuid; v_company uuid; v_id uuid; v_at timestamptz := ft.clock_time(p_at); v_open record;
begin
  select m.id, m.company_id into v_member, v_company from public.company_members m
   where m.user_id = auth.uid() and m.active
     and (p_job is null or m.company_id = (select company_id from public.jobs where id = p_job))
   limit 1;
  if v_member is null then raise exception 'Not signed in to a company.'; end if;
  if p_job is not null and not ft.can_edit_job(p_job) then raise exception 'You''re not on that job.'; end if;
  select * into v_open from public.time_entries where member_id = v_member and ended_at is null and voided_at is null limit 1;
  if v_open.id is not null then
    if v_open.started_at >= v_at then raise exception 'The running timer started after this tap — check the order of your times.'; end if;
    update public.time_entries set ended_at = v_at where id = v_open.id;
  end if;
  insert into public.time_entries (company_id, member_id, job_id, activity, started_at, notes, source)
  values (v_company, v_member, p_job, p_activity, v_at, nullif(trim(p_notes), ''), 'timer')
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.stop_activity_at(p_at timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_at timestamptz := ft.clock_time(p_at); v_open record;
begin
  select t.* into v_open from public.time_entries t join public.company_members m on m.id = t.member_id
   where m.user_id = auth.uid() and t.ended_at is null and t.voided_at is null limit 1;
  if v_open.id is null then return; end if;              -- nothing running (already stopped)
  if v_open.started_at >= v_at then raise exception 'The timer started after this stop — check the order of your times.'; end if;
  update public.time_entries set ended_at = v_at where id = v_open.id;
end $$;

-- 2. Demo -------------------------------------------------------------------------------------------------------
-- public_demo: the shared demo on the website (set by ft.reset_demo). A local demo for development isn't.
alter table public.companies add column public_demo boolean not null default false;
create or replace function ft.seed_demo()
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  co uuid; admin uuid; mgr uuid; t1 uuid; t2 uuid; t3 uuid;
  c1 uuid; c2 uuid; c3 uuid; s1 uuid; s2 uuid; s3 uuid; s4 uuid;
  e1 uuid; e2 uuid; e3 uuid; j1 uuid;
begin
  co := ft.provision_company('Coastline NDT (Demo)', 'admin@demo.fieldtrace', 'Alex Morgan',
                             '{raw_data,timesheets,commercial,equipment}', null);
  update public.companies set is_demo = true, abn = '00 000 000 000', phone = '08 9000 0000',
         email = 'office@coastline-ndt.example', address = '1 Example Way, Kwinana WA 6167'
   where id = co;
  select id into admin from public.company_members where company_id = co and invite_email = 'admin@demo.fieldtrace';

  insert into public.company_members (company_id, invite_email, full_name, roles, is_technician, employee_no)
    values (co, 'manager@demo.fieldtrace', 'Sam Patel', '{manager,reviewer}', true, 'E002') returning id into mgr;
  insert into public.company_members (company_id, invite_email, full_name, roles, is_technician, employee_no)
    values (co, 'tech@demo.fieldtrace', 'Jordan Lee', '{technician}', true, 'E014') returning id into t1;
  insert into public.company_members (company_id, invite_email, full_name, roles, is_technician, employee_no)
    values (co, 'casey@demo.fieldtrace', 'Casey Nguyen', '{technician}', true, 'E021') returning id into t2;
  insert into public.company_members (company_id, invite_email, full_name, roles, is_technician, employee_no)
    values (co, 'riley@demo.fieldtrace', 'Riley Brooks', '{technician}', true, 'E030') returning id into t3;

  -- Qualifications: a mix of current, expiring soon and expired
  insert into public.qualifications (company_id, member_id, scheme, method_code, level, sector, cert_number, issued_on, expires_on) values
    (co, mgr, 'ISO 9712 (AINDT)', 'UT', 3, 'Multi-sector', 'AU-3-1001', current_date - 700, current_date + 1100),
    (co, mgr, 'ISO 9712 (AINDT)', 'MT', 3, 'Multi-sector', 'AU-3-1002', current_date - 700, current_date + 1100),
    (co, t1,  'ISO 9712 (AINDT)', 'UT', 2, 'Welds',        'AU-2-2201', current_date - 1500, current_date + 25),
    (co, t1,  'ISO 9712 (AINDT)', 'MT', 2, 'Multi-sector', 'AU-2-2202', current_date - 900, current_date + 900),
    (co, t1,  'ISO 9712 (AINDT)', 'PT', 2, 'Multi-sector', 'AU-2-2203', current_date - 1900, current_date - 10),
    (co, t2,  'ISO 9712 (AINDT)', 'UT', 2, 'Welds',        'AU-2-3301', current_date - 300, current_date + 1500),
    (co, t2,  'ISO 9712 (AINDT)', 'ET', 2, 'Tubes',        'AU-2-3302', current_date - 300, current_date + 1500),
    (co, t2,  'ISO 9712 (AINDT)', 'MT', 2, 'Multi-sector', 'AU-2-3304', current_date - 300, current_date + 1500),
    (co, t2,  'ISO 9712 (AINDT)', 'PT', 2, 'Multi-sector', 'AU-2-3303', current_date - 300, current_date + 1500),
    (co, mgr, 'ISO 9712 (AINDT)', 'PT', 3, 'Multi-sector', 'AU-3-1003', current_date - 700, current_date + 1100),
    (co, mgr, 'ISO 9712 (AINDT)', 'VT', 2, 'Welds',        'AU-2-1004', current_date - 700, current_date + 1100),
    (co, mgr, 'ISO 9712 (AINDT)', 'MFL', 3, 'Tank floors', 'AU-3-1005', current_date - 700, current_date + 1100),
    (co, mgr, 'ISO 9712 (AINDT)', 'ET', 3, 'Multi-sector', 'AU-3-1006', current_date - 700, current_date + 1100),
    (co, t2,  'ISO 9712 (AINDT)', 'MFL', 2, 'Tank floors', 'AU-2-3305', current_date - 300, current_date + 1500),
    (co, t2,  'ISO 9712 (AINDT)', 'PAUT', 2, 'Welds', 'AU-2-3306', current_date - 300, current_date + 1500),
    (co, t2,  'ISO 9712 (AINDT)', 'TOFD', 2, 'Welds', 'AU-2-3307', current_date - 300, current_date + 1500),
    (co, t2,  'In-house (CN-VB-001)', 'VBOX', 2, 'Tanks', 'CN-VB-0021', current_date - 300, current_date + 400),
    (co, mgr, 'CSWIP 3.1', 'WI', 2, 'Welding inspector', 'CSWIP-3.1-77120', current_date - 500, current_date + 1300),
    (co, mgr, 'ISO 9712 (AINDT)', 'PAUT', 3, 'Welds', 'AU-3-1007', current_date - 700, current_date + 1100),
    (co, mgr, 'ISO 9712 (AINDT)', 'TOFD', 3, 'Welds', 'AU-3-1008', current_date - 700, current_date + 1100),
    (co, mgr, 'In-house (CN-VB-001)', 'VBOX', 3, 'Tanks', 'CN-VB-0002', current_date - 700, current_date + 400),
    (co, t3,  'PCN',              'MT', 2, 'Welds',        'PCN-77881', current_date - 400, current_date + 1400),
    (co, t3,  'PCN',              'PT', 2, 'Welds',        'PCN-77882', current_date - 400, current_date + 1400);

  insert into public.eye_tests (company_id, member_id, tested_on, expires_on, near_vision_pass, near_vision_detail, colour_vision_pass, examiner) values
    (co, mgr, current_date - 100, current_date + 265, true, 'Jaeger J1 at 30 cm', true, 'Kwinana Optometry'),
    (co, t1,  current_date - 200, current_date + 165, true, 'Jaeger J1 at 30 cm', true, 'Kwinana Optometry'),
    (co, t2,  current_date - 340, current_date + 25,  true, 'Jaeger J1 at 30 cm', true, 'Rockingham Eye Care'),
    (co, t3,  current_date - 400, current_date - 35,  true, 'Jaeger J1 at 30 cm', true, 'Rockingham Eye Care');

  insert into public.clients (company_id, name, billing_email, requires_voc) values
    (co, 'Westbay Alumina', 'accounts@westbay.example', true) returning id into c1;
  insert into public.clients (company_id, name, billing_email) values
    (co, 'Harbour Fabrication', 'ap@harbourfab.example') returning id into c2;
  insert into public.clients (company_id, name, billing_email) values
    (co, 'Southern Power Generation', 'invoices@spg.example') returning id into c3;
  insert into public.sites (company_id, client_id, name, address) values
    (co, c1, 'Refinery — Digestion', 'Westbay Rd, Pinjarra WA') returning id into s1;
  insert into public.sites (company_id, client_id, name, address) values
    (co, c1, 'Refinery — Calcination', 'Westbay Rd, Pinjarra WA') returning id into s2;
  insert into public.sites (company_id, client_id, name, address) values
    (co, c2, 'Workshop', 'Henderson WA') returning id into s3;
  insert into public.sites (company_id, client_id, name, address) values
    (co, c3, 'Unit 2 Boiler House', 'Collie WA') returning id into s4;

  insert into public.vocs (company_id, member_id, method_code, client_id, procedure_ref, assessed_by, assessed_on, expires_on) values
    (co, mgr, 'UT', c1, 'WA-UT-004', 'Westbay QA', current_date - 60, current_date + 670),
    (co, t2,  'UT', c1, 'WA-UT-004', 'Westbay QA', current_date - 60, current_date + 670);

  insert into public.equipment (company_id, category, make, model, serial_no, asset_no, method_codes) values
    (co, 'Flaw detector', 'Example Instruments', 'FD-200', 'FD200-11873', 'CN-001', '{UT}') returning id into e1;
  insert into public.equipment (company_id, category, make, model, serial_no, asset_no, method_codes) values
    (co, 'Thickness gauge', 'Example Instruments', 'TG-5', 'TG5-40912', 'CN-007', '{UT}') returning id into e2;
  insert into public.equipment (company_id, category, make, model, serial_no, asset_no, method_codes) values
    (co, 'AC yoke', 'Magnetic Co', 'Y-7', 'Y7-2231', 'CN-012', '{MT}') returning id into e3;
  insert into public.calibrations (company_id, equipment_id, calibrated_on, due_on, provider, cert_number) values
    (co, e1, current_date - 120, current_date + 245, 'Perth Cal Lab', 'PCL-55120'),
    (co, e2, current_date - 340, current_date + 20, 'Perth Cal Lab', 'PCL-54011'),
    (co, e3, current_date - 400, current_date - 35, 'Perth Cal Lab', 'PCL-52987');
  insert into public.consumables (company_id, product, manufacturer, method_codes, batch_no, expires_on) values
    (co, 'Red visible penetrant', 'Example Chem', '{PT}', 'PEN-2291', current_date + 300),
    (co, 'Solvent remover', 'Example Chem', '{PT}', 'REM-0412', current_date + 420),
    (co, 'Non-aqueous developer', 'Example Chem', '{PT}', 'DEV-1302', current_date + 200),
    (co, 'Non-aqueous developer', 'Example Chem', '{PT}', 'DEV-1180', current_date - 5),
    (co, 'Black magnetic ink', 'Example Chem', '{MT}', 'MI-7731', current_date + 380),
    (co, 'White contrast paint', 'Example Chem', '{MT}', 'WCP-2210', current_date + 380),
    (co, 'Leak test bubble solution', 'Example Chem', '{VBOX}', 'LTS-0810', current_date + 250);
  insert into public.equipment (company_id, category, make, model, serial_no, asset_no, method_codes) values
    (co, 'MFL scanner', 'Example Instruments', 'Floormap-X', 'FMX-2207', 'CN-030', '{MFL}'),
    (co, 'Vacuum box', 'In-house', 'Flat 750 mm + gauge', 'VB-750-01', 'CN-040', '{VBOX}'),
    (co, 'Weld gauge', 'Example Tools', 'Cambridge', 'WG-118', 'CN-050', '{WI,VT}'),
    (co, 'Calibration plate', 'In-house', '6 mm, 20/40/60% pits', 'CP-02', 'CN-CP-02', '{MFL}');
  insert into public.calibrations (company_id, equipment_id, calibrated_on, due_on, provider, cert_number)
    select co, id, current_date - 90, current_date + 275, 'Perth Cal Lab', 'PCL-55900' from public.equipment where serial_no in ('FMX-2207', 'CP-02', 'VB-750-01', 'WG-118') and company_id = co;
  insert into public.equipment (company_id, category, make, model, serial_no, asset_no, method_codes)
    values (co, 'Light meter', 'Example Instruments', 'LM-2', 'LM2-7781', 'CN-020', '{MT,PT,VT}');
  insert into public.calibrations (company_id, equipment_id, calibrated_on, due_on, provider, cert_number)
    select co, id, current_date - 60, current_date + 300, 'Perth Cal Lab', 'PCL-56001' from public.equipment where serial_no = 'LM2-7781' and company_id = co;
  insert into public.equipment_assignments (company_id, equipment_id, member_id) values (co, e1, t2), (co, e2, t2), (co, e3, t3);

  insert into public.jobs (company_id, client_id, site_id, client_po, title, scope, status, planned_start, planned_end, lead_member_id)
    values (co, c1, s1, 'PO-448812', 'Digester 3 nozzle welds', 'UT of 24 nozzle-to-shell welds to WA-UT-004', 'in_progress', current_date - 2, current_date + 3, t2)
    returning id into j1;
  insert into public.job_members (job_id, member_id, company_id) values (j1, t2, co), (j1, mgr, co);
  insert into public.jobs (company_id, client_id, site_id, title, scope, status, planned_start, lead_member_id)
    values (co, c2, s3, 'Crane beam fabrication — MT', 'MT of fillet welds, AS/NZS 1554.1', 'scheduled', current_date + 4, t3);
  insert into public.jobs (company_id, client_id, site_id, title, status, planned_start, lead_member_id)
    values (co, c3, s4, 'Economiser tube thickness survey', 'reporting', current_date - 9, mgr);

  -- Technique library
  insert into public.technique_library (company_id, name, method_code, template, standard, procedure, acceptance, extent) values
    (co, 'UT thickness survey — pressure equipment', 'UT', 'ut_thickness', 'AS 3788', 'CN-UT-002 Rev 3', 'Client minimum allowable thickness', 'As per grid / TML list'),
    (co, 'MT — structural welds, AS/NZS 1554.1 SP', 'MT', 'mt_visible', 'AS/NZS 1554.1', 'CN-MT-001 Rev 5', 'AS/NZS 1554.1 Table 7.4 (SP)', '100% of welds listed'),
    (co, 'MT — pressure welds, AS 4037', 'MT', 'mt_visible', 'AS 4037', 'CN-MT-001 Rev 5', 'AS 4037 Table 9.1', '100%'),
    (co, 'PT — stainless / non-magnetic welds', 'PT', 'pt_visible', 'AS 2062', 'CN-PT-001 Rev 2', 'AS 4037 Table 9.1', '100% of welds listed'),
    (co, 'VT — weld visual, AS/NZS 1554.1', 'VT', 'vt_results', 'AS/NZS 1554.1', 'CN-VT-001 Rev 1', 'AS/NZS 1554.1 Table 6.2', '100%'),
    (co, 'UT — butt welds, AS 2207', 'UT', 'ut_weld', 'AS 2207', 'CN-UT-004 Rev 2', 'AS/NZS 1554.1 Table 7.4 (SP)', '100% of welds listed'),
    (co, 'ET — surface welds, through coating', 'ET', 'et_surface', 'AS ISO 17643', 'CN-ET-001 Rev 1', 'Client spec — report all linear indications', '100% of welds listed'),
    (co, 'MFL — tank floor scan', 'MFL', 'mfl_floor', 'EEMUA 159 / API 653', 'CN-MFL-001 Rev 3', 'Report ≥ 20% wall loss; prove up by UT', '100% scannable floor'),
    (co, 'MT — fluorescent, pressure welds', 'MT', 'mt_fluorescent', 'AS 4037', 'CN-MT-002 Rev 1', 'AS 4037 Table 9.1', '100%'),
    (co, 'PT — fluorescent, stainless welds', 'PT', 'pt_fluorescent', 'AS 4037', 'CN-PT-002 Rev 1', 'AS 4037 Table 9.1', '100%'),
    (co, 'UT — nozzle welds, AS 4037', 'UT', 'ut_nozzle', 'AS 2207', 'CN-UT-005 Rev 1', 'AS 4037 Table 9.3', '100% of nozzle welds'),
    (co, 'UT — castings', 'UT', 'ut_casting', 'AS 2574', 'CN-UT-008 Rev 1', 'Client quality level per drawing', 'Zones per drawing'),
    (co, 'ET — heat exchanger tubes (bobbin)', 'ET', 'et_tube', 'ASME V Art. 8', 'CN-ET-003 Rev 2', 'Plug ≥ 40% TW', '100% of open tubes'),
    (co, 'PAUT — butt welds', 'PAUT', 'paut_weld', 'ISO 13588', 'CN-PA-001 Rev 2', 'ISO 19285 AL2', '100% of welds listed'),
    (co, 'TOFD — butt welds', 'TOFD', 'tofd_weld', 'ISO 10863', 'CN-TF-001 Rev 1', 'ISO 15626 AL2', '100% of welds listed'),
    (co, 'VACBOX — tank floor seams', 'VBOX', 'vacbox', 'API 650', 'CN-VB-001 Rev 2', 'No leaks', '100% of floor welds'),
    (co, 'Weld inspection — fit-up', 'WI', 'wi_fitup', 'AS/NZS 1554.1', 'ITP-STR-01', 'WPS tolerances', 'All joints before welding'),
    (co, 'Weld inspection — new welds (visual)', 'WI', 'wi_new_weld', 'AS/NZS 1554.1', 'ITP-STR-01', 'AS/NZS 1554.1 Table 6.2 (SP)', '100%'),
    (co, 'Weld inspection — welder qualification', 'WI', 'wi_welder_qual', 'AS/NZS 2980', 'CN-WQ-001 Rev 1', 'AS/NZS 2980', 'Per test piece'),
    (co, 'Weld inspection — QA / document review', 'WI', 'wi_qa', 'Project spec', 'ITP-STR-01', 'Per ITP', 'Package');

  -- Job pack for the digester job
  insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope, standard, procedure, acceptance, extent) values
    (co, j1, 0, 'UT', 'ut_thickness', 'Digester 3 shell — course 2 grid', 'AS 3788', 'CN-UT-002 Rev 3', 'Min allowable 10.5 mm', '24-point grid'),
    (co, j1, 0, 'UT', 'ut_thickness', 'Nozzles N1–N4 — 4 points each', 'AS 3788', 'CN-UT-002 Rev 3', 'Min allowable 10.5 mm', '16 points');

  -- Charge-out rates (made-up figures) and invoice details
  update public.companies set payment_details = 'Demo Bank · BSB 000-000 · Account 00000000 · Ref: invoice number',
         quote_terms = 'Rates exclude GST. Quote valid 30 days. Standby charged at the ordinary rate. Minimum 4 hours per call-out.'
   where id = co;
  declare rc uuid;
  begin
    insert into public.rate_cards (company_id, name, notes) values (co, 'Standard rates 2027', 'Default charge-out rates') returning id into rc;
    insert into public.rate_items (company_id, rate_card_id, kind, band, description, unit, rate) values
      (co, rc, 'labour', 'ordinary', 'NDT technician — ordinary time', 'hour', 125),
      (co, rc, 'labour', 'overtime', 'NDT technician — overtime', 'hour', 175),
      (co, rc, 'labour', 'weekend', 'NDT technician — weekend', 'hour', 190),
      (co, rc, 'labour', 'holiday', 'NDT technician — public holiday', 'hour', 250),
      (co, rc, 'travel', null, 'Travel time', 'hour', 95),
      (co, rc, 'mobilisation', null, 'Mobilisation / demobilisation', 'lot', 450),
      (co, rc, 'equipment', null, 'UT flaw detector hire', 'day', 120),
      (co, rc, 'equipment', null, 'MFL floor scanner hire', 'day', 650),
      (co, rc, 'consumable', null, 'PT consumables kit', 'each', 45),
      (co, rc, 'report', null, 'Report preparation', 'each', 150);
  end;

  -- Sam reviews reports for the methods he's senior in
  insert into public.review_authorisations (company_id, member_id, method_code, reason)
  select co, mgr, m, 'Demo: senior technician, approved reviewer'
    from unnest(array['UT','MT','PT','VT','ET','MFL','PAUT','TOFD','VBOX','WI']) m;
  -- Link the demo sign-ins that already exist.
  update public.company_members m set user_id = u.id from auth.users u
   where m.company_id = co and m.user_id is null and lower(u.email) = m.invite_email;
  return co;
end $$;
revoke execute on function ft.seed_demo() from public;

-- Records can be removed only by the demo reset, and only the demo company's.
create or replace function ft.no_delete()
returns trigger language plpgsql as $$
begin
  if current_setting('ft.purge', true) = 'demo'
     and exists (select 1 from public.companies c where c.is_demo and c.id =
                   coalesce(to_jsonb(old)->>'company_id', case when tg_table_name = 'companies' then to_jsonb(old)->>'id' end)::uuid) then
    return old;
  end if;
  raise exception 'Records cannot be deleted in Fieldtrace. Void it with a reason instead.'
    using errcode = 'P0001';
end $$;

create or replace function ft.reset_demo()
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_old uuid[]; t record; pass int := 0; left_ int; v_new uuid;
begin
  select array_agg(id) into v_old from public.companies where is_demo;
  if v_old is not null then
    perform set_config('ft.purge', 'demo', true);
    perform set_config('ft.workflow', 'on', true);
    -- Every table that belongs to a company (has a foreign key to companies), deleted in an order the
    -- foreign keys allow: keep going round until nothing is left.
    loop
      pass := pass + 1; left_ := 0;
      for t in select distinct c.conrelid::regclass as tbl, a.attname as col
                 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
                where c.contype = 'f' and c.confrelid = 'public.companies'::regclass and array_length(c.conkey, 1) = 1 loop
        begin
          execute format('delete from %s where %I = any($1)', t.tbl, t.col) using v_old;
        exception when foreign_key_violation then left_ := left_ + 1;
        end;
      end loop;
      exit when left_ = 0;
      if pass > 25 then raise exception 'Demo reset could not untangle the demo records.'; end if;
    end loop;
    delete from public.companies where id = any(v_old);
    perform set_config('ft.purge', '', true);
    perform set_config('ft.workflow', '', true);
  end if;
  -- Shared demo sign-ins: put the password back in case a visitor changed it (Supabase only).
  if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'instance_id')
     and to_regprocedure('extensions.crypt(text,text)') is not null then
    execute $q$update auth.users set encrypted_password = extensions.crypt('fieldtrace', extensions.gen_salt('bf'))
                where email like '%@demo.fieldtrace'$q$;
  end if;
  v_new := ft.seed_demo();
  update public.companies set public_demo = true where id = v_new;
  return v_new;
end $$;
revoke execute on function ft.reset_demo() from public;

-- No invite emails or password changes from the shared demo.
create or replace function public.mark_invited(p_member uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  select * into m from public.company_members where id = p_member;
  if m is null or not ft.has_role(m.company_id, '{admin,manager}') then raise exception 'Managers only.'; end if;
  if (select public_demo from public.companies where id = m.company_id) then raise exception 'The demo doesn''t send emails.'; end if;
  if not m.active then raise exception '% is inactive — reactivate them first.', m.full_name; end if;
  if m.user_id is not null then raise exception '% has already signed in.', m.full_name; end if;
  if m.invite_count >= 10 then raise exception 'Too many invites sent to % — check the email address.', m.full_name; end if;
  perform set_config('ft.change_reason', case when m.invited_at is null then 'Invite email sent' else 'Invite email re-sent' end, true);
  update public.company_members set invited_at = now(), invite_count = m.invite_count + 1 where id = p_member;
  return m.invite_email;
end $$;

-- 3. Vendor console -------------------------------------------------------------------------------------------------
create table ft.vendor_admins (
  email      text primary key check (email = lower(email)),
  added_at   timestamptz not null default now()
);
insert into ft.vendor_admins (email) values ('david.short60@outlook.com');

create or replace function ft.is_vendor()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from ft.vendor_admins v where v.email = lower(coalesce(auth.jwt()->>'email', '')));
$$;
create or replace function public.am_vendor()
returns boolean language sql stable security definer set search_path = '' as $$ select ft.is_vendor(); $$;

-- What the vendor did (vendor actions aren't in any one company's audit chain).
create table public.vendor_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  by_email   text not null,
  action     text not null,
  company_id uuid,
  detail     jsonb
);
alter table public.vendor_log enable row level security;
create policy vendor_log_read on public.vendor_log for select to authenticated using (ft.is_vendor());
create or replace function ft.vendor_note(p_action text, p_company uuid, p_detail jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.vendor_log (by_email, action, company_id, detail) values (lower(auth.jwt()->>'email'), p_action, p_company, p_detail);
$$;

create or replace function public.vendor_companies()
returns table (id uuid, name text, created_at timestamptz, is_demo boolean, setup_done boolean, admin_email text, admin_member uuid,
               admin_signed_in boolean, members bigint, signed_in bigint, modules jsonb, last_activity timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not ft.is_vendor() then raise exception 'DS Technical only.'; end if;
  return query
  select c.id, c.name, c.created_at, c.is_demo, c.setup_completed_at is not null,
         a.invite_email, a.id, a.user_id is not null,
         (select count(*) from public.company_members m where m.company_id = c.id and m.active),
         (select count(*) from public.company_members m where m.company_id = c.id and m.active and m.user_id is not null),
         coalesce((select jsonb_object_agg(cm.module_key, jsonb_build_object('active', cm.active, 'valid_until', cm.valid_until, 'seats', cm.seats))
                     from public.company_modules cm where cm.company_id = c.id), '{}'),
         (select max(l.at) from audit.log l where l.company_id = c.id)
    from public.companies c
    left join lateral (select * from public.company_members m where m.company_id = c.id and 'admin' = any(m.roles) order by m.created_at limit 1) a on true
   order by c.is_demo, c.name;
end $$;

create or replace function public.vendor_create_company(p_name text, p_admin_email text, p_admin_name text, p_modules text[],
                                                        p_valid_until date, p_seats integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_co uuid; v_admin uuid;
begin
  if not ft.is_vendor() then raise exception 'DS Technical only.'; end if;
  if coalesce(trim(p_name), '') = '' or p_admin_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or coalesce(trim(p_admin_name), '') = '' then
    raise exception 'Company name, admin name and a valid admin email are needed.';
  end if;
  if exists (select 1 from public.companies where lower(name) = lower(trim(p_name))) then raise exception 'A company called % already exists.', trim(p_name); end if;
  perform set_config('ft.change_reason', 'Account created by DS Technical', true);
  v_co := ft.provision_company(trim(p_name), lower(trim(p_admin_email)), trim(p_admin_name), coalesce(p_modules, '{}'), p_valid_until);
  if p_seats is not null then update public.company_modules set seats = p_seats where company_id = v_co; end if;
  select id into v_admin from public.company_members where company_id = v_co and 'admin' = any(roles) limit 1;
  perform ft.vendor_note('create_company', v_co, jsonb_build_object('name', trim(p_name), 'admin', lower(trim(p_admin_email)), 'modules', p_modules, 'valid_until', p_valid_until, 'seats', p_seats));
  return jsonb_build_object('company', v_co, 'admin_member', v_admin);
end $$;

create or replace function public.vendor_set_module(p_company uuid, p_module text, p_active boolean, p_valid_until date, p_seats integer, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not ft.is_vendor() then raise exception 'DS Technical only.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason (e.g. "Paid to 31/12/2027", "Trial ended").'; end if;
  if not exists (select 1 from public.modules where key = p_module) then raise exception 'Unknown module %.', p_module; end if;
  if not exists (select 1 from public.companies where id = p_company) then raise exception 'Company not found.'; end if;
  perform set_config('ft.change_reason', 'DS Technical: ' || trim(p_reason), true);
  insert into public.company_modules (company_id, module_key, active, valid_until, seats)
  values (p_company, p_module, p_active, p_valid_until, p_seats)
  on conflict (company_id, module_key) do update set active = excluded.active, valid_until = excluded.valid_until, seats = excluded.seats;
  perform ft.vendor_note('set_module', p_company, jsonb_build_object('module', p_module, 'active', p_active, 'valid_until', p_valid_until, 'seats', p_seats, 'reason', trim(p_reason)));
end $$;

create or replace function public.vendor_mark_invited(p_member uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  if not ft.is_vendor() then raise exception 'DS Technical only.'; end if;
  select * into m from public.company_members where id = p_member;
  if m is null then raise exception 'Not found.'; end if;
  if m.user_id is not null then raise exception '% has already signed in.', m.full_name; end if;
  if m.invite_count >= 10 then raise exception 'Too many invites sent — check the email address.'; end if;
  perform set_config('ft.change_reason', 'Invite email sent by DS Technical', true);
  update public.company_members set invited_at = now(), invite_count = m.invite_count + 1 where id = p_member;
  perform ft.vendor_note('invite', m.company_id, jsonb_build_object('email', m.invite_email));
  return m.invite_email;
end $$;

-- Licence keys issued for self-hosted / local installs (signed in the vendor's browser; the private key never leaves it).
create table public.issued_licences (
  id           uuid primary key default gen_random_uuid(),
  licence_id   text not null unique,
  company_name text not null,
  deployment   text not null check (deployment in ('hosted', 'self_hosted', 'local')),
  modules      text[] not null,
  seats        integer,
  valid_until  date not null,
  issued_at    date not null,
  token        text not null,
  notes        text,
  issued_by    text not null default lower(coalesce(auth.jwt()->>'email', '')),
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz, revoke_reason text
);
alter table public.issued_licences enable row level security;
create policy issued_licences_read on public.issued_licences for select to authenticated using (ft.is_vendor());
create policy issued_licences_insert on public.issued_licences for insert to authenticated with check (ft.is_vendor());

-- 4. Sales enquiries ---------------------------------------------------------------------------------------------
create table public.sales_enquiries (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name       text not null check (length(name) between 1 and 120),
  company    text check (length(company) <= 160),
  email      text not null check (length(email) <= 200),
  phone      text check (length(phone) <= 40),
  team_size  text check (length(team_size) <= 40),
  hosting    text check (hosting in ('hosted', 'self_hosted', 'local', 'unsure')),
  modules    text[] not null default '{}',
  message    text check (length(message) <= 4000),
  status     text not null default 'new' check (status in ('new', 'contacted', 'won', 'closed')),
  note       text
);
alter table public.sales_enquiries enable row level security;
create policy sales_enquiries_read on public.sales_enquiries for select to authenticated using (ft.is_vendor());
create policy sales_enquiries_update on public.sales_enquiries for update to authenticated using (ft.is_vendor()) with check (ft.is_vendor());

create or replace function public.submit_enquiry(p_name text, p_company text, p_email text, p_phone text, p_team_size text,
                                                 p_hosting text, p_modules text[], p_message text, p_website text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_website, '') <> '' then return; end if;     -- hidden field: bots fill it in
  if coalesce(trim(p_name), '') = '' or trim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Please give your name and a valid email.'; end if;
  if (select count(*) from public.sales_enquiries where lower(email) = lower(trim(p_email)) and created_at > now() - interval '1 day') >= 3
     or (select count(*) from public.sales_enquiries where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Thanks — we''ve already got your message. We''ll be in touch.';
  end if;
  insert into public.sales_enquiries (name, company, email, phone, team_size, hosting, modules, message)
  values (left(trim(p_name), 120), nullif(left(trim(p_company), 160), ''), lower(left(trim(p_email), 200)), nullif(left(trim(p_phone), 40), ''),
          nullif(left(trim(p_team_size), 40), ''), coalesce(nullif(p_hosting, ''), 'unsure'),
          coalesce((select array_agg(x) from unnest(p_modules) x where x in (select key from public.modules)), '{}'), nullif(left(trim(p_message), 4000), ''));
end $$;

-- Grants ---------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.start_activity_at(public.time_activity, uuid, text, timestamptz)', 'public.stop_activity_at(timestamptz)',
    'public.am_vendor()', 'public.vendor_companies()', 'public.vendor_create_company(text, text, text, text[], date, integer)',
    'public.vendor_set_module(uuid, text, boolean, date, integer, text)', 'public.vendor_mark_invited(uuid)'] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke execute on function %s from anon', f); end if;
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  execute 'revoke execute on function public.submit_enquiry(text, text, text, text, text, text, text[], text, text) from public';
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'grant execute on function public.submit_enquiry(text, text, text, text, text, text, text[], text, text) to anon';
  end if;
  execute 'grant execute on function public.submit_enquiry(text, text, text, text, text, text, text[], text, text) to authenticated';
end $$;

-- Nightly demo reset at 02:00 Perth (18:00 UTC), where pg_cron is installed.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('fieldtrace-demo-reset', '0 18 * * *', 'select ft.reset_demo()');
  end if;
exception when others then raise notice 'Demo reset not scheduled: %', sqlerrm;
end $$;
