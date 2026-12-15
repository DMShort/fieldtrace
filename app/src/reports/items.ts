// What a results row is about. A technician might MT welds one day (welder, WPS,
// weld date, pipe size or plate thickness), an area of a structure the next, or
// bolts. Each row has an item type and that type's details, stored in the row's
// data alongside the results columns.

export interface ItemField { key: string; label: string; type?: 'text' | 'number' | 'date' | 'select'; unit?: string; options?: string[]; placeholder?: string; when?: { key: string; value: string } }
export interface ItemType { key: string; label: string; fields: ItemField[] }

export const NPS_OD: Record<string, number> = {
  '1/2"': 21.3, '3/4"': 26.7, '1"': 33.4, '1-1/4"': 42.2, '1-1/2"': 48.3, '2"': 60.3, '2-1/2"': 73.0, '3"': 88.9,
  '4"': 114.3, '5"': 141.3, '6"': 168.3, '8"': 219.1, '10"': 273.0, '12"': 323.8, '14"': 355.6, '16"': 406.4,
  '18"': 457.0, '20"': 508.0, '24"': 610.0, '30"': 762.0, '36"': 914.0,
};
const SCHEDULES = ['5S', '10S', '10', '20', '30', '40S', 'STD', '40', '60', '80S', 'XS', '80', '100', '120', '140', '160', 'XXS'];

const pipeFields = (when?: ItemField['when']): ItemField[] => [
  { key: 'nps', label: 'NPS', type: 'select', options: Object.keys(NPS_OD), when },
  { key: 'od', label: 'OD', type: 'number', unit: 'mm', placeholder: 'fills from NPS', when },
  { key: 'schedule', label: 'Schedule', type: 'select', options: SCHEDULES, when },
  { key: 'wt', label: 'Wall thickness', type: 'number', unit: 'mm', when },
];

export const ITEM_TYPES: ItemType[] = [
  { key: 'weld', label: 'Weld', fields: [
    { key: 'joint', label: 'Joint', type: 'select', options: ['Butt', 'Fillet', 'Branch / nozzle', 'Socket', 'Lap', 'Seal', 'Repair'] },
    { key: 'form', label: 'On', type: 'select', options: ['Pipe', 'Plate', 'Section'] },
    ...pipeFields({ key: 'form', value: 'Pipe' }),
    { key: 'thickness', label: 'Thickness', type: 'number', unit: 'mm', when: { key: 'form', value: 'Plate' } },
    { key: 'section', label: 'Section size', placeholder: 'e.g. 310UB40', when: { key: 'form', value: 'Section' } },
    { key: 'welder', label: 'Welder ID' },
    { key: 'wps', label: 'WPS' },
    { key: 'weld_date', label: 'Date welded', type: 'date' },
  ] },
  { key: 'pipe', label: 'Pipe', fields: [...pipeFields(), { key: 'line', label: 'Line / spool no.' }] },
  { key: 'plate', label: 'Plate', fields: [
    { key: 'thickness', label: 'Thickness', type: 'number', unit: 'mm' },
    { key: 'size', label: 'Size', placeholder: 'e.g. 2400 × 1200' },
    { key: 'grade', label: 'Grade' },
  ] },
  { key: 'area', label: 'Area / structure', fields: [
    { key: 'area_ref', label: 'Area / member ref.', placeholder: 'e.g. Column C4, north flange' },
    { key: 'extent', label: 'Grid / extent', placeholder: 'e.g. 300 × 300 mm at EL 4.2 m' },
  ] },
  { key: 'bolt', label: 'Bolt / fastener', fields: [
    { key: 'bolt_size', label: 'Size', placeholder: 'e.g. M24' },
    { key: 'bolt_length', label: 'Length', type: 'number', unit: 'mm' },
    { key: 'bolt_grade', label: 'Grade', placeholder: 'e.g. 8.8 / B7' },
    { key: 'qty', label: 'Qty', type: 'number' },
  ] },
  { key: 'component', label: 'Component', fields: [
    { key: 'description', label: 'Description', placeholder: 'e.g. Pump casing P-101A' },
    { key: 'serial', label: 'Tag / serial no.' },
  ] },
];

export const itemType = (key: unknown) => ITEM_TYPES.find((t) => t.key === key);
export const visibleFields = (type: ItemType, data: Record<string, unknown>) => type.fields.filter((f) => !f.when || data[f.when.key] === f.when.value);
export const DETAIL_KEYS = new Set(['item_type', ...ITEM_TYPES.flatMap((t) => t.fields.map((f) => f.key))]);

const fmtD = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('/') : v);

// One line describing the item, e.g. "Butt weld · 6" Sch 40 (168.3 × 7.11) · Welder W12 · WPS-012 · welded 12/12/2026"
export function itemSummary(d: Record<string, unknown>): string {
  const s = (k: string) => (d[k] === undefined || d[k] === null || d[k] === '' ? '' : String(d[k]));
  const pipe = () => {
    const size = [s('nps'), s('schedule') && `Sch ${s('schedule')}`].filter(Boolean).join(' ');
    const dims = s('od') && s('wt') ? `${s('od')} × ${s('wt')}` : s('od') ? `OD ${s('od')}` : s('wt') ? `WT ${s('wt')}` : '';
    return [size, dims && (size ? `(${dims})` : dims)].filter(Boolean).join(' ');
  };
  switch (d.item_type) {
    case 'weld': return [
      s('joint') ? `${s('joint')} weld` : 'Weld',
      s('form') === 'Pipe' ? pipe() : s('form') === 'Plate' && s('thickness') ? `${s('thickness')} mm plate` : s('form') === 'Section' ? s('section') : '',
      s('welder') && `Welder ${s('welder')}`, s('wps'), s('weld_date') && `welded ${fmtD(s('weld_date'))}`,
    ].filter(Boolean).join(' · ');
    case 'pipe': return ['Pipe', pipe(), s('line')].filter(Boolean).join(' · ');
    case 'plate': return ['Plate', s('thickness') && `${s('thickness')} mm`, s('size'), s('grade')].filter(Boolean).join(' · ');
    case 'area': return [s('area_ref') || 'Area', s('extent')].filter(Boolean).join(' · ');
    case 'bolt': return [s('qty') && `${s('qty')} ×`, s('bolt_size') || 'Bolt', s('bolt_length') && `× ${s('bolt_length')}`, s('bolt_grade') && `gr ${s('bolt_grade')}`].filter(Boolean).join(' ').replace(/ × ×/, ' ×');
    case 'component': return [s('description') || 'Component', s('serial')].filter(Boolean).join(' · ');
    default: return '';
  }
}

// Applying a change to item details: NPS fills OD; switching type drops fields that don't belong.
export function applyDetail(data: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  const next: Record<string, unknown> = { ...data, [key]: value };
  if (key === 'nps' && typeof value === 'string' && NPS_OD[value]) next.od = NPS_OD[value];
  if (key === 'item_type') {
    const keep = new Set(itemType(value)?.fields.map((f) => f.key) ?? []);
    for (const k of Object.keys(next)) if (DETAIL_KEYS.has(k) && k !== 'item_type' && !keep.has(k)) delete next[k];
  }
  for (const k of Object.keys(next)) if (next[k] === '' || next[k] === null || next[k] === undefined) delete next[k];
  return next;
}
