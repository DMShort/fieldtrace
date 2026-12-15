import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError } from '../lib/data';
import { fmtDate, fmtDateTime, today } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader } from '../components/ui';
import Lines, { type EditLine } from './Lines';
import { INVOICE_BADGE } from './Commercial';
import { Ask } from './QuotePage';
import { money } from './common';

interface Invoice {
  id: string; company_id: string; kind: 'invoice' | 'credit'; invoice_number: string | null; title: string; notes: string | null; client_po: string | null;
  status: string; issue_date: string | null; due_date: string | null; issued_at: string | null; issued_to: string | null; paid_on: string | null; payment_ref: string | null;
  credit_for: string | null; credit_reason: string | null; job_id: string | null; quote_id: string | null; locked_at: string | null; content_hash: string | null; updated_at: string;
  client: { name: string } | null; job: { job_number: string; title: string } | null;
}

export default function InvoicePage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { current } = useSession();
  const inv = useLoad(() => supabase.from('invoices').select('*, client:clients(name), job:jobs(job_number, title)').eq('id', id!).maybeSingle(), [id]);
  const lines = useLoad(() => supabase.from('invoice_lines').select('*').eq('invoice_id', id!).is('voided_at', null).order('seq'), [id]);
  const credit = useLoad(() => supabase.from('invoices').select('id, invoice_number, status').eq('credit_for', id!).is('voided_at', null).maybeSingle(), [id, inv.data]);
  const card = useLoad(() => supabase.from('rate_cards').select('id, client_id').eq('company_id', current!.company_id).is('voided_at', null), [current!.company_id]);
  const [modal, setModal] = useState<null | 'issue' | 'paid' | 'credit'>(null);
  const [err, setErr] = useState<string | null>(null);
  const i = inv.data as unknown as Invoice | null;
  if (inv.loading && !i) return <p className="muted">Loading…</p>;
  if (!i) return <Empty>Invoice not found. <Link to="/commercial">Back</Link></Empty>;
  const locked = !!i.locked_at;
  const reload = () => { inv.reload(); lines.reload(); };
  const cards = (card.data ?? []) as { id: string; client_id: string | null }[];
  const cardId = cards.find((c) => c.client_id === (i as unknown as { client_id: string }).client_id)?.id ?? cards.find((c) => !c.client_id)?.id;
  const ls = (lines.data ?? []) as EditLine[];
  const cn = credit.data as { id: string; invoice_number: string | null; status: string } | null;
  const isCredit = i.kind === 'credit';

  async function call(fn: string, args: Record<string, unknown>) {
    setErr(null);
    const { data, error } = await supabase.rpc(fn, args);
    if (error) { setErr(friendlyError(error.message)); return; }
    setModal(null);
    if (fn === 'credit_invoice' && data) nav(`/invoices/${data}`); else reload();
  }
  async function save(v: Partial<Invoice>) {
    const { error } = await supabase.from('invoices').update(v).eq('id', i!.id);
    if (error) setErr(friendlyError(error.message)); else inv.reload();
  }
  const hasTime = ls.some((l) => l.source === 'time');

  return (
    <section className="commercial-page">
      <p className="crumbs"><Link to="/commercial">Quotes & invoices</Link> ›{i.job_id && <> <Link to={`/jobs/${i.job_id}`}>{i.job?.job_number}</Link> ›</>}</p>
      <PageHeader title={`${i.invoice_number ?? (isCredit ? 'Draft credit note' : 'Draft invoice')} — ${i.title}`}
        sub={<>{i.client?.name} <Badge tone={INVOICE_BADGE[i.status].tone}>{INVOICE_BADGE[i.status].label}</Badge>{isCredit && <Badge tone="bad">credit note</Badge>}
          {i.status === 'issued' && i.due_date && i.due_date < today() && !isCredit && <Badge tone="bad">overdue</Badge>}</>} />

      <div className="card workflow">
        {isCredit && i.credit_reason && <p className="rev-note">Credit for the original invoice. Reason: <strong>{i.credit_reason}</strong></p>}
        {i.status === 'draft' && <><p>Draft — no number yet. {isCredit ? 'Issuing gives it the next credit note number and reverses the original.' : 'Issuing gives it the next tax invoice number and locks it.'}</p>
          <div className="actions"><button onClick={() => setModal('issue')}>Issue…</button>
            {hasTime && <button className="ghost" onClick={() => call('release_invoice_time', { p_invoice: i.id, p_reason: 'Time left for a later invoice' })}>Take timesheet hours off this invoice</button>}</div></>}
        {i.status !== 'draft' && <>
          <p>Issued {fmtDateTime(i.issued_at)}{i.issued_to && ` to ${i.issued_to}`}{!isCredit && i.due_date && ` · due ${fmtDate(i.due_date)}`}.{i.status === 'paid' && <> Paid {fmtDate(i.paid_on)}{i.payment_ref && ` (${i.payment_ref})`}.</>}</p>
          <div className="actions">
            <Link className="btn" to={`/invoices/${i.id}/print`}>Open {isCredit ? 'credit note' : 'tax invoice'} (PDF)</Link>
            {!isCredit && i.status === 'issued' && <button className="ghost" onClick={() => setModal('paid')}>Record payment…</button>}
            {!isCredit && (i.status === 'issued' || i.status === 'paid') && !cn && <button className="ghost" onClick={() => setModal('credit')}>Credit note…</button>}
          </div>
          {cn && <p className="small">Credited by <Link to={`/invoices/${cn.id}`}>{cn.invoice_number ?? 'draft credit note'}</Link>{!cn.invoice_number && ' (not issued yet)'}.</p>}
          {i.content_hash && <p className="muted small">Fingerprint (SHA-256): <code>{i.content_hash.slice(0, 16)}…</code></p>}
        </>}
        <ErrorNote msg={err} />
      </div>

      <div className="card grid2">
        <Field label="Title"><input disabled={locked} defaultValue={i.title} key={`t${i.updated_at}`} onBlur={(e) => e.target.value.trim() && e.target.value !== i.title && save({ title: e.target.value.trim() })} /></Field>
        <Field label="Client PO / reference"><input disabled={locked} defaultValue={i.client_po ?? ''} key={`p${i.updated_at}`} onBlur={(e) => e.target.value !== (i.client_po ?? '') && save({ client_po: e.target.value.trim() || null })} /></Field>
        <Field label="Notes (printed)"><input disabled={locked} defaultValue={i.notes ?? ''} key={`n${i.updated_at}`} onBlur={(e) => e.target.value !== (i.notes ?? '') && save({ notes: e.target.value.trim() || null })} /></Field>
      </div>

      <Lines table="invoice_lines" parent={{ key: 'invoice_id', id: i.id }} companyId={i.company_id} rateCardId={isCredit ? null : cardId} lines={ls} locked={locked} onChange={lines.reload} />

      {modal === 'issue' && <Ask title={isCredit ? 'Issue credit note' : 'Issue tax invoice'} label="Sent to" placeholder="Accounts email / name" optional cta="Issue"
        note="Gives it the next number, locks it and keeps an exact copy. Corrections after this are made with a credit note." onClose={() => setModal(null)} onOk={(t) => call('issue_invoice', { p_invoice: i.id, p_issued_to: t })} />}
      {modal === 'credit' && <Ask title="Credit note" label="Reason (printed on the credit note)" cta="Draft credit note" note={`Drafts a credit note reversing ${i.invoice_number} in full. Its timesheet hours can be invoiced again once the credit is issued.`}
        onClose={() => setModal(null)} onOk={(t) => call('credit_invoice', { p_invoice: i.id, p_reason: t })} />}
      {modal === 'paid' && <Paid total={ls} onClose={() => setModal(null)} onOk={(d, r) => call('record_payment', { p_invoice: i.id, p_paid_on: d, p_ref: r })} />}
    </section>
  );
}

function Paid({ onClose, onOk }: { total: EditLine[]; onClose: () => void; onOk: (d: string, ref: string) => void }) {
  const [d, setD] = useState(today()); const [ref, setRef] = useState('');
  return (
    <Modal title="Record payment" onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button onClick={() => onOk(d, ref.trim())}>Mark paid</button></>}>
      <Field label="Paid on"><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></Field>
      <Field label="Payment reference"><input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. EFT 88213" /></Field>
    </Modal>
  );
}

/** On the job page: quote, invoices and "Create invoice". Managers / office with the module. */
export function JobCommercial({ jobId }: { jobId: string }) {
  const { hasModule, hasRole } = useSession();
  const nav = useNavigate();
  const show = hasModule('commercial') && hasRole('admin', 'manager', 'office');
  const quotes = useLoad(() => show ? supabase.from('quotes').select('id, quote_number, revision, status').eq('job_id', jobId) : Promise.resolve({ data: [], error: null }), [jobId, show]);
  const invs = useLoad(() => show ? supabase.from('invoices').select('id, kind, invoice_number, status, title').eq('job_id', jobId).is('voided_at', null).order('created_at') : Promise.resolve({ data: [], error: null }), [jobId, show]);
  const tot = useLoad(() => show ? supabase.from('invoice_totals').select('invoice_id, total') : Promise.resolve({ data: [], error: null }), [jobId, show]);
  const bt = useLoad(() => show ? supabase.rpc('billable_time', { p_job: jobId }) : Promise.resolve({ data: [], error: null }), [jobId, show]);
  const [err, setErr] = useState<string | null>(null);
  if (!show) return null;
  const totals = new Map(((tot.data ?? []) as { invoice_id: string; total: number }[]).map((t) => [t.invoice_id, t.total]));
  const hours = ((bt.data ?? []) as { hours: number }[]).reduce((s, r) => s + Number(r.hours), 0);
  async function create() {
    const { data, error } = await supabase.rpc('create_invoice', { p_job: jobId });
    if (error) setErr(friendlyError(error.message)); else nav(`/invoices/${data}`);
  }
  return (
    <div className="card job-commercial">
      <div className="pagehead"><h3>Quote & invoices</h3><button className="small" onClick={create}>Create invoice</button></div>
      {((quotes.data ?? []) as { id: string; quote_number: string; revision: number }[]).map((q) => <p key={q.id} className="small">Quote <Link to={`/quotes/${q.id}`}>{q.quote_number}{q.revision ? ` Rev ${q.revision}` : ''}</Link></p>)}
      <p className="muted small">{hours > 0 ? `${hours.toFixed(2)} h of approved time not invoiced yet.` : 'No approved time waiting to be invoiced.'}</p>
      <ul className="plain">{((invs.data ?? []) as { id: string; kind: string; invoice_number: string | null; status: string }[]).map((x) => (
        <li key={x.id} className="line small"><span><Link to={`/invoices/${x.id}`}>{x.invoice_number ?? 'Draft'}</Link>{x.kind === 'credit' && ' (credit)'} <Badge tone={INVOICE_BADGE[x.status].tone}>{INVOICE_BADGE[x.status].label}</Badge></span><span>{money(totals.get(x.id))}</span></li>))}</ul>
      <ErrorNote msg={err} />
    </div>
  );
}
