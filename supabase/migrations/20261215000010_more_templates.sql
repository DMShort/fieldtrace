-- Default rules for the UT weld, ET surface and MFL tank floor worksheets.
-- Required fields only, plus limits where common practice gives one; companies
-- set procedure-specific limits on the Test limits page.

insert into public.template_rules (template, key, label, min_value, max_value, unit) values
  ('ut_weld', 'test_date',           'Date of test', null, null, null),
  ('ut_weld', 'thickness',           'Parent thickness', 0.1, null, 'mm'),
  ('ut_weld', 'probes',              'Probes', null, null, null),
  ('ut_weld', 'couplant',            'Couplant', null, null, null),
  ('ut_weld', 'cal_block',           'Calibration / reference blocks', null, null, null),
  ('ut_weld', 'reference',           'Reference level method', null, null, null),
  ('ut_weld', 'ref_sensitivity',     'Reference sensitivity', null, null, 'dB'),
  ('ut_weld', 'transfer_correction', 'Transfer correction', null, null, 'dB'),
  ('ut_weld', 'scan_sensitivity',    'Scanning sensitivity', null, null, null),
  ('ut_weld', 'temperature',         'Surface temperature', 0, 60, '°C'),
  ('ut_weld', 'cal_check',           'Calibration check before / after', null, null, null),

  ('et_surface', 'test_date',         'Date of test', null, null, null),
  ('et_surface', 'instrument_setup',  'Instrument settings', null, null, null),
  ('et_surface', 'probe',             'Probe', null, null, null),
  ('et_surface', 'frequency',         'Frequency', 0.1, null, 'kHz'),
  ('et_surface', 'reference_block',   'Reference block', null, null, null),
  ('et_surface', 'sensitivity_check', 'Sensitivity set-up', null, null, null),
  ('et_surface', 'cal_check',         'Calibration check before / after', null, null, null),

  ('mfl_floor', 'test_date',          'Date of test', null, null, null),
  ('mfl_floor', 'tank_id',            'Tank ID', null, null, null),
  ('mfl_floor', 'nominal',            'Nominal plate thickness', 0.1, null, 'mm'),
  ('mfl_floor', 'scanner',            'Scanner', null, null, null),
  ('mfl_floor', 'threshold',          'Reporting threshold', 0, 100, '% wall loss'),
  ('mfl_floor', 'cal_plate',          'Calibration plate', null, null, null),
  ('mfl_floor', 'sensitivity_check',  'Sensitivity check', null, null, null),
  ('mfl_floor', 'coverage',           'Floor coverage scanned', 0, 100, '%'),
  ('mfl_floor', 'prove_up',           'Prove-up method', null, null, null);
