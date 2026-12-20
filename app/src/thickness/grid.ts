// Thickness grids: readings laid out as rows × columns on a plate or a pipe.
//
// The layout lives in the worksheet's content.grid. Each reading is still one
// worksheet row ({ location, value, comment, gr, gc }) so the cell history,
// audit trail, offline queue and the report's reading list all work as before.
import { toNum } from '../reports/templates';

export type GridShape = 'plate' | 'pipe';

export interface GridSpec {
  shape: GridShape;
  rows: number;
  cols: number;
  rowLabels: string[];
  colLabels: string[];
  /** What a row / column is called, e.g. "Station" and "Position". */
  rowName: string;
  colName: string;
  /** Pipe outside diameter (mm). */
  od?: number | null;
  /** Distance between rows / columns (mm), used to draw the 3D view to scale. */
  rowSpacing?: number | null;
  colSpacing?: number | null;
}

export const MAX_ROWS = 60;
export const MAX_COLS = 40;

export const CLOCK_4 = ['12:00', '3:00', '6:00', '9:00'];
export const CLOCK_8 = ['12:00', '1:30', '3:00', '4:30', '6:00', '7:30', '9:00', '10:30'];
export const CLOCK_12 = ['12:00', '1:00', '2:00', '3:00', '4:00', '5:00', '6:00', '7:00', '8:00', '9:00', '10:00', '11:00'];

export const letters = (n: number) => Array.from({ length: n }, (_, i) =>
  i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));
export const numbers = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
export const degrees = (n: number) => Array.from({ length: n }, (_, i) => `${Math.round((i * 360) / n)}°`);

export function defaultSpec(shape: GridShape): GridSpec {
  return shape === 'pipe'
    ? { shape, rows: 5, cols: 8, rowLabels: numbers(5), colLabels: [...CLOCK_8], rowName: 'Station', colName: 'Position', od: 168.3, rowSpacing: 150, colSpacing: null }
    : { shape, rows: 5, cols: 6, rowLabels: numbers(5), colLabels: letters(6), rowName: 'Row', colName: 'Column', od: null, rowSpacing: 100, colSpacing: 100 };
}

/** Column labels for a pipe of n positions: clock positions where they divide evenly, else degrees. */
export function pipeLabels(n: number): string[] {
  return n === 4 ? [...CLOCK_4] : n === 8 ? [...CLOCK_8] : n === 12 ? [...CLOCK_12] : degrees(n);
}

export function readSpec(v: unknown): GridSpec | null {
  if (!v || typeof v !== 'object') return null;
  const s = v as Partial<GridSpec>;
  if ((s.shape !== 'plate' && s.shape !== 'pipe') || !s.rows || !s.cols) return null;
  const rows = Math.min(MAX_ROWS, Math.max(1, Math.round(s.rows))); const cols = Math.min(MAX_COLS, Math.max(1, Math.round(s.cols)));
  const fill = (labels: unknown, n: number, make: (n: number) => string[]) => {
    const l = Array.isArray(labels) ? labels.map(String) : [];
    const d = make(n);
    return Array.from({ length: n }, (_, i) => (l[i]?.trim() ? l[i].trim() : d[i]));
  };
  return {
    shape: s.shape, rows, cols,
    rowLabels: fill(s.rowLabels, rows, numbers),
    colLabels: fill(s.colLabels, cols, s.shape === 'pipe' ? pipeLabels : letters),
    rowName: s.rowName?.trim() || (s.shape === 'pipe' ? 'Station' : 'Row'),
    colName: s.colName?.trim() || (s.shape === 'pipe' ? 'Position' : 'Column'),
    od: toNum(s.od), rowSpacing: toNum(s.rowSpacing), colSpacing: toNum(s.colSpacing),
  };
}

export const cellLocation = (spec: GridSpec, r: number, c: number) => `${spec.rowName} ${spec.rowLabels[r]} · ${spec.colLabels[c]}`;

export interface Cell<R> { value: number | null; row: R | null }

/** Readings placed in the grid. Readings without a grid position are returned separately. */
export function layout<R>(spec: GridSpec, rows: R[], data: (r: R) => Record<string, unknown> = (r) => r as Record<string, unknown>) {
  const cells: Cell<R>[][] = Array.from({ length: spec.rows }, () => Array.from({ length: spec.cols }, () => ({ value: null, row: null })));
  const loose: R[] = [];
  for (const r of rows) {
    const d = data(r);
    const gr = toNum(d.gr), gc = toNum(d.gc);
    if (gr === null || gc === null || gr < 0 || gc < 0 || gr >= spec.rows || gc >= spec.cols) { loose.push(r); continue; }
    cells[gr][gc] = { value: toNum(d.value), row: r };
  }
  return { cells, loose };
}

export const matrix = <R,>(cells: Cell<R>[][]) => cells.map((row) => row.map((c) => c.value));

// ---------------------------------------------------------------------------------------------
// Colour scale
//
// With a minimum allowable and a nominal: below minimum is red; from minimum up
// to nominal runs orange → amber → yellow; at or above nominal is green.
// Without them the colours spread over the readings' own range (thin = red).
// ---------------------------------------------------------------------------------------------
export const NO_READING = '#c9ced6';
export const BELOW_MIN = '#b42318';
const STOPS: [number, [number, number, number]][] = [
  [0, [240, 68, 56]], [0.35, [247, 144, 9]], [0.7, [250, 204, 21]], [1, [18, 183, 106]],
];

function lerpColour(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t));
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i]; const [t0, c0] = STOPS[i - 1];
    if (x <= t1) { const k = (x - t0) / (t1 - t0); return [0, 1, 2].map((j) => Math.round(c0[j] + (c1[j] - c0[j]) * k)) as [number, number, number]; }
  }
  return STOPS[STOPS.length - 1][1];
}
const hex = (c: [number, number, number]) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

export interface Scale { low: number; high: number; min: number | null; nominal: number | null; kind: 'limits' | 'range' }

export function scaleFor(values: (number | null)[], nominal: number | null, min: number | null): Scale {
  const v = values.filter((x): x is number => x !== null);
  if (min !== null && nominal !== null && nominal > min) return { low: min, high: nominal, min, nominal, kind: 'limits' };
  const lo = v.length ? Math.min(...v) : 0; const hi = v.length ? Math.max(...v) : 1;
  return { low: min ?? lo, high: nominal ?? (hi > lo ? hi : lo + 1), min, nominal, kind: 'range' };
}

export function colourFor(v: number | null, s: Scale): string {
  if (v === null) return NO_READING;
  if (s.min !== null && v < s.min) return BELOW_MIN;
  return hex(lerpColour((v - s.low) / (s.high - s.low || 1)));
}
export function rgbFor(v: number | null, s: Scale): [number, number, number] {
  const h = colourFor(v, s);
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}
/** Black or white text, whichever reads better on the cell colour. */
export function inkFor(bg: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111' : '#fff';
}

/** Legend entries, thin to thick. */
export function legend(s: Scale): { colour: string; label: string }[] {
  const f = (n: number) => n.toFixed(2);
  const out: { colour: string; label: string }[] = [];
  if (s.min !== null) out.push({ colour: BELOW_MIN, label: `Below ${f(s.min)} (min. allowable)` });
  for (const t of [0, 0.35, 0.7]) out.push({ colour: hex(lerpColour(t)), label: f(s.low + (s.high - s.low) * t) });
  out.push({ colour: hex(lerpColour(1)), label: s.kind === 'limits' || s.nominal !== null ? `${f(s.high)}+ (nominal)` : `${f(s.high)}` });
  out.push({ colour: NO_READING, label: 'No reading' });
  return out;
}

/** Parse a pasted block (rows on lines, cells split by tabs, ; , or spaces) into a matrix. */
export function parseGridPaste(text: string): (number | null)[][] {
  return text.split(/\r?\n/).filter((l) => l.trim()).map((line) => {
    // Tabs (Excel / Sheets), then ;, then spaces; commas only when nothing else separates the cells.
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : /\S\s+\S/.test(line.trim()) ? /\s+/ : ',';
    return line.trim().split(sep).map((c) => toNum(c.trim()));
  });
}
