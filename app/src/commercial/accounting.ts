// Builds accounting import files from issued invoices and credit notes, exactly as issued.
// Xero: its sales invoice import template (one row per line, rows with the same InvoiceNumber make one invoice;
//   credit notes as positive quantity × negative price). Import with "Amounts are tax exclusive".
// MYOB AccountRight: Service Sales import (one row per line, a blank line between sales), matched in the Import
//   Assistant. MYOB Business (the online-only product) has no invoice import.

export type AcctFormat = 'xero' | 'myob';
export interface AcctSettings { format: AcctFormat; account: string; taxGst: string; taxFree: string }
export const ACCT_DEFAULTS: Record<AcctFormat, Omit<AcctSettings, 'format'>> = {
  xero: { account: '200', taxGst: 'GST on Income', taxFree: 'GST Free Income' },
  myob: { account: '4-1000', taxGst: 'GST', taxFree: 'FRE' },
};

interface Line { description: string; quantity: number; unit: string | null; rate: number; gst: boolean; amount: number }
export interface IssuedInvoice {
  id: string; kind: 'invoice' | 'credit'; invoice_number: string; issue_date: string; due_date: string | null; status: string; exported: string | null;
  snapshot: { client: { name: string; address: string | null; billing_email: string | null }; client_po: string | null; title: string;
    job: { job_number: string } | null; credit_for: { invoice_number: string } | null; lines: Line[]; totals: { subtotal: number; gst: number; total: number } };
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const one = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
function cell(v: string | number) {
  const s = String(v);
  if (/^[=+\-@]/.test(s) && typeof v === 'string' && !/^-?\d+(\.\d+)?$/.test(s)) return `"'${s.replace(/"/g, '""')}"`;   // never a spreadsheet formula
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const row = (cells: (string | number)[]) => cells.map(cell).join(',');
const lineText = (l: Line) => one(l.unit ? `${l.description} (${l.unit})` : l.description);
const reference = (i: IssuedInvoice) => one([i.snapshot.client_po && `PO ${i.snapshot.client_po}`, i.snapshot.job?.job_number,
  i.kind === 'credit' && i.snapshot.credit_for ? `Credit for ${i.snapshot.credit_for.invoice_number}` : null].filter(Boolean).join(' · '));

export const XERO_HEADER = ['*ContactName', 'EmailAddress', 'POAddressLine1', 'POAddressLine2', 'POAddressLine3', 'POAddressLine4', 'POCity', 'PORegion',
  'POPostalCode', 'POCountry', '*InvoiceNumber', 'Reference', '*InvoiceDate', '*DueDate', 'InventoryItemCode', '*Description', '*Quantity', '*UnitAmount',
  'Discount', '*AccountCode', '*TaxType', 'TrackingName1', 'TrackingOption1', 'TrackingName2', 'TrackingOption2', 'Currency', 'BrandingTheme'];

export function xeroCsv(list: IssuedInvoice[], s: AcctSettings) {
  const out = [row(XERO_HEADER)];
  for (const i of list) {
    const c = i.snapshot.client, credit = i.kind === 'credit';
    for (const l of i.snapshot.lines) {
      // Credit note lines are stored as negative quantities; Xero wants positive quantity and negative price.
      const qty = credit ? Math.abs(l.quantity) : l.quantity, unit = credit ? -Math.abs(l.rate) : l.rate;
      out.push(row([one(c.name), one(c.billing_email), one(c.address), '', '', '', '', '', '', '', i.invoice_number, reference(i),
        dmy(i.issue_date), dmy(i.due_date ?? i.issue_date), '', lineText(l), qty, unit, '', s.account, l.gst ? s.taxGst : s.taxFree, '', '', '', '', 'AUD', '']));
    }
  }
  return out.join('\r\n') + '\r\n';
}

export const MYOB_HEADER = ['Co./Last Name', 'Invoice #', 'Date', 'Customer PO', 'Inclusive', 'Description', 'Account #', 'Amount', 'Inc-Tax Amount',
  'Tax Code', 'GST Amount', 'Journal Memo', 'Sale Status'];

export function myobCsv(list: IssuedInvoice[], s: AcctSettings) {
  const out = [row(MYOB_HEADER)];
  list.forEach((i, n) => {
    if (n) out.push('');   // MYOB: a blank line between sales
    for (const l of i.snapshot.lines) {
      const amt = r2(l.quantity * l.rate), gst = l.gst ? r2(amt * 0.1) : 0;
      out.push(row([one(i.snapshot.client.name), i.invoice_number, dmy(i.issue_date), one(i.snapshot.client_po), '', lineText(l), s.account,
        amt.toFixed(2), r2(amt + gst).toFixed(2), l.gst ? s.taxGst : s.taxFree, gst.toFixed(2), one(i.snapshot.title), 'I']));
    }
  });
  return out.join('\r\n') + '\r\n';
}

/** Accounting packages work GST out line by line; Fieldtrace works it on the invoice total, as the ATO allows. The two
 *  can differ by a cent or two on long invoices. Returns the invoices where they do, so the office can check them. */
export function roundingDifferences(list: IssuedInvoice[]) {
  return list.map((i) => {
    const lineWay = r2(i.snapshot.lines.reduce((a, l) => { const amt = r2(l.quantity * l.rate); return a + amt + (l.gst ? r2(amt * 0.1) : 0); }, 0));
    return { number: i.invoice_number, issued: i.snapshot.totals.total, lineWay, diff: r2(lineWay - i.snapshot.totals.total) };
  }).filter((x) => x.diff !== 0);
}

export const exportTotal = (list: IssuedInvoice[]) => r2(list.reduce((a, i) => a + Number(i.snapshot.totals.total), 0));
