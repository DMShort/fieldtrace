// Quotes & invoices: shared types and money helpers (pure).

export const UNITS = ['hour', 'day', 'shift', 'each', 'km', 'lot', 'week'] as const;
export const KINDS = ['labour', 'travel', 'equipment', 'consumable', 'mobilisation', 'report', 'other'] as const;
export const BANDS = ['ordinary', 'overtime', 'weekend', 'holiday'] as const;
export const KIND_LABEL: Record<string, string> = { labour: 'Labour', travel: 'Travel', equipment: 'Equipment', consumable: 'Consumables', mobilisation: 'Mobilisation', report: 'Reporting', other: 'Other' };

export interface Line { id?: string; seq: number; description: string; quantity: number; unit: string; rate: number; gst: boolean }

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const lineAmount = (l: Pick<Line, 'quantity' | 'rate'>) => r2(Number(l.quantity) * Number(l.rate));

/** Same rounding as the database: each line to the cent, GST 10% on taxable lines rounded once. */
export function totals(lines: Pick<Line, 'quantity' | 'rate' | 'gst'>[]) {
  const subtotal = r2(lines.reduce((s, l) => s + lineAmount(l), 0));
  const gst = r2(lines.filter((l) => l.gst).reduce((s, l) => s + lineAmount(l), 0) * 0.1);
  return { subtotal, gst, total: r2(subtotal + gst) };
}

export const money = (n: number | string | null | undefined) =>
  n === null || n === undefined || n === '' ? '—' : Number(n).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });

export const qty = (n: number | string) => { const v = Number(n); return Number.isInteger(v) ? String(v) : v.toFixed(2); };

export interface DocSnapshot {
  kind?: 'invoice' | 'credit';
  quote_number?: string; invoice_number?: string; revision?: number; revision_reason?: string | null;
  title: string; scope?: string | null; contact?: string | null; notes?: string | null; terms?: string | null; client_po?: string | null;
  valid_until?: string | null; issue_date?: string | null; due_date?: string | null; payment_details?: string | null;
  sent_at?: string; issued_at?: string;
  credit_for?: { invoice_number: string; issue_date: string } | null; credit_reason?: string | null;
  job?: { job_number: string; title: string } | null; quote?: { quote_number: string; revision: number } | null;
  company: { name: string; abn: string | null; address: string | null; phone: string | null; email: string | null; logo_path?: string; brand_colour?: string; footer?: string; accreditation?: { text: string; logo_path?: string } };
  client: { name: string; address: string | null; abn: string | null; billing_email?: string | null };
  site?: { name: string; address: string | null } | null;
  lines: (Line & { amount: number })[];
  totals: { subtotal: number; gst: number; total: number };
}
