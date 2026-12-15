-- Demo company with made-up people and clients. Used for local development
-- and as the starting data for the website demo. Safe to run on an empty
-- database after the migrations. All names are fictional.

do $$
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
end $$;
