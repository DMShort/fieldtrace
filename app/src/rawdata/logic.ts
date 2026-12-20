// Shared rules for verification checks and uncertainty budgets (the database applies the same rules; these give
// instant feedback while typing).

export type PointMode = 'within' | 'at_least' | 'at_most';
export interface Point { label: string; reference: number | null; measured: number | null; tolerance: number | null; unit: string; mode: PointMode }
export type Dist = 'normal' | 'rectangular' | 'triangular' | 'u_shaped' | 'standard';
export interface Component { source: string; value: number | null; distribution: Dist; k?: number | null; sensitivity?: number | null; note?: string }

export const pointPassed = (p: Point) => {
  if (p.reference === null || p.measured === null) return null;
  if (p.mode === 'at_least') return p.measured >= p.reference;
  if (p.mode === 'at_most') return p.measured <= p.reference;
  if (p.tolerance === null) return null;
  return Math.abs(p.measured - p.reference) <= Math.abs(p.tolerance) + 1e-9;
};

export const DIST: Record<Dist, { label: string; divisor: (k?: number | null) => number; hint: string }> = {
  normal: { label: 'Normal (from a certificate)', divisor: (k) => (k && k > 0 ? k : 2), hint: 'Expanded uncertainty from a calibration certificate; divide by its k' },
  rectangular: { label: 'Rectangular', divisor: () => Math.sqrt(3), hint: 'Equal chance anywhere within ± the value: resolution, spec limits, drift' },
  triangular: { label: 'Triangular', divisor: () => Math.sqrt(6), hint: 'More likely near the middle than the limits' },
  u_shaped: { label: 'U-shaped', divisor: () => Math.sqrt(2), hint: 'More likely near the limits (e.g. cyclic temperature)' },
  standard: { label: 'Standard uncertainty', divisor: () => 1, hint: 'Already one standard deviation, e.g. repeatability from repeat readings' },
};

export const componentU = (c: Component) =>
  c.value === null ? 0 : (Math.abs(c.value) / DIST[c.distribution].divisor(c.k)) * Math.abs(c.sensitivity ?? 1);

export function budgetResult(cs: Component[], k: number) {
  const uc = Math.sqrt(cs.reduce((a, c) => a + componentU(c) ** 2, 0));
  return { uc, U: k * uc };
}

/** "±0.07 mm (k = 2, about 95 %)" */
export const formatU = (U: number, unit: string, k: number) =>
  `±${U < 0.1 ? U.toFixed(3) : U.toFixed(2)} ${unit} (k = ${Number(k)}${Number(k) === 2 ? ', about 95 %' : ''})`;

/** Starting points for a check, by kind of instrument. Values are typical; the company edits them to suit its procedures. */
export function presetPoints(category: string | null | undefined): Point[] {
  const c = (category ?? '').toLowerCase();
  if (c.includes('thickness')) return [
    { label: 'Step 3.00 mm', reference: 3, measured: null, tolerance: 0.1, unit: 'mm', mode: 'within' },
    { label: 'Step 10.00 mm', reference: 10, measured: null, tolerance: 0.1, unit: 'mm', mode: 'within' },
    { label: 'Step 20.00 mm', reference: 20, measured: null, tolerance: 0.1, unit: 'mm', mode: 'within' },
  ];
  if (c.includes('flaw')) return [
    { label: 'Range / linearity at 100 mm', reference: 100, measured: null, tolerance: 1, unit: 'mm', mode: 'within' },
    { label: 'Reference reflector amplitude', reference: 80, measured: null, tolerance: 5, unit: '% FSH', mode: 'within' },
  ];
  if (c.includes('yoke')) return [{ label: 'Lift test (AC)', reference: 4.5, measured: null, tolerance: null, unit: 'kg', mode: 'at_least' }];
  if (c.includes('light')) return [
    { label: 'White light at test surface', reference: 1000, measured: null, tolerance: null, unit: 'lx', mode: 'at_least' },
  ];
  if (c.includes('uv')) return [
    { label: 'UV-A irradiance at 380 mm', reference: 1000, measured: null, tolerance: null, unit: 'µW/cm²', mode: 'at_least' },
    { label: 'Ambient visible light', reference: 20, measured: null, tolerance: null, unit: 'lx', mode: 'at_most' },
  ];
  return [{ label: '', reference: null, measured: null, tolerance: null, unit: '', mode: 'within' }];
}

/** A typical UT thickness budget to start from (company replaces values with its own). */
export const SAMPLE_UT_THICKNESS: Component[] = [
  { source: 'Gauge resolution (0.01 mm)', value: 0.005, distribution: 'rectangular', note: 'Half the last digit' },
  { source: 'Reference block calibration (certificate)', value: 0.01, distribution: 'normal', k: 2 },
  { source: 'Repeatability (10 repeat readings, std dev)', value: 0.02, distribution: 'standard' },
  { source: 'Velocity: block vs component material', value: 0.03, distribution: 'rectangular' },
  { source: 'Temperature difference from calibration', value: 0.01, distribution: 'rectangular' },
  { source: 'Surface condition / couplant layer', value: 0.02, distribution: 'rectangular' },
];
