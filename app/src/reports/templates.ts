// Technique → sub-technique catalogue. Each sub-technique is a results sheet
// (worksheet template): its header fields, test conditions and results columns.
// Which fields are required, and their limits, live in the database
// (template_rules) so companies can set their own; tests check the two agree.
//
// To add a sub-technique: add an entry to TEMPLATES (under its technique), then
// add its default rules in a migration.

export interface TemplateField {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'textarea' | 'select';
  unit?: string;
  options?: string[];
  placeholder?: string;
  wide?: boolean;
  section: 'Item' | 'Technique' | 'Test conditions' | 'Results';
}

export interface GridColumn {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'select';
  options?: string[];
  width?: string;
}

export interface WorksheetTemplate {
  key: string;
  method: string;          // technique code (ndt_methods)
  sub: string;             // sub-technique, e.g. "Nozzles"
  name: string;            // "UT — Nozzles"
  kind: 'thickness' | 'results';
  fields: TemplateField[];
  columns: GridColumn[];
  itemTypes: string[];     // what a results row can be about (see items.ts); [] = no item details
}

// Techniques in the order they appear in pickers.
export const TECHNIQUES: { code: string; name: string }[] = [
  { code: 'MT', name: 'MT — magnetic particle' },
  { code: 'PT', name: 'PT — penetrant' },
  { code: 'UT', name: 'UT — ultrasonic' },
  { code: 'ET', name: 'ET — eddy current' },
  { code: 'PAUT', name: 'PAUT — phased array' },
  { code: 'TOFD', name: 'TOFD — time of flight diffraction' },
  { code: 'VBOX', name: 'VACBOX — vacuum box' },
  { code: 'VT', name: 'VT — visual' },
  { code: 'MFL', name: 'MFL — magnetic flux leakage' },
  { code: 'WI', name: 'Weld inspection' },
];

const RESULT = ['Accept', 'Reject', 'Not tested'];
type F = TemplateField;
const t = (section: F['section'], key: string, label: string, more: Partial<F> = {}): F => ({ section, key, label, ...more });
const nf = (section: F['section'], key: string, label: string, unit: string, more: Partial<F> = {}): F => ({ section, key, label, type: 'number', unit, ...more });

const common = (materialHint = 'e.g. Carbon steel'): F[] => [
  t('Technique', 'standard', 'Standard'),
  t('Technique', 'procedure', 'Procedure'),
  t('Technique', 'acceptance', 'Acceptance criteria', { wide: true }),
  t('Technique', 'extent', 'Extent of testing'),
  t('Technique', 'test_date', 'Date of test', { type: 'date' }),
  t('Item', 'drawing_ref', 'Drawing / tag ref.'),
  t('Item', 'material', 'Material', { placeholder: materialHint }),
  t('Item', 'surface', 'Surface condition', { type: 'select', options: ['As welded', 'Ground / dressed', 'Painted', 'Blast cleaned', 'Machined', 'As cast', 'As forged'] }),
];
const results = (limitationsHint?: string): F[] => [
  t('Results', 'summary', 'Results summary', { type: 'textarea', wide: true }),
  t('Results', 'limitations', 'Limitations', { type: 'textarea', wide: true, placeholder: limitationsHint }),
];
const visibleLight: F[] = [nf('Test conditions', 'white_light', 'White light at surface', 'lx')];
const fluorescentLight: F[] = [
  nf('Test conditions', 'uv_intensity', 'UV-A at surface', 'µW/cm²'),
  nf('Test conditions', 'ambient_light', 'Ambient visible light', 'lx'),
];
const indicationColumns = (indications = ['None', 'Linear', 'Rounded', 'Aligned', 'Other']): GridColumn[] => [
  { key: 'item', label: 'Item / weld ID', width: '15%' },
  { key: 'location', label: 'Location / extent', width: '17%' },
  { key: 'indication', label: 'Indication', type: 'select', options: indications, width: '13%' },
  { key: 'size', label: 'Size (mm)', type: 'number', width: '10%' },
  { key: 'result', label: 'Result', type: 'select', options: RESULT, width: '13%' },
  { key: 'comment', label: 'Comment' },
];
const make = (key: string, method: string, sub: string, kind: WorksheetTemplate['kind'], fields: F[], columns: GridColumn[]): WorksheetTemplate =>
  ({ key, method, sub, name: `${method === 'VBOX' ? 'VACBOX' : method === 'WI' ? 'Weld inspection' : method} — ${sub}`, kind, fields, columns, itemTypes: itemTypesFor(key, kind) });

// Which item types each sheet offers. Most results sheets can be about anything.
function itemTypesFor(key: string, kind: WorksheetTemplate['kind']): string[] {
  if (kind === 'thickness' || ['wi_welder_qual', 'wi_qa', 'et_tube', 'mfl_floor'].includes(key)) return [];
  if (/(casting|forging)/.test(key)) return ['component', 'area'];
  if (key === 'wi_fitup' || key === 'wi_new_weld') return ['weld'];
  if (key === 'vacbox') return ['weld', 'area', 'plate'];
  return ['weld', 'pipe', 'plate', 'area', 'bolt', 'component'];
}

// MT --------------------------------------------------------------------------------------------
const mtConditions: F[] = [
  t('Test conditions', 'magnetisation', 'Magnetisation technique', { type: 'select', options: ['Yoke', 'Prods', 'Permanent magnet', 'Coil', 'Current flow (bench)'] }),
  t('Test conditions', 'current', 'Current type', { type: 'select', options: ['AC', 'HWDC', 'FWDC', 'DC', 'Permanent'] }),
  t('Test conditions', 'lift_test', 'Yoke lift test', { placeholder: 'e.g. 4.5 kg AC — pass' }),
  t('Test conditions', 'field_check', 'Field indicator / strength check', { placeholder: 'e.g. Flux indicator — clear indication' }),
  nf('Test conditions', 'surface_temp', 'Surface temperature', '°C'),
];
const mtTail: F[] = [t('Test conditions', 'demag', 'Demagnetisation', { placeholder: 'e.g. Not required / done' }), ...results()];

// PT --------------------------------------------------------------------------------------------
const ptConditions: F[] = [
  t('Test conditions', 'removal', 'Excess removal', { type: 'select', options: ['Solvent', 'Water washable', 'Post-emulsifiable'] }),
  nf('Test conditions', 'surface_temp', 'Surface temperature', '°C'),
  nf('Test conditions', 'dwell_time', 'Penetrant dwell time', 'min'),
  nf('Test conditions', 'dev_time', 'Development time', 'min'),
];

// UT --------------------------------------------------------------------------------------------
const utSetup: F[] = [
  t('Test conditions', 'probes', 'Probes (angle / frequency / size)', { placeholder: 'e.g. 0° 5 MHz 10 mm; 45°/60°/70° 4 MHz 8×9', wide: true }),
  t('Test conditions', 'couplant', 'Couplant'),
  t('Test conditions', 'cal_block', 'Calibration / reference blocks', { placeholder: 'e.g. IIW V1, V2, DAC block CN-RB-07' }),
  t('Test conditions', 'reference', 'Reference level method', { type: 'select', options: ['DAC', 'TCG', 'DGS', 'Side-drilled hole', 'Flat-bottom hole', 'Back wall', 'Notch'] }),
  nf('Test conditions', 'ref_sensitivity', 'Reference sensitivity', 'dB'),
  nf('Test conditions', 'transfer_correction', 'Transfer correction', 'dB'),
  t('Test conditions', 'scan_sensitivity', 'Scanning sensitivity', { placeholder: 'e.g. Reference +6 dB' }),
  nf('Test conditions', 'temperature', 'Surface temperature', '°C'),
  t('Test conditions', 'cal_check', 'Calibration check before / after', { placeholder: 'e.g. Range and DAC verified before and after — OK', wide: true }),
];
const utWeldColumns: GridColumn[] = [
  { key: 'item', label: 'Weld ID', width: '11%' },
  { key: 'position', label: 'Position from datum (mm)', type: 'number', width: '11%' },
  { key: 'depth', label: 'Depth (mm)', type: 'number', width: '9%' },
  { key: 'length', label: 'Length (mm)', type: 'number', width: '9%' },
  { key: 'amplitude', label: 'Amplitude (dB / %DAC)', width: '11%' },
  { key: 'indication', label: 'Indication', type: 'select', options: ['None', 'Planar', 'Volumetric', 'Lack of fusion', 'Porosity', 'Slag', 'Root defect', 'Other'], width: '12%' },
  { key: 'result', label: 'Result', type: 'select', options: RESULT, width: '11%' },
  { key: 'comment', label: 'Comment' },
];
const utVolumeColumns: GridColumn[] = [
  { key: 'item', label: 'Item / zone', width: '12%' },
  { key: 'location', label: 'Location (x / y)', width: '13%' },
  { key: 'depth', label: 'Depth (mm)', type: 'number', width: '9%' },
  { key: 'size', label: 'Size (FBH Ø / mm)', width: '11%' },
  { key: 'length', label: 'Extent (mm)', type: 'number', width: '9%' },
  { key: 'bw_loss', label: 'Back-wall loss (dB)', type: 'number', width: '10%' },
  { key: 'result', label: 'Result', type: 'select', options: RESULT, width: '11%' },
  { key: 'comment', label: 'Comment' },
];
const utWeld = (key: string, sub: string, geometry: F[], limitations?: string) =>
  make(key, 'UT', sub, 'results', [...common(), nf('Item', 'thickness', 'Parent thickness', 'mm'), ...geometry, ...utSetup, ...results(limitations)], utWeldColumns);

// ET --------------------------------------------------------------------------------------------
const etSurface: F[] = [
  t('Test conditions', 'instrument_setup', 'Instrument settings', { placeholder: 'e.g. Gain 52 dB, phase 180°, HP filter 2 Hz', wide: true }),
  t('Test conditions', 'probe', 'Probe', { placeholder: 'e.g. Pencil, absolute' }),
  nf('Test conditions', 'frequency', 'Frequency', 'kHz'),
  t('Test conditions', 'reference_block', 'Reference block', { placeholder: 'e.g. 0.5 / 1.0 / 2.0 mm notches, CN-RB-11' }),
  t('Test conditions', 'sensitivity_check', 'Sensitivity set-up', { placeholder: 'e.g. 1.0 mm notch = 80% FSH' }),
  nf('Test conditions', 'coating_thickness', 'Coating thickness', 'µm'),
  t('Test conditions', 'lift_off', 'Lift-off compensation', { placeholder: 'e.g. Balanced on 250 µm shim' }),
  t('Test conditions', 'cal_check', 'Calibration check before / after', { wide: true }),
];
const etSurfaceColumns: GridColumn[] = [
  { key: 'item', label: 'Item / weld ID', width: '14%' },
  { key: 'location', label: 'Location / extent', width: '17%' },
  { key: 'indication', label: 'Indication', type: 'select', options: ['None', 'Linear', 'Branched', 'Other'], width: '12%' },
  { key: 'length', label: 'Length (mm)', type: 'number', width: '9%' },
  { key: 'depth', label: 'Est. depth (mm)', type: 'number', width: '9%' },
  { key: 'result', label: 'Result', type: 'select', options: RESULT, width: '12%' },
  { key: 'comment', label: 'Comment' },
];

// Weld inspection --------------------------------------------------------------------------------
const wiHeader: F[] = [
  t('Technique', 'standard', 'Standard', { placeholder: 'e.g. AS/NZS 1554.1' }),
  t('Technique', 'procedure', 'Inspection procedure / ITP'),
  t('Technique', 'acceptance', 'Acceptance criteria', { wide: true }),
  t('Technique', 'test_date', 'Date of inspection', { type: 'date' }),
  t('Item', 'drawing_ref', 'Drawing / spool ref.'),
  t('Item', 'wps', 'WPS no.'),
  t('Item', 'material', 'Material / grade'),
];

export const TEMPLATES: WorksheetTemplate[] = [
  // MT
  make('mt_visible', 'MT', 'Colour contrast', 'results', [...common(), ...mtConditions,
    t('Test conditions', 'background', 'Contrast background', { placeholder: 'e.g. White contrast paint' }), ...visibleLight, ...mtTail], indicationColumns()),
  make('mt_fluorescent', 'MT', 'Fluorescent', 'results', [...common(), ...mtConditions, ...fluorescentLight, ...mtTail], indicationColumns()),

  // PT
  make('pt_visible', 'PT', 'Colour contrast', 'results', [...common('e.g. 316L stainless'), ...ptConditions, ...visibleLight, ...results()], indicationColumns()),
  make('pt_fluorescent', 'PT', 'Fluorescent', 'results', [...common('e.g. 316L stainless'), ...ptConditions, ...fluorescentLight, ...results()], indicationColumns()),

  // UT
  make('ut_thickness', 'UT', 'Thickness', 'thickness', [
    ...common(),
    nf('Item', 'nominal', 'Nominal thickness', 'mm'),
    nf('Item', 'min_allowed', 'Minimum allowable', 'mm'),
    nf('Test conditions', 'temperature', 'Surface temperature', '°C'),
    t('Test conditions', 'couplant', 'Couplant', { placeholder: 'e.g. Glycerine gel' }),
    t('Test conditions', 'probe', 'Probe', { placeholder: 'e.g. Dual 5 MHz 10 mm' }),
    t('Test conditions', 'cal_block', 'Calibration / reference block', { placeholder: 'e.g. 5-step block CN-RB-03' }),
    nf('Test conditions', 'velocity', 'Velocity', 'm/s'),
    t('Test conditions', 'cal_check', 'Calibration check before / after', { placeholder: 'e.g. 3.00 / 10.00 mm OK before and after', wide: true }),
    t('Test conditions', 'uncertainty', 'Measurement uncertainty', { placeholder: 'e.g. ±0.10 mm (k = 2, about 95 %)' }),
    ...results('e.g. No access to P3 — clamp'),
  ], [
    { key: 'location', label: 'Location' },
    { key: 'value', label: 'Reading (mm)', type: 'number' },
    { key: 'comment', label: 'Comment' },
  ]),
  utWeld('ut_weld', 'Welds', [t('Item', 'joint', 'Joint type / prep', { placeholder: 'e.g. Single-V butt, 60°' })], 'e.g. Cap not dressed — scanning from one side only'),
  utWeld('ut_nozzle', 'Nozzles', [
    t('Item', 'nozzle_type', 'Nozzle type', { type: 'select', options: ['Set-on', 'Set-in', 'Set-through', 'Forged / self-reinforced'] }),
    nf('Item', 'nozzle_od', 'Nozzle OD', 'mm'), nf('Item', 'nozzle_thickness', 'Nozzle wall thickness', 'mm'),
  ], 'e.g. Reinforcing pad prevents scanning from shell side'),
  utWeld('ut_node', 'Nodes', [
    t('Item', 'node_ref', 'Node / joint ref.', { placeholder: 'e.g. K-node N12' }),
    nf('Item', 'chord_thickness', 'Chord thickness', 'mm'), nf('Item', 'brace_thickness', 'Brace thickness', 'mm'),
    t('Item', 'dihedral', 'Local dihedral angle range', { placeholder: 'e.g. 45°–135°' }),
  ], 'e.g. Toe region obstructed by stiffener'),
  utWeld('ut_tsection', 'T-sections', [
    nf('Item', 'web_thickness', 'Web thickness', 'mm'), nf('Item', 'flange_thickness', 'Flange thickness', 'mm'),
    t('Item', 'joint', 'Joint type', { type: 'select', options: ['Full penetration', 'Partial penetration', 'Fillet'] }),
  ]),
  make('ut_casting', 'UT', 'Castings', 'results', [
    ...common('e.g. Cast steel A216 WCB'), t('Item', 'cast_no', 'Cast / heat no.'), nf('Item', 'thickness', 'Section thickness', 'mm'),
    ...utSetup, t('Test conditions', 'scan_plan', 'Scanning grid / zones', { placeholder: 'e.g. 100 mm grid, zones per drawing', wide: true }), ...results(),
  ], utVolumeColumns),
  make('ut_forging', 'UT', 'Forgings', 'results', [
    ...common('e.g. Forged steel A105'), t('Item', 'heat_no', 'Heat / forging no.'), nf('Item', 'thickness', 'Section thickness', 'mm'),
    ...utSetup, t('Test conditions', 'scan_plan', 'Scanning directions / coverage', { placeholder: 'e.g. Axial + radial, 100% with 15% overlap', wide: true }), ...results(),
  ], utVolumeColumns),

  // ET
  make('et_surface', 'ET', 'Welds', 'results', [...common(), ...etSurface, ...results()], etSurfaceColumns),
  make('et_tube', 'ET', 'Tubes', 'results', [
    ...common('e.g. Admiralty brass / 316L'),
    t('Item', 'bundle', 'Heat exchanger / bundle ID'),
    nf('Item', 'tube_od', 'Tube OD', 'mm'), nf('Item', 'tube_wt', 'Tube wall thickness', 'mm'),
    t('Test conditions', 'probe', 'Probe', { placeholder: 'e.g. Bobbin 15.2 mm, 85% fill factor' }),
    t('Test conditions', 'frequencies', 'Test frequencies', { placeholder: 'e.g. 400 / 200 / 100 / 50 kHz + mix' }),
    t('Test conditions', 'cal_standard', 'Calibration standard', { placeholder: 'e.g. ASME tube standard, S/N TS-118' }),
    t('Test conditions', 'pull_speed', 'Pull speed', { placeholder: 'e.g. 300 mm/s' }),
    t('Test conditions', 'cal_check', 'Calibration check before / after', { wide: true }),
    t('Test conditions', 'tubes_tested', 'Tubes tested / total', { placeholder: 'e.g. 412 / 420 (8 plugged)' }),
    ...results('e.g. 8 tubes previously plugged'),
  ], [
    { key: 'item', label: 'Row', width: '8%' },
    { key: 'tube', label: 'Tube', width: '8%' },
    { key: 'location', label: 'Location (support / from end)', width: '17%' },
    { key: 'depth', label: 'Depth (% TW)', type: 'number', width: '10%' },
    { key: 'signal', label: 'Signal', type: 'select', options: ['NDD', 'Pitting', 'Wear', 'Crack-like', 'Dent', 'Deposit', 'Other'], width: '12%' },
    { key: 'result', label: 'Result', type: 'select', options: ['Accept', 'Monitor', 'Plug', 'Reject', 'Not tested'], width: '11%' },
    { key: 'comment', label: 'Comment' },
  ]),
  make('et_forging', 'ET', 'Forgings', 'results', [...common('e.g. Forged steel'), t('Item', 'heat_no', 'Heat / forging no.'), ...etSurface, ...results()], etSurfaceColumns),
  make('et_casting', 'ET', 'Castings', 'results', [...common('e.g. Cast steel'), t('Item', 'cast_no', 'Cast / heat no.'), ...etSurface, ...results()], etSurfaceColumns),

  // PAUT
  make('paut_weld', 'PAUT', 'Welds', 'results', [
    ...common(), nf('Item', 'thickness', 'Parent thickness', 'mm'), t('Item', 'joint', 'Joint type / prep'),
    t('Test conditions', 'instrument', 'Instrument / software', { placeholder: 'e.g. Model, firmware, setup file' }),
    t('Test conditions', 'probe', 'Probe', { placeholder: 'e.g. 5L64 linear, 0.6 mm pitch' }),
    t('Test conditions', 'wedge', 'Wedge', { placeholder: 'e.g. SA2-N55S, contoured to 168 mm OD' }),
    t('Test conditions', 'focal_laws', 'Focal laws', { placeholder: 'e.g. S-scan 40–70°, 1° step, focus 25 mm', wide: true }),
    t('Test conditions', 'tcg', 'TCG / reference', { placeholder: 'e.g. TCG on 3 mm SDH, 3 points' }),
    nf('Test conditions', 'ref_sensitivity', 'Reference sensitivity', 'dB'),
    t('Test conditions', 'scan_sensitivity', 'Scanning sensitivity', { placeholder: 'e.g. Ref +6 dB' }),
    t('Test conditions', 'encoder', 'Encoder calibration', { placeholder: 'e.g. 500 mm check, error < 1%' }),
    t('Test conditions', 'scan_plan', 'Scan plan', { placeholder: 'e.g. Plan SP-007, index offsets 10/25 mm both sides', wide: true }),
    t('Test conditions', 'couplant', 'Couplant'),
    nf('Test conditions', 'temperature', 'Surface temperature', '°C'),
    t('Test conditions', 'cal_check', 'Calibration check before / after', { wide: true }),
    ...results(),
  ], [
    { key: 'item', label: 'Weld ID', width: '10%' },
    { key: 'data_file', label: 'Data file', width: '12%' },
    { key: 'position', label: 'Start (mm)', type: 'number', width: '8%' },
    { key: 'length', label: 'Length (mm)', type: 'number', width: '8%' },
    { key: 'depth', label: 'Depth (mm)', type: 'number', width: '8%' },
    { key: 'height', label: 'Height (mm)', type: 'number', width: '8%' },
    { key: 'amplitude', label: 'Amplitude (% / dB)', width: '9%' },
    { key: 'indication', label: 'Indication', type: 'select', options: ['None', 'Planar', 'Volumetric', 'Lack of fusion', 'Porosity', 'Slag', 'Root defect', 'Other'], width: '11%' },
    { key: 'result', label: 'Result', type: 'select', options: RESULT, width: '10%' },
    { key: 'comment', label: 'Comment' },
  ]),

  // TOFD
  make('tofd_weld', 'TOFD', 'Welds', 'results', [
    ...common(), nf('Item', 'thickness', 'Parent thickness', 'mm'), t('Item', 'joint', 'Joint type / prep'),
    t('Test conditions', 'probes', 'Probes', { placeholder: 'e.g. 2 × 5 MHz 6 mm' }),
    t('Test conditions', 'wedges', 'Wedge angle', { placeholder: 'e.g. 60°' }),
    nf('Test conditions', 'pcs', 'Probe centre separation', 'mm'),
    t('Test conditions', 'depth_range', 'Depth coverage / zones', { placeholder: 'e.g. 0–25 mm, single zone' }),
    t('Test conditions', 'sensitivity_setting', 'Sensitivity setting', { placeholder: 'e.g. Lateral wave 40–80% FSH; grain noise 5–10%' }),
    t('Test conditions', 'encoder', 'Encoder calibration'),
    t('Test conditions', 'dead_zones', 'Dead zones', { placeholder: 'e.g. Upper 3 mm — covered by PAUT' }),
    t('Test conditions', 'couplant', 'Couplant'),
    nf('Test conditions', 'temperature', 'Surface temperature', '°C'),
    t('Test conditions', 'cal_check', 'Calibration check before / after', { wide: true }),
    ...results('e.g. Near-surface dead zone not covered by TOFD'),
  ], [
    { key: 'item', label: 'Weld ID', width: '10%' },
    { key: 'data_file', label: 'Data file', width: '12%' },
    { key: 'position', label: 'Start (mm)', type: 'number', width: '9%' },
    { key: 'length', label: 'Length (mm)', type: 'number', width: '9%' },
    { key: 'depth', label: 'Top depth (mm)', type: 'number', width: '9%' },
    { key: 'height', label: 'Height (mm)', type: 'number', width: '9%' },
    { key: 'indication', label: 'Indication', type: 'select', options: ['None', 'Upper-surface breaking', 'Embedded', 'Lower-surface breaking', 'Point', 'Other'], width: '13%' },
    { key: 'result', label: 'Result', type: 'select', options: RESULT, width: '10%' },
    { key: 'comment', label: 'Comment' },
  ]),

  // VACBOX
  make('vacbox', 'VBOX', 'Welds / floor seams', 'results', [
    ...common(), t('Item', 'tank_id', 'Tank / vessel ID'),
    nf('Test conditions', 'vacuum', 'Vacuum (partial)', 'kPa'),
    nf('Test conditions', 'dwell_time', 'Hold time per position', 's'),
    t('Test conditions', 'solution', 'Leak test solution', { placeholder: 'e.g. Bubble solution, batch in consumables' }),
    t('Test conditions', 'box', 'Vacuum box / gauge', { placeholder: 'e.g. Flat box 750 mm, gauge S/N VG-12' }),
    nf('Test conditions', 'surface_temp', 'Surface temperature', '°C'),
    ...visibleLight,
    ...results('e.g. Corner welds behind columns tested with corner box'),
  ], [
    { key: 'item', label: 'Seam / weld ID', width: '15%' },
    { key: 'location', label: 'Box positions / extent', width: '20%' },
    { key: 'result', label: 'Result', type: 'select', options: ['No leak', 'Leak', 'Not tested'], width: '13%' },
    { key: 'repair', label: 'Repair ref.', width: '14%' },
    { key: 'comment', label: 'Comment' },
  ]),

  // VT
  make('vt_results', 'VT', 'Welds', 'results', [
    ...common(),
    t('Test conditions', 'access', 'Viewing access', { type: 'select', options: ['Direct', 'Remote (camera / borescope)', 'Mirror'] }),
    nf('Test conditions', 'white_light', 'Light at surface', 'lx'),
    t('Test conditions', 'aids', 'Aids used', { placeholder: 'e.g. Weld gauge, torch, 5× magnifier' }),
    ...results(),
  ], indicationColumns(['None', 'Undercut', 'Porosity', 'Crack', 'Overlap', 'Excess reinforcement', 'Spatter', 'Other'])),

  // MFL
  make('mfl_floor', 'MFL', 'Tank floors', 'results', [
    ...common(),
    t('Item', 'tank_id', 'Tank ID', { placeholder: 'e.g. TK-104' }),
    nf('Item', 'nominal', 'Nominal plate thickness', 'mm'),
    t('Item', 'coating', 'Floor coating', { placeholder: 'e.g. Epoxy ~500 µm / none' }),
    t('Test conditions', 'scanner', 'Scanner', { placeholder: 'Make / model / S/N (also list under equipment)' }),
    nf('Test conditions', 'threshold', 'Reporting threshold', '% wall loss'),
    t('Test conditions', 'cal_plate', 'Calibration plate', { placeholder: 'e.g. 6 mm plate, 20/40/60% pits, CN-CP-02' }),
    t('Test conditions', 'sensitivity_check', 'Sensitivity check', { placeholder: 'e.g. 20% pit detected each pass, start/mid/end' }),
    nf('Test conditions', 'coverage', 'Floor coverage scanned', '%'),
    t('Test conditions', 'prove_up', 'Prove-up method', { placeholder: 'e.g. UT thickness of all indications ≥ threshold' }),
    nf('Test conditions', 'temperature', 'Floor temperature', '°C'),
    ...results('e.g. 300 mm band at shell and sumps not scannable — UT/visual'),
  ], [
    { key: 'item', label: 'Plate', width: '9%' },
    { key: 'location', label: 'Location (x / y mm)', width: '15%' },
    { key: 'side', label: 'Side', type: 'select', options: ['Top', 'Bottom', 'Unconfirmed'], width: '11%' },
    { key: 'loss', label: 'Est. loss (%)', type: 'number', width: '9%' },
    { key: 'remaining', label: 'Prove-up UT (mm)', type: 'number', width: '10%' },
    { key: 'result', label: 'Result', type: 'select', options: ['Accept', 'Monitor', 'Repair', 'Reject', 'Not tested'], width: '11%' },
    { key: 'comment', label: 'Comment' },
  ]),

  // Weld inspection
  make('wi_fitup', 'WI', 'Fit-up checks', 'results', [
    ...wiHeader,
    t('Test conditions', 'gauges', 'Gauges used', { placeholder: 'e.g. Cambridge gauge, taper gauge, contact thermometer' }),
    t('Test conditions', 'consumables_check', 'Welding consumables checked', { placeholder: 'e.g. E7018 H4R, batch 2291, oven 120 °C' }),
    ...results(),
  ], [
    { key: 'item', label: 'Joint ID', width: '11%' },
    { key: 'root_gap', label: 'Root gap (mm)', type: 'number', width: '9%' },
    { key: 'bevel', label: 'Bevel angle (°)', type: 'number', width: '9%' },
    { key: 'root_face', label: 'Root face (mm)', type: 'number', width: '9%' },
    { key: 'mismatch', label: 'Hi-lo (mm)', type: 'number', width: '9%' },
    { key: 'preheat', label: 'Preheat (°C)', type: 'number', width: '9%' },
    { key: 'cleanliness', label: 'Cleanliness', type: 'select', options: ['OK', 'Not OK'], width: '10%' },
    { key: 'result', label: 'Result', type: 'select', options: ['Accept', 'Reject', 'Hold'], width: '10%' },
    { key: 'comment', label: 'Comment' },
  ]),
  make('wi_new_weld', 'WI', 'New welds', 'results', [
    ...wiHeader,
    nf('Test conditions', 'white_light', 'Light at surface', 'lx'),
    t('Test conditions', 'gauges', 'Gauges / aids used', { placeholder: 'e.g. Cambridge gauge, fillet gauge, torch' }),
    t('Test conditions', 'interpass', 'Interpass temperature checks', { placeholder: 'e.g. Max 250 °C — contact thermometer' }),
    ...results(),
  ], [
    { key: 'item', label: 'Weld ID', width: '11%' },
    { key: 'welder', label: 'Welder ID', width: '9%' },
    { key: 'size', label: 'Size / leg (mm)', width: '10%' },
    { key: 'profile', label: 'Profile', type: 'select', options: ['OK', 'Excess convexity', 'Underfill', 'Unequal legs'], width: '12%' },
    { key: 'undercut', label: 'Undercut (mm)', type: 'number', width: '9%' },
    { key: 'imperfections', label: 'Other imperfections', width: '14%' },
    { key: 'result', label: 'Result', type: 'select', options: RESULT, width: '10%' },
    { key: 'comment', label: 'Comment' },
  ]),
  make('wi_welder_qual', 'WI', 'Welder qualification', 'results', [
    t('Technique', 'standard', 'Qualification standard', { type: 'select', options: ['AS/NZS 2980', 'ISO 9606-1', 'AS/NZS 1554.1 cl. 4.12', 'ASME IX', 'AWS D1.1'] }),
    t('Technique', 'test_date', 'Date of test', { type: 'date' }),
    t('Item', 'welder_name', 'Welder name'),
    t('Item', 'welder_id', 'Welder ID / stamp'),
    t('Item', 'wps', 'WPS no.'),
    t('Item', 'process', 'Process', { placeholder: 'e.g. 111 MMAW / 135 GMAW' }),
    t('Item', 'position', 'Position', { placeholder: 'e.g. PF (3G up), H-L045 (6G)' }),
    t('Item', 'material', 'Parent material group'),
    nf('Item', 'thickness', 'Test piece thickness', 'mm'),
    nf('Item', 'diameter', 'Test piece OD (pipe)', 'mm'),
    t('Item', 'filler', 'Filler / consumable', { placeholder: 'e.g. E7018-1 H4R Ø3.2' }),
    t('Test conditions', 'witness', 'Witnessed by'),
    t('Test conditions', 'lab', 'Testing laboratory', { placeholder: 'For bends / macros / RT' }),
    t('Results', 'range', 'Range of qualification', { type: 'textarea', wide: true, placeholder: 'e.g. Positions all except PG; thickness 3–40 mm; OD ≥ 84 mm' }),
    ...results(),
  ], [
    { key: 'item', label: 'Test', type: 'select', options: ['Visual', 'Root bend', 'Face bend', 'Side bend', 'Macro', 'Fracture', 'RT', 'UT', 'Other'], width: '13%' },
    { key: 'specimen', label: 'Specimen / report ref.', width: '17%' },
    { key: 'observation', label: 'Observations', width: '30%' },
    { key: 'result', label: 'Result', type: 'select', options: ['Accept', 'Reject'], width: '11%' },
    { key: 'comment', label: 'Comment' },
  ]),
  make('wi_qa', 'WI', 'QA / document review', 'results', [
    t('Technique', 'standard', 'Standard / specification'),
    t('Technique', 'procedure', 'ITP / checklist ref.'),
    t('Technique', 'test_date', 'Date of review', { type: 'date' }),
    t('Item', 'drawing_ref', 'Package / drawing ref.'),
    ...results(),
  ], [
    { key: 'item', label: 'Item checked', width: '20%' },
    { key: 'reference', label: 'Requirement / reference', width: '20%' },
    { key: 'finding', label: 'Finding', width: '26%' },
    { key: 'result', label: 'Result', type: 'select', options: ['Accept', 'Reject', 'Observation', 'N/A'], width: '12%' },
    { key: 'comment', label: 'Action / comment' },
  ]),
];

export const templateFor = (key: string) => TEMPLATES.find((x) => x.key === key) ?? TEMPLATES[0];
export const templatesFor = (method: string) => TEMPLATES.filter((x) => x.method === method);
export const techniqueName = (code: string) => TECHNIQUES.find((x) => x.code === code)?.name ?? code;
export const techniqueShort = (code: string) => (code === 'VBOX' ? 'VACBOX' : code);

// Results that count against the item (shown red; summarised on the report).
export const isBadResult = (v: unknown) => v === 'Reject' || v === 'Repair' || v === 'Leak' || v === 'Plug';

export type ReadingStatus = 'ok' | 'below_nominal' | 'below_min' | 'none';

export function readingStatus(value: number | null, nominal: number | null, min: number | null): ReadingStatus {
  if (value === null || Number.isNaN(value)) return 'none';
  if (min !== null && value < min) return 'below_min';
  if (nominal !== null && value < nominal) return 'below_nominal';
  return 'ok';
}

export const toNum = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
export { toNum as num };

// Turns pasted spreadsheet text into readings. Accepts:
//   location <tab> value [<tab> comment]   or   value only (one per line)
export function parsePaste(text: string): { location: string | null; value: number | null; comment: string | null }[] {
  return text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim()).map((line) => {
    // Excel/Sheets paste uses tabs; CSV uses ; or , (comma only when there's no tab or ;, so 10,2 stays a number).
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : /^[^,]*,\s*\d/.test(line) && !/^\d+,\d+$/.test(line.trim()) ? ',' : null;
    const cells = (sep ? line.split(sep) : [line]).map((c) => c.trim());
    if (cells.length === 1) {
      const v = toNum(cells[0]);
      return v === null ? { location: null, value: null, comment: cells[0] } : { location: null, value: v, comment: null };
    }
    const v = toNum(cells[1]);
    return { location: cells[0] || null, value: v, comment: (v === null ? cells[1] : cells[2]) || cells.slice(v === null ? 2 : 3).join(' ') || null };
  });
}

// "A1" + 3 → A1, A2, A3 ; "TML-07" → TML-08 …
export function nextLocations(last: string | null, count: number): string[] {
  const m = (last ?? '').match(/^(.*?)(\d+)$/);
  const prefix = m ? m[1] : last ? `${last}-` : 'P';
  const start = m ? Number(m[2]) + 1 : 1;
  const width = m ? m[2].length : 1;
  return Array.from({ length: count }, (_, i) => `${prefix}${String(start + i).padStart(width, '0')}`);
}

// Mirrors the database rule check so technicians see limits as they type.
export interface TemplateRule { template: string; key: string; label: string; required: boolean; min_value: number | null; max_value: number | null; unit: string | null; when_key: string | null; when_value: string | null; source?: string }
export function ruleHint(rules: TemplateRule[], key: string, content: Record<string, unknown>): { text: string; bad: boolean } | null {
  const r = rules.find((x) => x.key === key && (!x.when_key || content[x.when_key] === x.when_value));
  if (!r) return rules.some((x) => x.key === key) ? { text: 'Not needed for this set-up', bad: false } : null;
  const lim = r.min_value != null && r.max_value != null ? `${r.min_value}–${r.max_value} ${r.unit ?? ''}`
    : r.min_value != null ? `≥ ${r.min_value} ${r.unit ?? ''}` : r.max_value != null ? `≤ ${r.max_value} ${r.unit ?? ''}` : '';
  const v = toNum(content[key]);
  const bad = v !== null && ((r.min_value != null && v < Number(r.min_value)) || (r.max_value != null && v > Number(r.max_value)));
  return { text: [r.required ? 'Required' : '', lim.trim() && r.source === 'procedure' ? `${lim.trim()} (procedure)` : lim.trim()].filter(Boolean).join(' · '), bad };
}
