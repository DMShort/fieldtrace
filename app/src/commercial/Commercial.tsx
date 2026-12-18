import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord, type Client, type Site } from '../lib/data';
import { fmtDate, today } from '../lib/format';
import AccountingExport from './AccountingExport';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader, Tabs, VoidButton } from '../components/ui';
import { BANDS, KINDS, KIND_LABEL, UNITS, money } from './common';

export const QUOTE_BADGE: Record<string, { tone: 'ok' | 'amber' | 'bad' | 'neutral' | 'accent'; label: string }> = {
  draft: { tone: 'neutral', label: 'Draft' }, sent: { tone: 'accent', label: 'Sent' }, accepted: { tone: 'ok', label: 'Accepted' }, declined: { tone: 'bad', label: 'Declined' },
};
export const INVOICE_BADGE: Record<string, { tone: 'ok' | 'amber' | 'bad' | 'neutral' | 'accent'; label: string }> = {
  draft: { tone: 'neutral', label: 'Draft' }, issued: { tone: 'accent', label: 'Issued' }, paid: { tone: 'ok', label: 'Paid' }, credited: { tone: 'bad', label: 'Credited' },
};

interface QuoteRow { id: string; quote_number: string; revision: number; title: string; status: string; valid_until: string | null; client: { name: string } | null; job_id: string | null; created_at: string }
interface InvoiceRow { id: string; kind: string; invoice_number: string | null; title: string; status: string; due_date: string | null; issue_date: string | null; client: { name: string } | null; job: { job_number: string } | null; created_at: string }

export default function Commercial() {
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const [tab, setTab] = useState<'quotes' | 'invoices' | 'rates' | 'export'>('quotes');
  if (!hasRole('admin', 'manager', 'office')) return <section><PageHeader title="Quotes & invoices" /><Empty>Prices are visible to managers and office staff only.</Empty></section>;
  return (
    <section>
      <PageHeader title="Quotes & invoices" sub="Quote from your rate cards; accepted quotes become jobs. Invoice from the job — quoted items, approved timesheets and site changes." />
      <div className="tabbar"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'quotes', label: 'Quotes' }, { key: 'invoices', label: 'Invoices' }, { key: 'rates', label: 'Rate cards' }, { key: 'export', label: 'Export to accounts' }]} /></div>
      {tab === 'quotes' && <Quotes cid={cid} />}
      {tab === 'invoices' && <Invoices cid={cid} />}
      {tab === 'rates' && <RateCards cid={cid} />}
      {tab === 'export' && <AccountingExport cid={cid} />}
    </section>
  );
}

function Quotes({ cid }: { cid: string }) {
  const list = useLoad(() => supabase.from('quotes').select('id, quote_number, revision, title, status, valid_until, job_id, created_at, client:clients(name)').eq('company_id', cid).is('voided_at', null).order('created_at', { ascending: false }), [cid]);
  const tot = useLoad(() => supabase.from('quote_totals').select('quote_id, total').eq('company_id', cid), [cid]);
  const totals = new Map(((tot.data ?? []) as { quote_id: string; total: number }[]).map((t) => [t.quote_id, t.total]));
  const [adding, setAdding] = useState(false);
  const rows = (list.data ?? []) as unknown as QuoteRow[];
  return (<>
    <div className="toolbar"><button onClick={() => setAdding(true)}>New quote</button></div>
    {!list.loading && rows.length === 0 && <Empty>No quotes yet.</Empty>}
    <table className="tbl"><thead><tr><th>Quote</th><th>Client</th><th>Title</th><th>Status</th><th className="num">Total</th><th>Valid until</th></tr></thead>
      <tbody>{rows.map((q) => (
        <tr key={q.id}><td><Link to={`/quotes/${q.id}`}><strong>{q.quote_number}</strong>{q.revision > 0 && ` Rev ${q.revision}`}</Link></td><td>{q.client?.name}</td><td>{q.title}</td>
          <td><Badge tone={QUOTE_BADGE[q.status].tone}>{QUOTE_BADGE[q.status].label}</Badge></td><td className="num">{money(totals.get(q.id))}</td>
          <td>{q.valid_until ? fmtDate(q.valid_until) : '—'}{q.status === 'sent' && q.valid_until && q.valid_until < today() && <Badge tone="amber">expired</Badge>}</td></tr>))}</tbody></table>
    {adding && <NewQuote cid={cid} onClose={() => setAdding(false)} />}
  </>);
}

function NewQuote({ cid, onClose }: { cid: string; onClose: () => void }) {
  const nav = useNavigate();
  const clients = useLoad(() => supabase.from('clients').select('*').eq('company_id', cid).is('voided_at', null).order('name'), [cid]);
  const sites = useLoad(() => supabase.from('sites').select('*').eq('company_id', cid).is('voided_at', null).order('name'), [cid]);
  const cards = useLoad(() => supabase.from('rate_cards').select('id, name, client_id').eq('company_id', cid).is('voided_at', null), [cid]);
  const [f, setF] = useState({ client_id: '', site_id: '', title: '', contact: '' });
  const [err, setErr] = useState<string | null>(null);
  const cardList = (cards.data ?? []) as { id: string; name: string; client_id: string | null }[];
  async function save() {
    const card = cardList.find((c) => c.client_id === f.client_id) ?? cardList.find((c) => !c.client_id);
    const { data, error } = await supabase.from('quotes').insert({ company_id: cid, client_id: f.client_id, site_id: f.site_id || null, title: f.title.trim(),
      contact: f.contact.trim() || null, rate_card_id: card?.id ?? null, valid_until: new Date(Date.now() + 30 * 86_400_000).toLocaleDateString('en-CA') }).select('id').single();
    if (error) setErr(friendlyError(error.message)); else nav(`/quotes/${(data as { id: string }).id}`);
  }
  return (
    <Modal title="New quote" onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!f.client_id || !f.title.trim()} onClick={save}>Create</button></>}>
      <Field label="Client"><select value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value, site_id: '' })}>
        <option value="">Choose…</option>{((clients.data ?? []) as Client[]).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Site (optional)"><select value={f.site_id} onChange={(e) => setF({ ...f, site_id: e.target.value })}>
        <option value="">—</option>{((sites.data ?? []) as Site[]).filter((s) => s.client_id === f.client_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      <Field label="Title"><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Spool S-200 weld NDT" /></Field>
      <Field label="Attention (optional)"><input value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} placeholder="Client contact" /></Field>
      <p className="muted small">Uses the client's rate card if it has one, otherwise your standard rates.</p>
      <ErrorNote msg={err} />
    </Modal>
  );
}

function Invoices({ cid }: { cid: string }) {
  const list = useLoad(() => supabase.from('invoices').select('id, kind, invoice_number, title, status, due_date, issue_date, created_at, client:clients(name), job:jobs(job_number)').eq('company_id', cid).is('voided_at', null).order('created_at', { ascending: false }), [cid]);
  const tot = useLoad(() => supabase.from('invoice_totals').select('invoice_id, total').eq('company_id', cid), [cid]);
  const totals = new Map(((tot.data ?? []) as { invoice_id: string; total: number }[]).map((t) => [t.invoice_id, t.total]));
  const rows = (list.data ?? []) as unknown as InvoiceRow[];
  const owing = rows.filter((r) => r.status === 'issued' && r.kind === 'invoice');
  const overdue = owing.filter((r) => r.due_date && r.due_date < today());
  return (<>
    <p className="muted">Start an invoice from the job (Jobs → the job → Create invoice). {owing.length > 0 && <>Owing: <strong>{money(owing.reduce((s, r) => s + Number(totals.get(r.id) ?? 0), 0))}</strong>{overdue.length > 0 && <> · <span className="bad">{overdue.length} overdue</span></>}</>}</p>
    {!list.loading && rows.length === 0 && <Empty>No invoices yet.</Empty>}
    <table className="tbl"><thead><tr><th>Number</th><th>Client</th><th>Job</th><th>Title</th><th>Status</th><th className="num">Total</th><th>Due</th></tr></thead>
      <tbody>{rows.map((i) => (
        <tr key={i.id}><td><Link to={`/invoices/${i.id}`}><strong>{i.invoice_number ?? 'Draft'}</strong></Link>{i.kind === 'credit' && <Badge tone="bad">credit</Badge>}</td>
          <td>{i.client?.name}</td><td>{i.job?.job_number}</td><td>{i.title}</td>
          <td><Badge tone={INVOICE_BADGE[i.status].tone}>{INVOICE_BADGE[i.status].label}</Badge>{i.status === 'issued' && i.due_date && i.due_date < today() && <Badge tone="bad">overdue</Badge>}</td>
          <td className="num">{money(totals.get(i.id))}</td><td>{i.due_date ? fmtDate(i.due_date) : '—'}</td></tr>))}</tbody></table>
  </>);
}

interface Card { id: string; name: string; client_id: string | null; notes: string | null; client?: { name: string } | null }
interface Item { id: string; kind: string; band: string | null; description: string; unit: string; rate: number; gst: boolean }

function RateCards({ cid }: { cid: string }) {
  const cards = useLoad(() => supabase.from('rate_cards').select('id, name, client_id, notes, client:clients(name)').eq('company_id', cid).is('voided_at', null).order('created_at'), [cid]);
  const clients = useLoad(() => supabase.from('clients').select('id, name').eq('company_id', cid).is('voided_at', null).order('name'), [cid]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const list = (cards.data ?? []) as unknown as Card[];
  const sel = list.find((c) => c.id === open) ?? list[0];
  return (
    <div className="grid-side">
      <div className="card">
        <ul className="plain">{list.map((c) => (
          <li key={c.id} className={`line clickable${sel?.id === c.id ? ' on' : ''}`} onClick={() => setOpen(c.id)}><span><strong>{c.name}</strong><div className="muted small">{c.client?.name ?? 'Standard (all clients)'}</div></span></li>))}</ul>
        <button className="ghost small" onClick={() => setAdding(true)}>+ Rate card</button>
      </div>
      {sel ? <CardItems card={sel} /> : <Empty>No rate cards yet.</Empty>}
      {adding && <NewCard cid={cid} clients={(clients.data ?? []) as { id: string; name: string }[]} hasDefault={list.some((c) => !c.client_id)} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); cards.reload(); setOpen(id); }} />}
    </div>
  );
}

function NewCard({ cid, clients, hasDefault, onClose, onSaved }: { cid: string; clients: { id: string; name: string }[]; hasDefault: boolean; onClose: () => void; onSaved: (id: string) => void }) {
  const [name, setName] = useState(''); const [client, setClient] = useState('');
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    const { data, error } = await supabase.from('rate_cards').insert({ company_id: cid, name: name.trim(), client_id: client || null }).select('id').single();
    if (error) setErr(friendlyError(error.message)); else onSaved((data as { id: string }).id);
  }
  return (
    <Modal title="New rate card" onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!name.trim() || (!client && hasDefault)} onClick={save}>Create</button></>}>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Westbay contract rates 2027" /></Field>
      <Field label="For" hint={hasDefault ? 'You already have standard rates — pick the client these are for.' : undefined}><select value={client} onChange={(e) => setClient(e.target.value)}>
        <option value="">Standard (all clients)</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <ErrorNote msg={err} />
    </Modal>
  );
}

function CardItems({ card }: { card: Card }) {
  const { current } = useSession();
  const items = useLoad(() => supabase.from('rate_items').select('*').eq('rate_card_id', card.id).is('voided_at', null).order('kind').order('band'), [card.id]);
  const [f, setF] = useState({ kind: 'labour', band: 'ordinary', description: '', unit: 'hour', rate: '' });
  const [err, setErr] = useState<string | null>(null);
  async function add() {
    const { error } = await supabase.from('rate_items').insert({ company_id: current!.company_id,
      rate_card_id: card.id, kind: f.kind, band: f.kind === 'labour' ? f.band : null, description: f.description.trim(), unit: f.unit, rate: Number(f.rate) || 0 });
    if (error) setErr(friendlyError(error.message)); else { setErr(null); setF({ ...f, description: '', rate: '' }); items.reload(); }
  }
  return (
    <div className="card">
      <h3>{card.name}</h3>
      <p className="muted small">{card.client?.name ? `Used for ${card.client.name}.` : 'Used for any client without its own card.'} Labour bands are matched to timesheet hours when invoicing: ordinary, overtime (after the company's ordinary charge hours per day), weekend and public holiday. Travel uses the travel rate if there is one.</p>
      <table className="tbl"><thead><tr><th>Type</th><th>Description</th><th>Unit</th><th className="num">Rate (ex GST)</th><th /></tr></thead>
        <tbody>{((items.data ?? []) as Item[]).map((i) => (
          <tr key={i.id}><td>{KIND_LABEL[i.kind]}{i.band && <div className="muted small">{i.band}</div>}</td><td>{i.description}</td><td>{i.unit}</td><td className="num">{money(i.rate)}</td>
            <td><VoidButton what={i.description} label="Remove" onVoid={async (r) => { const { error } = await voidRecord('rate_items', i.id, r); items.reload(); return friendlyError(error?.message); }} /></td></tr>))}</tbody></table>
      <div className="inline-add rate-add">
        <select aria-label="Type" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>
        {f.kind === 'labour' && <select aria-label="Band" value={f.band} onChange={(e) => setF({ ...f, band: e.target.value })}>{BANDS.map((b) => <option key={b}>{b}</option>)}</select>}
        <input aria-label="Description" placeholder="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <select aria-label="Unit" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select>
        <input aria-label="Rate" placeholder="Rate" inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />
        <button onClick={add} disabled={!f.description.trim() || f.rate === ''}>Add</button>
      </div>
      <ErrorNote msg={err} />
    </div>
  );
}

