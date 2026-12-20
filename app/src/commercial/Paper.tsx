import { BrandName, DocFooter, brandStyle } from '../components/Brand';
import { Link, useParams } from 'react-router-dom';
import { useState } from 'react';
import { useSession } from '../lib/session';
import { SendButton, SendHistory } from '../sharing/SendToClient';
import { PdfButton } from '../pdf/PdfButton';
import { supabase } from '../lib/supabase';
import { useLoad } from '../lib/data';
import { fmtDate } from '../lib/format';
import { money, qty, type DocSnapshot } from './common';
import '../reports/client-report.css';

/** A sent quote or issued invoice / credit note, exactly as frozen. */
export function CommercialPaper({ s, draft }: { s: DocSnapshot; draft?: boolean }) {
  const isQuote = !!s.quote_number;
  const credit = s.kind === 'credit';
  const kind = isQuote ? 'Quotation' : credit ? 'Adjustment note (credit)' : 'Tax invoice';
  const number = isQuote ? `${s.quote_number}${s.revision ? ` Rev ${s.revision}` : ''}` : s.invoice_number ?? 'DRAFT';
  return (
    <article className={`paper commercial${draft ? ' is-draft' : ''}`} style={brandStyle(s.company)}>
      {draft && <div className="p-watermark">DRAFT — not issued</div>}
      <header className="p-head">
        <div>
          <BrandName c={s.company} />
          <div className="p-small">{[s.company.address, s.company.phone, s.company.email].filter(Boolean).join(' · ')}</div>
          {s.company.abn && <div className="p-small"><b>ABN {s.company.abn}</b></div>}
        </div>
        <div className="p-id">
          <div className="p-kind">{kind}</div>
          <table className="p-kv"><tbody>
            <tr><th>{isQuote ? 'Quote no.' : credit ? 'Credit note no.' : 'Invoice no.'}</th><td>{number}</td></tr>
            {isQuote ? <>
              <tr><th>Date</th><td>{fmtDate(s.sent_at ?? new Date().toISOString())}</td></tr>
              {s.valid_until && <tr><th>Valid until</th><td>{fmtDate(s.valid_until)}</td></tr>}
            </> : <>
              <tr><th>Date</th><td>{fmtDate(s.issue_date ?? new Date().toISOString())}</td></tr>
              {s.due_date && <tr><th>Due</th><td>{fmtDate(s.due_date)}</td></tr>}
            </>}
          </tbody></table>
        </div>
      </header>

      <section className="p-grid">
        <table className="p-kv"><tbody>
          <tr><th>{isQuote ? 'For' : 'Bill to'}</th><td>{s.client.name}{s.client.address && <div className="p-small">{s.client.address}</div>}{s.client.abn && <div className="p-small">ABN {s.client.abn}</div>}</td></tr>
          {s.contact && <tr><th>Attention</th><td>{s.contact}</td></tr>}
          {s.site && <tr><th>Site</th><td>{s.site.name}</td></tr>}
        </tbody></table>
        <table className="p-kv"><tbody>
          {s.job && <tr><th>Job no.</th><td>{s.job.job_number}</td></tr>}
          {s.client_po && <tr><th>Your PO / ref.</th><td>{s.client_po}</td></tr>}
          {s.quote && <tr><th>Quote</th><td>{s.quote.quote_number}{s.quote.revision ? ` Rev ${s.quote.revision}` : ''}</td></tr>}
          {s.credit_for && <tr><th>Credits invoice</th><td>{s.credit_for.invoice_number} of {fmtDate(s.credit_for.issue_date)}</td></tr>}
        </tbody></table>
      </section>

      <h1 className="p-title">{s.title}</h1>
      {s.revision_reason && isQuote && <p className="p-supersedes">This revision ({s.revision}) replaces the earlier quote. {s.revision_reason}</p>}
      {s.credit_reason && <p className="p-supersedes"><b>Reason for credit:</b> {s.credit_reason}</p>}
      {s.scope && <p className="p-text">{s.scope}</p>}

      <table className="p-table money">
        <thead><tr><th>Description</th><th className="n">Qty</th><th>Unit</th><th className="n">Rate</th><th className="n">Amount</th></tr></thead>
        <tbody>{s.lines.map((l, k) => (
          <tr key={k}><td>{l.description}{!l.gst && <span className="p-small"> (GST-free)</span>}</td><td className="n">{qty(l.quantity)}</td><td>{l.unit}</td><td className="n">{money(l.rate)}</td><td className="n">{money(l.amount)}</td></tr>))}</tbody>
        <tfoot>
          <tr><td colSpan={4} className="n">Subtotal (excl. GST)</td><td className="n">{money(s.totals.subtotal)}</td></tr>
          <tr><td colSpan={4} className="n">GST</td><td className="n">{money(s.totals.gst)}</td></tr>
          <tr className="p-total"><td colSpan={4} className="n">{isQuote ? 'Total (incl. GST)' : credit ? 'Total credit (incl. GST)' : 'Total due (incl. GST)'}</td><td className="n">{money(s.totals.total)}</td></tr>
        </tfoot>
      </table>

      {s.notes && <p className="p-text">{s.notes}</p>}
      {isQuote && s.terms && <><h3>Terms</h3><p className="p-text p-small">{s.terms}</p></>}
      {!isQuote && !credit && s.payment_details && <><h3>How to pay</h3><p className="p-text">{s.payment_details}</p></>}
      <DocFooter c={s.company} />
      <footer className="p-foot">{s.company.name} · {number}</footer>
    </article>
  );
}

export default function CommercialPrint() {
  const { kind, id, issueId } = useParams();
  const isQuote = kind === 'quotes';
  const doc = useLoad(() => isQuote
    ? supabase.from('quote_issues').select('snapshot, quote_id').eq('id', issueId!).maybeSingle()
    : supabase.from('invoices').select('snapshot, invoice_number').eq('id', id!).maybeSingle(), [kind, id, issueId]);
  const d = doc.data as { snapshot: DocSnapshot | null } | null;
  const { current } = useSession();
  const [sent, setSent] = useState(0);
  const canSend = !!current?.roles.some((r) => ['admin', 'manager', 'office'].includes(r));
  if (doc.loading && !d) return <p className="muted center">Loading…</p>;
  if (!d?.snapshot) return <p className="center">Not found or not issued yet. <Link to={`/${kind}/${id}`}>Back</Link></p>;
  const s = d.snapshot;
  const name = `${s.quote_number ?? s.invoice_number} - ${s.title}`.replace(/[^\p{L}\p{N} ._-]/gu, '');
  return (
    <div className="paper-wrap">
      <div className="paper-tools no-print">
        <Link to={`/${kind}/${id}`}>← Back</Link>
        <span className="muted small">{isQuote ? 'Quote as sent' : 'As issued'}</span>
        <span className="tools-right">
          {canSend && <SendButton kind={isQuote ? 'quote' : 'invoice'} id={isQuote ? issueId! : id!} defaultTo={s.client?.billing_email ?? null} onDone={() => setSent(sent + 1)} />}
          <PdfButton doc={s} fileName={name} primary />
          <button className="ghost" onClick={() => { const t = document.title; document.title = name; window.print(); document.title = t; }}>Print</button></span>
      </div>
      {canSend && <SendHistory kind={isQuote ? 'quote' : 'invoice'} id={isQuote ? issueId! : id!} refresh={sent} />}
      <CommercialPaper s={s} />
    </div>
  );
}
