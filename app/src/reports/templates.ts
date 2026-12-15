// Worksheet templates. Each template lists its header fields (including the
// test variables NATA-style raw data needs) and the columns of its results grid.
// Required fields and limits are checked by the database (table template_rules);
// option values used in conditional rules must match exactly.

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
  name: string;
  method: string;
  kind: 'thickness' | 'results';
  fields: TemplateField[];
  columns: GridColumn[];
}

const VISIBLE = 'Colour contrast (visible)';
const FLUOR = 'Fluorescent';
const RESULT = ['Accept', 'Reject', 'Not tested'];

const common = (method: string): TemplateField[] => [
  { section: 'Technique', key: 'standard', label: 'Standard' },
  { section: 'Technique', key: 'procedure', label: 'Procedure' },
  { section: 'Technique', key: 'acceptance', label: 'Acceptance criteria', wide: true },
  { section: 'Technique', key: 'extent', label: 'Extent of testing' },
  { section: 'Technique', key: 'test_date', label: 'Date of test', type: 'date' },
  { section: 'Item', key: 'drawing_ref', label: 'Drawing / tag ref.' },
  { section: 'Item', key: 'material', label: 'Material', placeholder: method === 'PT' ? 'e.g. 316L stainless' : 'e.g. Carbon steel' },
  { section: 'Item', key: 'surface', label: 'Surface condition', type: 'select', options: ['As welded', 'Ground / dressed', 'Painted', 'Blast cleaned', 'Machined'] },
];

const lightFields: TemplateField[] = [
  { section: 'Test conditions', key: 'white_light', label: 'White light at surface', type: 'number', unit: 'lx', placeholder: 'if colour contrast' },
  { section: 'Test conditions', key: 'uv_intensity', label: 'UV-A at surface', type: 'number', unit: 'µW/cm²', placeholder: 'if fluorescent' },
  { section: 'Test conditions', key: 'ambient_light', label: 'Ambient visible light', type: 'number', unit: 'lx', placeholder: 'if fluorescent' },
];

const resultsColumns: GridColumn[] = [
  { key: 'item', label: 'Item / weld ID', width: '15%' },
  { key: 'location', label: 'Location / extent', width: '17%' },
  { key: 'indication', label: 'Indication', type: 'select', options: ['None', 'Linear', 'Rounded', 'Aligned', 'Other'], width: '13%' },
  { key: 'size', label: 'Size (mm)', type: 'number', width: '10%' },
  { key: 'result', label: 'Result', type: 'select', options: RESULT, width: '13%' },
  { key: 'comment', label: 'Comment' },
];

export const TEMPLATES: WorksheetTemplate[] = [
  {
    key: 'ut_thickness', name: 'UT thickness survey', method: 'UT', kind: 'thickness',
    fields: [
      ...common('UT'),
      { section: 'Item', key: 'nominal', label: 'Nominal thickness', type: 'number', unit: 'mm' },
      { section: 'Item', key: 'min_allowed', label: 'Minimum allowable', type: 'number', unit: 'mm' },
      { section: 'Test conditions', key: 'temperature', label: 'Surface temperature', type: 'number', unit: '°C' },
      { section: 'Test conditions', key: 'couplant', label: 'Couplant', placeholder: 'e.g. Glycerine gel' },
      { section: 'Test conditions', key: 'probe', label: 'Probe', placeholder: 'e.g. Dual 5 MHz 10 mm' },
      { section: 'Test conditions', key: 'cal_block', label: 'Calibration / reference block', placeholder: 'e.g. 5-step block CN-RB-03' },
      { section: 'Test conditions', key: 'velocity', label: 'Velocity', type: 'number', unit: 'm/s' },
      { section: 'Test conditions', key: 'cal_check', label: 'Calibration check before / after', placeholder: 'e.g. 3.00 / 10.00 mm OK before and after', wide: true },
      { section: 'Results', key: 'summary', label: 'Results summary', type: 'textarea', wide: true },
      { section: 'Results', key: 'limitations', label: 'Limitations', type: 'textarea', wide: true, placeholder: 'e.g. No access to P3 — clamp' },
    ],
    columns: [
      { key: 'location', label: 'Location' },
      { key: 'value', label: 'Reading (mm)', type: 'number' },
      { key: 'comment', label: 'Comment' },
    ],
  },
  {
    key: 'mt_results', name: 'MT inspection', method: 'MT', kind: 'results',
    fields: [
      ...common('MT'),
      { section: 'Test conditions', key: 'magnetisation', label: 'Magnetisation technique', type: 'select', options: ['Yoke', 'Prods', 'Permanent magnet', 'Coil', 'Current flow (bench)'] },
      { section: 'Test conditions', key: 'current', label: 'Current type', type: 'select', options: ['AC', 'HWDC', 'FWDC', 'DC', 'Permanent'] },
      { section: 'Test conditions', key: 'lift_test', label: 'Yoke lift test', placeholder: 'e.g. 4.5 kg AC — pass' },
      { section: 'Test conditions', key: 'field_check', label: 'Field indicator / strength check', placeholder: 'e.g. Flux indicator — clear indication' },
      { section: 'Test conditions', key: 'particles', label: 'Detection media', type: 'select', options: [VISIBLE, FLUOR] },
      { section: 'Test conditions', key: 'background', label: 'Contrast background', placeholder: 'e.g. White contrast paint' },
      { section: 'Test conditions', key: 'surface_temp', label: 'Surface temperature', type: 'number', unit: '°C' },
      ...lightFields,
      { section: 'Test conditions', key: 'demag', label: 'Demagnetisation', placeholder: 'e.g. Not required / done' },
      { section: 'Results', key: 'summary', label: 'Results summary', type: 'textarea', wide: true },
      { section: 'Results', key: 'limitations', label: 'Limitations', type: 'textarea', wide: true },
    ],
    columns: resultsColumns,
  },
  {
    key: 'pt_results', name: 'PT inspection', method: 'PT', kind: 'results',
    fields: [
      ...common('PT'),
      { section: 'Test conditions', key: 'penetrant_type', label: 'Penetrant system', type: 'select', options: [VISIBLE, FLUOR] },
      { section: 'Test conditions', key: 'removal', label: 'Excess removal', type: 'select', options: ['Solvent', 'Water washable', 'Post-emulsifiable'] },
      { section: 'Test conditions', key: 'surface_temp', label: 'Surface temperature', type: 'number', unit: '°C' },
      { section: 'Test conditions', key: 'dwell_time', label: 'Penetrant dwell time', type: 'number', unit: 'min' },
      { section: 'Test conditions', key: 'dev_time', label: 'Development time', type: 'number', unit: 'min' },
      ...lightFields,
      { section: 'Results', key: 'summary', label: 'Results summary', type: 'textarea', wide: true },
      { section: 'Results', key: 'limitations', label: 'Limitations', type: 'textarea', wide: true },
    ],
    columns: resultsColumns,
  },
  {
    key: 'vt_results', name: 'Visual inspection', method: 'VT', kind: 'results',
    fields: [
      ...common('VT'),
      { section: 'Test conditions', key: 'access', label: 'Viewing access', type: 'select', options: ['Direct', 'Remote (camera / borescope)', 'Mirror'] },
      { section: 'Test conditions', key: 'white_light', label: 'Light at surface', type: 'number', unit: 'lx' },
      { section: 'Test conditions', key: 'aids', label: 'Aids used', placeholder: 'e.g. Weld gauge, torch, 5× magnifier' },
      { section: 'Results', key: 'summary', label: 'Results summary', type: 'textarea', wide: true },
      { section: 'Results', key: 'limitations', label: 'Limitations', type: 'textarea', wide: true },
    ],
    columns: resultsColumns,
  },
];


// Added templates ------------------------------------------------------------------------------
const UT_WELD: WorksheetTemplate = {
  key: 'ut_weld', name: 'UT weld examination', method: 'UT', kind: 'results',
  fields: [
    ...common('UT'),
    { section: 'Item', key: 'thickness', label: 'Parent thickness', type: 'number', unit: 'mm' },
    { section: 'Item', key: 'joint', label: 'Joint type / prep', placeholder: 'e.g. Single-V butt, 60°' },
    { section: 'Test conditions', key: 'probes', label: 'Probes (angle / frequency / size)', placeholder: 'e.g. 0° 5 MHz 10 mm; 45°/60°/70° 4 MHz 8×9', wide: true },
    { section: 'Test conditions', key: 'couplant', label: 'Couplant' },
    { section: 'Test conditions', key: 'cal_block', label: 'Calibration / reference blocks', placeholder: 'e.g. IIW V1, V2, DAC block CN-RB-07' },
    { section: 'Test conditions', key: 'reference', label: 'Reference level method', type: 'select', options: ['DAC', 'TCG', 'DGS', 'Side-drilled hole', 'Notch'] },
    { section: 'Test conditions', key: 'ref_sensitivity', label: 'Reference sensitivity', type: 'number', unit: 'dB' },
    { section: 'Test conditions', key: 'transfer_correction', label: 'Transfer correction', type: 'number', unit: 'dB' },
    { section: 'Test conditions', key: 'scan_sensitivity', label: 'Scanning sensitivity', placeholder: 'e.g. Reference +6 dB' },
    { section: 'Test conditions', key: 'temperature', label: 'Surface temperature', type: 'number', unit: '°C' },
    { section: 'Test conditions', key: 'cal_check', label: 'Calibration check before / after', placeholder: 'e.g. Range and DAC verified before and after — OK', wide: true },
    { section: 'Results', key: 'summary', label: 'Results summary', type: 'textarea', wide: true },
    { section: 'Results', key: 'limitations', label: 'Limitations', type: 'textarea', wide: true, placeholder: 'e.g. Cap not dressed — scanning from one side only' },
  ],
  columns: [
    { key: 'item', label: 'Weld ID', width: '11%' },
    { key: 'position', label: 'Position from datum (mm)', type: 'number', width: '11%' },
    { key: 'depth', label: 'Depth (mm)', type: 'number', width: '9%' },
    { key: 'length', label: 'Length (mm)', type: 'number', width: '9%' },
    { key: 'amplitude', label: 'Amplitude (dB / %DAC)', width: '11%' },
    { key: 'indication', label: 'Indication', type: 'select', options: ['None', 'Planar', 'Volumetric', 'Lack of fusion', 'Porosity', 'Slag', 'Root defect', 'Other'], width: '12%' },
    { key: 'result', label: 'Result', type: 'select', options: RESULT, width: '11%' },
    { key: 'comment', label: 'Comment' },
  ],
};

const ET_SURFACE: WorksheetTemplate = {
  key: 'et_surface', name: 'ET surface inspection', method: 'ET', kind: 'results',
  fields: [
    ...common('ET'),
    { section: 'Test conditions', key: 'instrument_setup', label: 'Instrument settings', placeholder: 'e.g. Gain 52 dB, phase 180°, filters HP 2 Hz', wide: true },
    { section: 'Test conditions', key: 'probe', label: 'Probe', placeholder: 'e.g. Pencil, absolute' },
    { section: 'Test conditions', key: 'frequency', label: 'Frequency', type: 'number', unit: 'kHz' },
    { section: 'Test conditions', key: 'reference_block', label: 'Reference block', placeholder: 'e.g. 0.5 / 1.0 / 2.0 mm notches, CN-RB-11' },
    { section: 'Test conditions', key: 'sensitivity_check', label: 'Sensitivity set-up', placeholder: 'e.g. 1.0 mm notch = 80% FSH' },
    { section: 'Test conditions', key: 'coating_thickness', label: 'Coating thickness', type: 'number', unit: 'µm' },
    { section: 'Test conditions', key: 'lift_off', label: 'Lift-off compensation', placeholder: 'e.g. Balanced on coating shim 250 µm' },
    { section: 'Test conditions', key: 'cal_check', label: 'Calibration check before / after', wide: true },
    { section: 'Results', key: 'summary', label: 'Results summary', type: 'textarea', wide: true },
    { section: 'Results', key: 'limitations', label: 'Limitations', type: 'textarea', wide: true },
  ],
  columns: [
    { key: 'item', label: 'Item / weld ID', width: '14%' },
    { key: 'location', label: 'Location / extent', width: '17%' },
    { key: 'indication', label: 'Indication', type: 'select', options: ['None', 'Linear', 'Branched', 'Other'], width: '12%' },
    { key: 'length', label: 'Length (mm)', type: 'number', width: '9%' },
    { key: 'depth', label: 'Est. depth (mm)', type: 'number', width: '9%' },
    { key: 'result', label: 'Result', type: 'select', options: RESULT, width: '12%' },
    { key: 'comment', label: 'Comment' },
  ],
};

const MFL_FLOOR: WorksheetTemplate = {
  key: 'mfl_floor', name: 'MFL tank floor scan', method: 'MFL', kind: 'results',
  fields: [
    ...common('MFL'),
    { section: 'Item', key: 'tank_id', label: 'Tank ID', placeholder: 'e.g. TK-104' },
    { section: 'Item', key: 'nominal', label: 'Nominal plate thickness', type: 'number', unit: 'mm' },
    { section: 'Item', key: 'coating', label: 'Floor coating', placeholder: 'e.g. Epoxy ~500 µm / none' },
    { section: 'Test conditions', key: 'scanner', label: 'Scanner', placeholder: 'Make / model / S/N (also list under equipment)' },
    { section: 'Test conditions', key: 'threshold', label: 'Reporting threshold', type: 'number', unit: '% wall loss' },
    { section: 'Test conditions', key: 'cal_plate', label: 'Calibration plate', placeholder: 'e.g. 6 mm plate, 20/40/60% pits, CN-CP-02' },
    { section: 'Test conditions', key: 'sensitivity_check', label: 'Sensitivity check', placeholder: 'e.g. 20% pit detected each pass, start/mid/end' },
    { section: 'Test conditions', key: 'coverage', label: 'Floor coverage scanned', type: 'number', unit: '%' },
    { section: 'Test conditions', key: 'prove_up', label: 'Prove-up method', placeholder: 'e.g. UT thickness of all indications ≥ threshold' },
    { section: 'Test conditions', key: 'temperature', label: 'Floor temperature', type: 'number', unit: '°C' },
    { section: 'Results', key: 'summary', label: 'Results summary', type: 'textarea', wide: true },
    { section: 'Results', key: 'limitations', label: 'Limitations', type: 'textarea', wide: true, placeholder: 'e.g. 300 mm band at shell and sumps not scannable — UT/visual' },
  ],
  columns: [
    { key: 'item', label: 'Plate', width: '9%' },
    { key: 'location', label: 'Location (x / y mm)', width: '15%' },
    { key: 'side', label: 'Side', type: 'select', options: ['Top', 'Bottom', 'Unconfirmed'], width: '11%' },
    { key: 'loss', label: 'Est. loss (%)', type: 'number', width: '9%' },
    { key: 'remaining', label: 'Prove-up UT (mm)', type: 'number', width: '10%' },
    { key: 'result', label: 'Result', type: 'select', options: ['Accept', 'Monitor', 'Repair', 'Reject', 'Not tested'], width: '11%' },
    { key: 'comment', label: 'Comment' },
  ],
};

TEMPLATES.push(UT_WELD, ET_SURFACE, MFL_FLOOR);

// Results that count against the item (shown red; summarised on the report).
export const isBadResult = (v: unknown) => v === 'Reject' || v === 'Repair';

export const templateFor = (key: string) => TEMPLATES.find((t) => t.key === key) ?? TEMPLATES[0];
export const templatesFor = (method: string) => TEMPLATES.filter((t) => t.method === method);

export type ReadingStatus = 'ok' | 'below_nominal' | 'below_min' | 'none';

export function readingStatus(value: number | null, nominal: number | null, min: number | null): ReadingStatus {
  if (value === null || Number.isNaN(value)) return 'none';
  if (min !== null && value < min) return 'below_min';
  if (nominal !== null && value < nominal) return 'below_nominal';
  return 'ok';
}

export const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

// Turns pasted spreadsheet text into readings. Accepts:
//   location <tab> value [<tab> comment]   or   value only (one per line)
export function parsePaste(text: string): { location: string | null; value: number | null; comment: string | null }[] {
  return text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim()).map((line) => {
    // Excel/Sheets paste uses tabs; CSV uses ; or , (comma only when there's no tab or ;, so 10,2 stays a number).
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : /^[^,]*,\s*\d/.test(line) && !/^\d+,\d+$/.test(line.trim()) ? ',' : null;
    const cells = (sep ? line.split(sep) : [line]).map((c) => c.trim());
    if (cells.length === 1) {
      const v = num(cells[0]);
      return v === null ? { location: null, value: null, comment: cells[0] } : { location: null, value: v, comment: null };
    }
    const v = num(cells[1]);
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
export interface TemplateRule { template: string; key: string; label: string; required: boolean; min_value: number | null; max_value: number | null; unit: string | null; when_key: string | null; when_value: string | null }
export function ruleHint(rules: TemplateRule[], key: string, content: Record<string, unknown>): { text: string; bad: boolean } | null {
  const r = rules.find((x) => x.key === key && (!x.when_key || content[x.when_key] === x.when_value));
  if (!r) return rules.some((x) => x.key === key) ? { text: 'Not needed for this set-up', bad: false } : null;
  const lim = r.min_value != null && r.max_value != null ? `${r.min_value}–${r.max_value} ${r.unit ?? ''}`
    : r.min_value != null ? `≥ ${r.min_value} ${r.unit ?? ''}` : r.max_value != null ? `≤ ${r.max_value} ${r.unit ?? ''}` : '';
  const v = num(content[key]);
  const bad = v !== null && ((r.min_value != null && v < Number(r.min_value)) || (r.max_value != null && v > Number(r.max_value)));
  return { text: [r.required ? 'Required' : '', lim.trim()].filter(Boolean).join(' · '), bad };
}
