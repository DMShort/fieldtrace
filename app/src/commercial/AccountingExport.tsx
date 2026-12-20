// Export issued invoices and credit notes to Xero or MYOB AccountRight. The company downloads the file and imports
// it into its own accounts; Fieldtrace never connects to them.
import { useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError } from '../lib/data';
import { fmtDate, fmtDateTime, today } from '../lib/format';
import { Badge, Empty, ErrorNote, Field } from '../components/ui';
import { money } from './common';
import { ACCT_DEFAULTS, exportTotal, myobCsv, roundingDifferences, xeroCsv, type AcctFormat, type AcctSettings, type IssuedInvoice } from './accounting';

interface Co { acct_format: AcctFormat; acct_sales_account: string | null; acct_tax_gst: string | null; acct_tax_free: string | null }
const monthStart = () => `${today().slice(0, 7)}-01`;

export default function AccountingExport({ cid }: { cid: string }) {
  const [n, setN] = useState(0);
  const co = useLoad(() => supabase.from('companies').select('acct_format, acct_sales_account, acct_tax_gst, acct_tax_free').eq('id', cid).single(), [cid, n]);
  // Keep showing the last settings while they reload after a save, so the form (and its "Saved") stays put.
  const last = useRef<Co | null>(null);
  if (co.data) last.current = co.data as Co;
  const c = last.current;
  const [range, setRange] = useState({ from: monthStart(), to: today(), newOnly: true });
  const list = useLoad(() => supabase.rpc('accounting_invoices', { p_company: cid, p_from: range.from, p_to: range.to, p_new_only: range.newOnly }), [cid, range.from, range.to, range.newOnly, n]);
  const past = useLoad(() => supabase.from('accounting_exports').select('id, format, from_date, to_date, invoices, total, created_at, by:company_members!exported_by(full_name)')
    .eq('company_id', cid).is('voided_at', null).order('created_at', { ascending: false }).limit(6), [cid, n]);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  if (!c) return null;
  const fmt = c.acct_format;
  const s: AcctSettings = { format: fmt, account: c.acct_sales_account || ACCT_DEFAULTS[fmt].account, taxGst: c.acct_tax_gst || ACCT_DEFAULTS[fmt].taxGst, taxFree: c.acct_tax_free || ACCT_DEFAULTS[fmt].taxFree };
  const inv = (list.data ?? []) as IssuedInvoice[];
  const diffs = roundingDifferences(inv);

  async function download() {
    setErr(null); setDone(null);
    const text = fmt === 'xero' ? xeroCsv(inv, s) : myobCsv(inv, s);
    const { error } = await supabase.rpc('record_accounting_export', { p_company: cid, p_format: fmt, p_from: range.from, p_to: range.to, p_ids: inv.map((i) => i.id), p_total: exportTotal(inv) });
    if (error) { setErr(friendlyError(error.message)); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.download = `${fmt === 'xero' ? 'Xero' : 'MYOB'} invoices ${range.from} to ${range.to}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    setDone(`Downloaded ${inv.length} document${inv.length === 1 ? '' : 's'}, ${money(exportTotal(inv))}. ${fmt === 'xero'
      ? 'In Xero: Sales → Invoices → Import, choose this file, and set “Amounts are” to Tax exclusive. They arrive as drafts to approve.'
      : 'In MYOB AccountRight: File → Import Data → Sales → Service Sales, comma-separated, first record is header, then Match All.'}`);
    setN(n + 1);
  }
  const hist = (past.data ?? []) as unknown as { id: string; format: AcctFormat; from_date: string; to_date: string; invoices: number; total: number; created_at: string; by: { full_name: string } | null }[];
  return (
    <div className="acct-export">
      <Settings cid={cid} c={c} s={s} onSaved={() => setN(n + 1)} />
      <div className="card">
        <h3>Export invoices</h3>
        <div className="grid3">
          <Field label="Issued from"><input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
          <Field label="To"><input type="date" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
          <label className="chk acct-new"><input type="checkbox" checked={range.newOnly} onChange={(e) => setRange({ ...range, newOnly: e.target.checked })} /> Only ones not exported before</label>
        </div>
        <ErrorNote msg={list.error} />
        {inv.length === 0 ? <Empty>{range.newOnly ? 'Nothing new to export in these dates.' : 'No issued invoices in these dates.'}</Empty> : <>
          <table className="tbl compact">
            <thead><tr><th>Number</th><th>Client</th><th>Issued</th><th className="num">Total</th><th /></tr></thead>
            <tbody>{inv.map((i) => (
              <tr key={i.id}><td><strong>{i.invoice_number}</strong>{i.kind === 'credit' && <> <Badge tone="neutral">credit note</Badge></>}</td>
                <td>{i.snapshot.client.name}</td><td>{fmtDate(i.issue_date)}</td><td className="num">{money(i.snapshot.totals.total)}</td>
                <td>{i.exported && <span className="muted small">exported {fmtDate(i.exported)}</span>}</td></tr>))}</tbody>
            <tfoot><tr><td colSpan={3}><b>{inv.length} document{inv.length === 1 ? '' : 's'}</b></td><td className="num"><b>{money(exportTotal(inv))}</b></td><td /></tr></tfoot>
          </table>
          {diffs.length > 0 && <p className="small amber-text">⚠ {fmt === 'xero' ? 'Xero' : 'MYOB'} works GST out line by line, so {diffs.map((d) => `${d.number} may show ${money(d.lineWay)} (issued ${money(d.issued)})`).join('; ')}. Adjust the GST on {diffs.length === 1 ? 'it' : 'them'} after importing so the totals match what the client was sent.</p>}
          <button onClick={download}>Download {fmt === 'xero' ? 'Xero' : 'MYOB'} file</button>
        </>}
        {done && <p className="ok-text small">✓ {done}</p>}
        <ErrorNote msg={err} />
        {hist.length > 0 && <><h4>Previous exports</h4><ul className="plain small">{hist.map((h) => (
          <li key={h.id}>{fmtDateTime(h.created_at)} · {h.by?.full_name ?? '—'} · {h.format === 'xero' ? 'Xero' : 'MYOB'} · {h.invoices} document{h.invoices === 1 ? '' : 's'}, {money(h.total)} ({fmtDate(h.from_date)} – {fmtDate(h.to_date)})</li>))}</ul></>}
      </div>
    </div>
  );
}

function Settings({ cid, c, s, onSaved }: { cid: string; c: Co; s: AcctSettings; onSaved: () => void }) {
  const { hasRole } = useSession();
  const admin = hasRole('admin');
  // Open at first only while nothing's set; after that it stays as the user leaves it (so "Saved" stays in view).
  const [open, setOpen] = useState(admin && !c.acct_sales_account);
  const [f, setF] = useState({ format: c.acct_format, account: c.acct_sales_account ?? '', gst: c.acct_tax_gst ?? '', free: c.acct_tax_free ?? '' });
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const d = ACCT_DEFAULTS[f.format];
  async function save() {
    setErr(null);
    const { error } = await supabase.from('companies').update({ acct_format: f.format, acct_sales_account: f.account.trim() || null, acct_tax_gst: f.gst.trim() || null, acct_tax_free: f.free.trim() || null }).eq('id', cid);
    if (error) setErr(friendlyError(error.message)); else { setOk(true); setTimeout(() => setOk(false), 2000); onSaved(); }
  }
  return (
    <details className="card acct-settings" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary><h3>Your accounts</h3> <span className="muted small">{s.format === 'xero' ? 'Xero' : 'MYOB AccountRight'} · sales account {s.account} · {s.taxGst} / {s.taxFree}</span></summary>
      <p className="muted small">{admin ? 'Match these to your accounting file, or the import will stop on the first line. Leave a box empty to use the usual default.'
        : 'An admin sets these to match your accounting file.'}</p>
      <fieldset disabled={!admin} className="plain-fieldset">
      <div className="grid2">
        <Field label="Accounting software"><select value={f.format} onChange={(e) => setF({ ...f, format: e.target.value as AcctFormat })}>
          <option value="xero">Xero</option><option value="myob">MYOB AccountRight</option></select></Field>
        <Field label="Sales (income) account code" hint={`Default ${d.account}`}><input value={f.account} placeholder={d.account} onChange={(e) => setF({ ...f, account: e.target.value })} /></Field>
        <Field label="Tax rate for GST lines" hint={f.format === 'xero' ? 'As named in Xero → Settings → Tax rates' : 'MYOB tax code'}><input value={f.gst} placeholder={d.taxGst} onChange={(e) => setF({ ...f, gst: e.target.value })} /></Field>
        <Field label="Tax rate for GST-free lines"><input value={f.free} placeholder={d.taxFree} onChange={(e) => setF({ ...f, free: e.target.value })} /></Field>
      </div>
      {f.format === 'myob' && <p className="muted small">MYOB Business (the online-only version) can’t import invoices; this file is for MYOB AccountRight.</p>}
      {admin && <><button className="ghost" onClick={save}>Save</button> {ok && <span className="ok-text small">✓ Saved</span>}</>}
      </fieldset>
      <ErrorNote msg={err} />
    </details>
  );
}
