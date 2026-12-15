-- Technique → sub-technique catalogue (app/src/reports/templates.ts).
-- • VACBOX technique; weld inspection named as such.
-- • MT and PT split into colour-contrast and fluorescent sheets (mt_results / pt_results retired).
-- • Default rules for every new sub-technique.
-- • Equipment requirement is now a rule ('_equipment'), so e.g. QA document reviews can skip it.

insert into public.ndt_methods (code, name) values ('VBOX', 'Vacuum box testing') on conflict (code) do nothing;
update public.ndt_methods set name = 'Weld inspection' where code = 'WI';

-- Move anything on the retired sheets to the new ones.
select set_config('ft.workflow', 'on', true), set_config('ft.change_reason', 'Results sheet renamed (MT/PT split into colour contrast / fluorescent)', true);
update public.technique_library set template = 'mt_visible' where template = 'mt_results';
update public.technique_library set template = 'pt_visible' where template = 'pt_results';
update public.job_pack_items set template = case when template = 'mt_results' then 'mt_visible' else 'pt_visible' end where template in ('mt_results', 'pt_results');
update public.worksheets set template = case
    when template = 'mt_results' and content->>'particles' = 'Fluorescent' then 'mt_fluorescent'
    when template = 'mt_results' then 'mt_visible'
    when content->>'penetrant_type' = 'Fluorescent' then 'pt_fluorescent'
    else 'pt_visible' end
  where template in ('mt_results', 'pt_results');
update public.template_rules set voided_at = now(), void_reason = 'Sheet retired — replaced by colour contrast / fluorescent sheets'
 where template in ('mt_results', 'pt_results') and voided_at is null;
select set_config('ft.workflow', '', true);

insert into public.template_rules (template, key, label, required, min_value, max_value, unit, when_key, when_value) values
  ('mt_visible', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('mt_visible', 'magnetisation', 'Magnetisation technique', true, null, null, null, null, null),
  ('mt_visible', 'current', 'Current type', true, null, null, null, null, null),
  ('mt_visible', 'lift_test', 'Yoke lift test', true, null, null, null, 'magnetisation', 'Yoke'),
  ('mt_visible', 'field_check', 'Field indicator / strength check', true, null, null, null, null, null),
  ('mt_visible', 'surface_temp', 'Surface temperature', true, -10, 60, '°C', null, null),
  ('mt_visible', '_consumables', 'Detection media batch', true, null, null, null, null, null),
  ('mt_visible', 'white_light', 'White light at surface', true, 500, null, 'lx', null, null),
  ('mt_fluorescent', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('mt_fluorescent', 'magnetisation', 'Magnetisation technique', true, null, null, null, null, null),
  ('mt_fluorescent', 'current', 'Current type', true, null, null, null, null, null),
  ('mt_fluorescent', 'lift_test', 'Yoke lift test', true, null, null, null, 'magnetisation', 'Yoke'),
  ('mt_fluorescent', 'field_check', 'Field indicator / strength check', true, null, null, null, null, null),
  ('mt_fluorescent', 'surface_temp', 'Surface temperature', true, -10, 60, '°C', null, null),
  ('mt_fluorescent', '_consumables', 'Detection media batch', true, null, null, null, null, null),
  ('mt_fluorescent', 'uv_intensity', 'UV-A at surface', true, 1000, null, 'µW/cm²', null, null),
  ('mt_fluorescent', 'ambient_light', 'Ambient visible light', true, null, 20, 'lx', null, null),
  ('pt_visible', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('pt_visible', 'surface_temp', 'Surface temperature', true, 10, 50, '°C', null, null),
  ('pt_visible', 'dwell_time', 'Penetrant dwell time', true, 5, 60, 'min', null, null),
  ('pt_visible', 'dev_time', 'Development time', true, 10, 30, 'min', null, null),
  ('pt_visible', '_consumables', 'Penetrant, remover and developer batches', true, null, null, null, null, null),
  ('pt_visible', 'white_light', 'White light at surface', true, 500, null, 'lx', null, null),
  ('pt_fluorescent', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('pt_fluorescent', 'surface_temp', 'Surface temperature', true, 10, 50, '°C', null, null),
  ('pt_fluorescent', 'dwell_time', 'Penetrant dwell time', true, 5, 60, 'min', null, null),
  ('pt_fluorescent', 'dev_time', 'Development time', true, 10, 30, 'min', null, null),
  ('pt_fluorescent', '_consumables', 'Penetrant, remover and developer batches', true, null, null, null, null, null),
  ('pt_fluorescent', 'uv_intensity', 'UV-A at surface', true, 1000, null, 'µW/cm²', null, null),
  ('pt_fluorescent', 'ambient_light', 'Ambient visible light', true, null, 20, 'lx', null, null),
  ('ut_nozzle', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('ut_nozzle', 'thickness', 'Parent thickness', true, 0.1, null, 'mm', null, null),
  ('ut_nozzle', 'probes', 'Probes', true, null, null, null, null, null),
  ('ut_nozzle', 'couplant', 'Couplant', true, null, null, null, null, null),
  ('ut_nozzle', 'cal_block', 'Calibration / reference blocks', true, null, null, null, null, null),
  ('ut_nozzle', 'reference', 'Reference level method', true, null, null, null, null, null),
  ('ut_nozzle', 'ref_sensitivity', 'Reference sensitivity', true, null, null, 'dB', null, null),
  ('ut_nozzle', 'transfer_correction', 'Transfer correction', true, null, null, 'dB', null, null),
  ('ut_nozzle', 'scan_sensitivity', 'Scanning sensitivity', true, null, null, null, null, null),
  ('ut_nozzle', 'temperature', 'Surface temperature', true, 0, 60, '°C', null, null),
  ('ut_nozzle', 'cal_check', 'Calibration check before / after', true, null, null, null, null, null),
  ('ut_nozzle', 'nozzle_type', 'Nozzle type', true, null, null, null, null, null),
  ('ut_node', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('ut_node', 'thickness', 'Parent thickness', true, 0.1, null, 'mm', null, null),
  ('ut_node', 'probes', 'Probes', true, null, null, null, null, null),
  ('ut_node', 'couplant', 'Couplant', true, null, null, null, null, null),
  ('ut_node', 'cal_block', 'Calibration / reference blocks', true, null, null, null, null, null),
  ('ut_node', 'reference', 'Reference level method', true, null, null, null, null, null),
  ('ut_node', 'ref_sensitivity', 'Reference sensitivity', true, null, null, 'dB', null, null),
  ('ut_node', 'transfer_correction', 'Transfer correction', true, null, null, 'dB', null, null),
  ('ut_node', 'scan_sensitivity', 'Scanning sensitivity', true, null, null, null, null, null),
  ('ut_node', 'temperature', 'Surface temperature', true, 0, 60, '°C', null, null),
  ('ut_node', 'cal_check', 'Calibration check before / after', true, null, null, null, null, null),
  ('ut_node', 'chord_thickness', 'Chord thickness', true, 0.1, null, 'mm', null, null),
  ('ut_node', 'brace_thickness', 'Brace thickness', true, 0.1, null, 'mm', null, null),
  ('ut_tsection', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('ut_tsection', 'thickness', 'Parent thickness', true, 0.1, null, 'mm', null, null),
  ('ut_tsection', 'probes', 'Probes', true, null, null, null, null, null),
  ('ut_tsection', 'couplant', 'Couplant', true, null, null, null, null, null),
  ('ut_tsection', 'cal_block', 'Calibration / reference blocks', true, null, null, null, null, null),
  ('ut_tsection', 'reference', 'Reference level method', true, null, null, null, null, null),
  ('ut_tsection', 'ref_sensitivity', 'Reference sensitivity', true, null, null, 'dB', null, null),
  ('ut_tsection', 'transfer_correction', 'Transfer correction', true, null, null, 'dB', null, null),
  ('ut_tsection', 'scan_sensitivity', 'Scanning sensitivity', true, null, null, null, null, null),
  ('ut_tsection', 'temperature', 'Surface temperature', true, 0, 60, '°C', null, null),
  ('ut_tsection', 'cal_check', 'Calibration check before / after', true, null, null, null, null, null),
  ('ut_tsection', 'web_thickness', 'Web thickness', true, 0.1, null, 'mm', null, null),
  ('ut_tsection', 'flange_thickness', 'Flange thickness', true, 0.1, null, 'mm', null, null),
  ('ut_casting', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('ut_casting', 'probes', 'Probes', true, null, null, null, null, null),
  ('ut_casting', 'couplant', 'Couplant', true, null, null, null, null, null),
  ('ut_casting', 'cal_block', 'Calibration / reference blocks', true, null, null, null, null, null),
  ('ut_casting', 'reference', 'Reference level method', true, null, null, null, null, null),
  ('ut_casting', 'ref_sensitivity', 'Reference sensitivity', true, null, null, 'dB', null, null),
  ('ut_casting', 'scan_sensitivity', 'Scanning sensitivity', true, null, null, null, null, null),
  ('ut_casting', 'temperature', 'Surface temperature', true, 0, 60, '°C', null, null),
  ('ut_casting', 'cal_check', 'Calibration check before / after', true, null, null, null, null, null),
  ('ut_casting', 'thickness', 'Section thickness', true, 0.1, null, 'mm', null, null),
  ('ut_casting', 'scan_plan', 'Scanning plan', true, null, null, null, null, null),
  ('ut_casting', 'cast_no', 'Cast / heat no.', true, null, null, null, null, null),
  ('ut_forging', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('ut_forging', 'probes', 'Probes', true, null, null, null, null, null),
  ('ut_forging', 'couplant', 'Couplant', true, null, null, null, null, null),
  ('ut_forging', 'cal_block', 'Calibration / reference blocks', true, null, null, null, null, null),
  ('ut_forging', 'reference', 'Reference level method', true, null, null, null, null, null),
  ('ut_forging', 'ref_sensitivity', 'Reference sensitivity', true, null, null, 'dB', null, null),
  ('ut_forging', 'scan_sensitivity', 'Scanning sensitivity', true, null, null, null, null, null),
  ('ut_forging', 'temperature', 'Surface temperature', true, 0, 60, '°C', null, null),
  ('ut_forging', 'cal_check', 'Calibration check before / after', true, null, null, null, null, null),
  ('ut_forging', 'thickness', 'Section thickness', true, 0.1, null, 'mm', null, null),
  ('ut_forging', 'scan_plan', 'Scanning plan', true, null, null, null, null, null),
  ('ut_forging', 'heat_no', 'Heat / forging no.', true, null, null, null, null, null),
  ('et_tube', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('et_tube', 'bundle', 'Heat exchanger / bundle ID', true, null, null, null, null, null),
  ('et_tube', 'tube_od', 'Tube OD', true, 0.1, null, 'mm', null, null),
  ('et_tube', 'tube_wt', 'Tube wall thickness', true, 0.1, null, 'mm', null, null),
  ('et_tube', 'probe', 'Probe', true, null, null, null, null, null),
  ('et_tube', 'frequencies', 'Test frequencies', true, null, null, null, null, null),
  ('et_tube', 'cal_standard', 'Calibration standard', true, null, null, null, null, null),
  ('et_tube', 'cal_check', 'Calibration check before / after', true, null, null, null, null, null),
  ('et_tube', 'tubes_tested', 'Tubes tested / total', true, null, null, null, null, null),
  ('et_forging', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('et_forging', 'instrument_setup', 'Instrument settings', true, null, null, null, null, null),
  ('et_forging', 'probe', 'Probe', true, null, null, null, null, null),
  ('et_forging', 'frequency', 'Frequency', true, 0.1, null, 'kHz', null, null),
  ('et_forging', 'reference_block', 'Reference block', true, null, null, null, null, null),
  ('et_forging', 'sensitivity_check', 'Sensitivity set-up', true, null, null, null, null, null),
  ('et_forging', 'cal_check', 'Calibration check before / after', true, null, null, null, null, null),
  ('et_forging', 'heat_no', 'Heat / forging no.', true, null, null, null, null, null),
  ('et_casting', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('et_casting', 'instrument_setup', 'Instrument settings', true, null, null, null, null, null),
  ('et_casting', 'probe', 'Probe', true, null, null, null, null, null),
  ('et_casting', 'frequency', 'Frequency', true, 0.1, null, 'kHz', null, null),
  ('et_casting', 'reference_block', 'Reference block', true, null, null, null, null, null),
  ('et_casting', 'sensitivity_check', 'Sensitivity set-up', true, null, null, null, null, null),
  ('et_casting', 'cal_check', 'Calibration check before / after', true, null, null, null, null, null),
  ('et_casting', 'cast_no', 'Cast / heat no.', true, null, null, null, null, null),
  ('paut_weld', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('paut_weld', 'thickness', 'Parent thickness', true, 0.1, null, 'mm', null, null),
  ('paut_weld', 'instrument', 'Instrument / software', true, null, null, null, null, null),
  ('paut_weld', 'probe', 'Probe', true, null, null, null, null, null),
  ('paut_weld', 'wedge', 'Wedge', true, null, null, null, null, null),
  ('paut_weld', 'focal_laws', 'Focal laws', true, null, null, null, null, null),
  ('paut_weld', 'tcg', 'TCG / reference', true, null, null, null, null, null),
  ('paut_weld', 'ref_sensitivity', 'Reference sensitivity', true, null, null, 'dB', null, null),
  ('paut_weld', 'scan_sensitivity', 'Scanning sensitivity', true, null, null, null, null, null),
  ('paut_weld', 'encoder', 'Encoder calibration', true, null, null, null, null, null),
  ('paut_weld', 'scan_plan', 'Scan plan', true, null, null, null, null, null),
  ('paut_weld', 'couplant', 'Couplant', true, null, null, null, null, null),
  ('paut_weld', 'temperature', 'Surface temperature', true, 0, 60, '°C', null, null),
  ('paut_weld', 'cal_check', 'Calibration check before / after', true, null, null, null, null, null),
  ('tofd_weld', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('tofd_weld', 'thickness', 'Parent thickness', true, 0.1, null, 'mm', null, null),
  ('tofd_weld', 'probes', 'Probes', true, null, null, null, null, null),
  ('tofd_weld', 'wedges', 'Wedge angle', true, null, null, null, null, null),
  ('tofd_weld', 'pcs', 'Probe centre separation', true, 0.1, null, 'mm', null, null),
  ('tofd_weld', 'depth_range', 'Depth coverage / zones', true, null, null, null, null, null),
  ('tofd_weld', 'sensitivity_setting', 'Sensitivity setting', true, null, null, null, null, null),
  ('tofd_weld', 'encoder', 'Encoder calibration', true, null, null, null, null, null),
  ('tofd_weld', 'couplant', 'Couplant', true, null, null, null, null, null),
  ('tofd_weld', 'temperature', 'Surface temperature', true, 0, 60, '°C', null, null),
  ('tofd_weld', 'cal_check', 'Calibration check before / after', true, null, null, null, null, null),
  ('vacbox', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('vacbox', 'vacuum', 'Vacuum (partial)', true, 21, 35, 'kPa', null, null),
  ('vacbox', 'dwell_time', 'Hold time per position', true, 5, null, 's', null, null),
  ('vacbox', 'solution', 'Leak test solution', true, null, null, null, null, null),
  ('vacbox', 'box', 'Vacuum box / gauge', true, null, null, null, null, null),
  ('vacbox', 'surface_temp', 'Surface temperature', true, 4, 52, '°C', null, null),
  ('vacbox', 'white_light', 'White light at surface', true, 1000, null, 'lx', null, null),
  ('vacbox', '_consumables', 'Leak test solution batch', true, null, null, null, null, null),
  ('wi_fitup', 'test_date', 'Date of inspection', true, null, null, null, null, null),
  ('wi_fitup', 'wps', 'WPS no.', true, null, null, null, null, null),
  ('wi_fitup', 'gauges', 'Gauges used', true, null, null, null, null, null),
  ('wi_new_weld', 'test_date', 'Date of inspection', true, null, null, null, null, null),
  ('wi_new_weld', 'wps', 'WPS no.', true, null, null, null, null, null),
  ('wi_new_weld', 'acceptance', 'Acceptance criteria', true, null, null, null, null, null),
  ('wi_new_weld', 'white_light', 'Light at surface', true, 350, null, 'lx', null, null),
  ('wi_new_weld', 'gauges', 'Gauges / aids used', true, null, null, null, null, null),
  ('wi_welder_qual', 'test_date', 'Date of test', true, null, null, null, null, null),
  ('wi_welder_qual', 'standard', 'Qualification standard', true, null, null, null, null, null),
  ('wi_welder_qual', 'welder_name', 'Welder name', true, null, null, null, null, null),
  ('wi_welder_qual', 'welder_id', 'Welder ID / stamp', true, null, null, null, null, null),
  ('wi_welder_qual', 'wps', 'WPS no.', true, null, null, null, null, null),
  ('wi_welder_qual', 'process', 'Process', true, null, null, null, null, null),
  ('wi_welder_qual', 'position', 'Position', true, null, null, null, null, null),
  ('wi_welder_qual', 'material', 'Parent material group', true, null, null, null, null, null),
  ('wi_welder_qual', 'thickness', 'Test piece thickness', true, 0.1, null, 'mm', null, null),
  ('wi_welder_qual', 'filler', 'Filler / consumable', true, null, null, null, null, null),
  ('wi_welder_qual', 'witness', 'Witnessed by', true, null, null, null, null, null),
  ('wi_welder_qual', '_equipment', 'Equipment', false, null, null, null, null, null),
  ('wi_qa', 'test_date', 'Date of review', true, null, null, null, null, null),
  ('wi_qa', 'standard', 'Standard / specification', true, null, null, null, null, null),
  ('wi_qa', '_equipment', 'Equipment', false, null, null, null, null, null);

create or replace function public.worksheet_problems(p_ws uuid, p_member uuid default null)
returns table (problem text) language plpgsql stable security definer set search_path = '' as $$
declare w record; v_member uuid; v_site uuid; v_kind text; r record;
begin
  select * into w from public.worksheets where id = p_ws;
  if w is null or not ft.is_member(w.company_id) then raise exception 'Worksheet not found'; end if;
  v_member := coalesce(p_member, ft.my_member_id(w.company_id));
  select site_id into v_site from public.jobs where id = w.job_id;
  v_kind := case when w.template like '%thickness%' then 'thickness' else 'results' end;

  if not exists (select 1 from public.technician_authorisations a
                  where a.member_id = v_member and a.method_code = w.method_code and a.authorised and a.level >= 2) then
    problem := format('Not authorised for %s today (needs a current Level 2+ certificate, a current eye test and no suspension).', w.method_code); return next;
  elsif not ft.can_sign(v_member, w.method_code, v_site) then
    problem := format('This client/site requires a current %s VoC.', w.method_code); return next;
  end if;

  if not exists (select 1 from public.worksheet_rows where worksheet_id = p_ws and voided_at is null) then
    problem := 'No results recorded.'; return next;
  elsif v_kind = 'thickness' and exists (select 1 from public.worksheet_rows where worksheet_id = p_ws and voided_at is null
              and nullif(data->>'value', '') is null and coalesce(trim(data->>'comment'), '') = '') then
    problem := 'Some readings are blank — enter a value or a comment (e.g. "No access").'; return next;
  elsif v_kind = 'results' and exists (select 1 from public.worksheet_rows where worksheet_id = p_ws and voided_at is null
              and coalesce(data->>'result', '') = '') then
    problem := 'Some rows have no result (Accept / Reject / Not tested).'; return next;
  end if;

  for r in select distinct on (t.key, coalesce(t.when_key, ''), coalesce(t.when_value, '')) t.*
             from public.template_rules t
            where t.template = w.template and t.voided_at is null and (t.company_id is null or t.company_id = w.company_id)
              and (t.when_key is null or w.content->>t.when_key = t.when_value)
            order by t.key, coalesce(t.when_key, ''), coalesce(t.when_value, ''), t.company_id nulls last loop
    if r.key = '_consumables' then
      if r.required and not exists (select 1 from public.worksheet_consumables where worksheet_id = p_ws and voided_at is null) then
        problem := format('No consumables listed (%s).', lower(r.label)); return next;
      end if;
      continue;
    end if;
    if coalesce(trim(w.content->>r.key), '') = '' then
      if r.required then problem := format('Record the %s.', lower(r.label)); return next; end if;
      continue;
    end if;
    if r.min_value is not null or r.max_value is not null then
      declare v numeric;
      begin
        v := replace(w.content->>r.key, ',', '.')::numeric;
        if (r.min_value is not null and v < r.min_value) or (r.max_value is not null and v > r.max_value) then
          problem := format('%s is %s %s — must be %s.', r.label, v, coalesce(r.unit, ''),
            case when r.min_value is not null and r.max_value is not null then format('%s–%s %s', r.min_value, r.max_value, coalesce(r.unit, ''))
                 when r.min_value is not null then format('at least %s %s', r.min_value, coalesce(r.unit, ''))
                 else format('no more than %s %s', r.max_value, coalesce(r.unit, '')) end);
          return next;
        end if;
      exception when invalid_text_representation then
        problem := format('%s must be a number.', r.label); return next;
      end;
    end if;
  end loop;

  for r in select coalesce(c.product, wc.description) as name, coalesce(c.batch_no, wc.batch_no) as batch,
                  coalesce(c.expires_on, wc.expires_on) as expires_on
             from public.worksheet_consumables wc left join public.consumables c on c.id = wc.consumable_id
            where wc.worksheet_id = p_ws and wc.voided_at is null loop
    if r.expires_on is not null and r.expires_on < current_date then
      problem := format('%s batch %s expired %s.', r.name, coalesce(r.batch, '?'), to_char(r.expires_on, 'DD/MM/YYYY')); return next;
    end if;
  end loop;

  -- Equipment is required unless the sheet's rules say otherwise (e.g. QA document review).
  if coalesce((select t.required from public.template_rules t
                where t.template = w.template and t.key = '_equipment' and t.voided_at is null
                  and (t.company_id is null or t.company_id = w.company_id)
                order by t.company_id nulls last limit 1), true)
     and not exists (select 1 from public.worksheet_equipment where worksheet_id = p_ws and voided_at is null) then
    problem := 'No equipment listed.'; return next;
  end if;
  for r in select e.category, e.serial_no, s.cal_due_on
             from public.worksheet_equipment we
             join public.equipment e on e.id = we.equipment_id
             join public.equipment_status_now s on s.id = e.id
            where we.worksheet_id = p_ws and we.voided_at is null and not coalesce(s.usable, false) loop
    problem := format('%s S/N %s is not usable (out of calibration%s or not in service).', r.category, r.serial_no,
                      case when r.cal_due_on is not null then ', due ' || to_char(r.cal_due_on, 'DD/MM/YYYY') else '' end);
    return next;
  end loop;
end $$;
