// Report templates. Each template lists its header fields; the readings grid
// and summary come from the template's `kind`. Add a template here to add a
// report type — no database change needed (content is stored as JSON).

export interface TemplateField {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'textarea' | 'select';
  unit?: string;
  options?: string[];
  placeholder?: string;
  wide?: boolean;
  section: string;
}

export interface ReportTemplate {
  key: string;
  name: string;
  method: string;
  kind: 'thickness';
  fields: TemplateField[];
}

export const TEMPLATES: ReportTemplate[] = [
  {
    key: 'ut_thickness',
    name: 'UT thickness survey',
    method: 'UT',
    kind: 'thickness',
    fields: [
      { section: 'Item', key: 'component', label: 'Component / item', placeholder: 'e.g. Digester 3 shell, course 2' },
      { section: 'Item', key: 'area', label: 'Area / location', placeholder: 'e.g. East side, 2–4 m elevation' },
      { section: 'Item', key: 'drawing_ref', label: 'Drawing / tag ref.' },
      { section: 'Item', key: 'material', label: 'Material', placeholder: 'e.g. Carbon steel A516-70' },
      { section: 'Item', key: 'nominal', label: 'Nominal thickness', type: 'number', unit: 'mm' },
      { section: 'Item', key: 'min_allowed', label: 'Minimum allowable', type: 'number', unit: 'mm' },
      { section: 'Technique', key: 'procedure', label: 'Procedure', placeholder: 'e.g. CN-UT-002 Rev 3' },
      { section: 'Technique', key: 'acceptance', label: 'Acceptance criteria', placeholder: 'e.g. Client spec / min allowable above' },
      { section: 'Technique', key: 'test_date', label: 'Date of test', type: 'date' },
      { section: 'Technique', key: 'surface', label: 'Surface condition', type: 'select', options: ['Painted', 'Bare / ground', 'Coated — through-coat mode', 'Scale removed', 'Corroded'] },
      { section: 'Technique', key: 'temperature', label: 'Surface temperature', type: 'number', unit: '°C' },
      { section: 'Technique', key: 'couplant', label: 'Couplant', placeholder: 'e.g. Glycerine gel' },
      { section: 'Technique', key: 'probe', label: 'Probe', placeholder: 'e.g. Dual 5 MHz 10 mm' },
      { section: 'Technique', key: 'cal_block', label: 'Calibration / reference block', placeholder: 'e.g. 5-step block CN-RB-03' },
      { section: 'Technique', key: 'velocity', label: 'Velocity', type: 'number', unit: 'm/s' },
      { section: 'Results', key: 'summary', label: 'Summary / results', type: 'textarea', wide: true },
      { section: 'Results', key: 'limitations', label: 'Limitations', type: 'textarea', wide: true, placeholder: 'e.g. No access to A3 due to scaffold' },
    ],
  },
];

export const templateFor = (key: string) => TEMPLATES.find((t) => t.key === key) ?? TEMPLATES[0];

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

// "A1" + 3 → A1, A2, A3 ; "TML-07" → TML-07, TML-08 …
export function nextLocations(last: string | null, count: number): string[] {
  const m = (last ?? '').match(/^(.*?)(\d+)$/);
  const prefix = m ? m[1] : last ? `${last}-` : 'P';
  const start = m ? Number(m[2]) + 1 : 1;
  const width = m ? m[2].length : 1;
  return Array.from({ length: count }, (_, i) => `${prefix}${String(start + i).padStart(width, '0')}`);
}
