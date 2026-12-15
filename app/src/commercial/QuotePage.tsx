import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useLoad, friendlyError } from '../lib/data';
import { fmtDate, fmtDateTime } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader } from '../components/ui';
import Lines, { type EditLine } from './Lines';
import { QUOTE_BADGE } from './Commercial';

interface Quote {
  id: string; company_id: string; quote_number: string; revision: number; title: string; scope: string | null; contact: string | null; terms: string | null;
  valid_until: string | null; status: string; sent_at: string | null; sent_to: string | null; decided_at: string | null; decision_note: string | null; client_po: string | null;
  job_id: string | null; rate_card_id: string | null; revision_reason: string | null; locked_at: string | null; updated_at: string;
  client: { name: string } | null; site: { name: string } | null; job: { job_number: string } | null;
}
interface Issue { id: string; revision: number; sent_at: string; sent_to: string | null }

export default function QuotePage() {
  const { id } = useParams();
  const nav = useNavigate();
  const quote = useLoad(() => supabase.from('quotes').select('*, client:clients(name), site:sites(name), job:jobs(job_number)').eq('id', id!).maybeSingle(), [id]);
  const lines = useLoad(() => supabase.from('quote_lines').select('*').eq('quote_id', id!).is('voided_at', null).order('seq'), [id]);
  const issues = useLoad(() => supabase.from('quote_issues').select('id, revision, sent_at, sent_to').eq('quote_id', id!).order('revision', { ascending: false }), [id, quote.data]);
  const [modal, setModal] = useState<null | 'send' | 'revise' | 'accept' | 'decline'>(null);
  const [err, setErr] = useState<string | null>(null);
  const q = quote.data as unknown as Quote | null;
  if (quote.loading && !q) return <p className="muted">Loading…</p>;
  if (!q) return <Empty>Quote not found. <Link to="/commercial">Back</Link></Empty>;
  const locked = !!q.locked_at;
  const reload = () => { quote.reload(); lines.reload(); issues.reload(); };

  async function call(fn: string, args: Record<string, unknown>) {
    setErr(null);
    const { data, error } = await supabase.rpc(fn, args);
    if (error) { setErr(friendlyError(error.message)); return; }
    setModal(null);
    if (fn === 'decide_quote' && data) nav(`/jobs/${data}`); else reload();
  }
  async function save(v: Partial<Quote>) {
    const { error } = await supabase.from('quotes').update(v).eq('id', q!.id);
    if (error) setErr(friendlyError(error.message)); else quote.reload();
  }
  const iss = (issues.data ?? []) as Issue[];

  return (
    <section className="commercial-page">
      <p className="crumbs"><Link to="/commercial">Quotes & invoices</Link> ›</p>
      <PageHeader title={`${q.quote_number}${q.revision ? ` Rev ${q.revision}` : ''} — ${q.title}`}
        sub={<>{q.client?.name}{q.site && ` · ${q.site.name}`} <Badge tone={QUOTE_BADGE[q.status].tone}>{QUOTE_BADGE[q.status].label}</Badge></>} />

      <div className="card workflow">
        {q.revision > 0 && q.status === 'draft' && <p className="rev-note">Revision {q.revision}: {q.revision_reason}</p>}
        {q.status === 'draft' && <><p>Draft — not sent. Sending locks it and keeps an exact copy.</p><button onClick={() => setModal('send')}>Send to client…</button></>}
        {q.status === 'sent' && <><p>Sent {fmtDateTime(q.sent_at)}{q.sent_to && ` to ${q.sent_to}`}.</p>
          <div className="actions"><button onClick={() => setModal('accept')}>Client accepted…</button><button className="ghost" onClick={() => setModal('decline')}>Declined…</button><button className="ghost" onClick={() => setModal('revise')}>Revise…</button></div></>}
        {q.status === 'accepted' && <p>Accepted {fmtDate(q.decided_at)}{q.client_po && ` — PO ${q.client_po}`}{q.decision_note && ` · ${q.decision_note}`}. {q.job_id && <Link to={`/jobs/${q.job_id}`}>Job {q.job?.job_number} →</Link>}</p>}
        {q.status === 'declined' && <p>Declined {fmtDate(q.decided_at)}{q.decision_note && `: ${q.decision_note}`}</p>}
        {iss.length > 0 && <p className="small">Sent copies: {iss.map((i, n) => <span key={i.id}>{n > 0 && ' · '}<Link to={`/quotes/${q.id}/sent/${i.id}`}>Rev {i.revision} ({fmtDate(i.sent_at)})</Link></span>)}</p>}
        <ErrorNote msg={err} />
      </div>

      <div className="card">
        <div className="grid2">
          <Field label="Title"><input disabled={locked} defaultValue={q.title} key={`t${q.updated_at}`} onBlur={(e) => e.target.value.trim() && e.target.value !== q.title && save({ title: e.target.value.trim() })} /></Field>
          <Field label="Attention"><input disabled={locked} defaultValue={q.contact ?? ''} key={`c${q.updated_at}`} onBlur={(e) => e.target.value !== (q.contact ?? '') && save({ contact: e.target.value.trim() || null })} /></Field>
          <Field label="Valid until"><input type="date" disabled={locked} defaultValue={q.valid_until ?? ''} key={`v${q.updated_at}`} onBlur={(e) => e.target.value !== (q.valid_until ?? '') && save({ valid_until: e.target.value || null })} /></Field>
        </div>
        <Field label="Scope"><textarea rows={3} disabled={locked} defaultValue={q.scope ?? ''} key={`s${q.updated_at}`} onBlur={(e) => e.target.value !== (q.scope ?? '') && save({ scope: e.target.value.trim() || null })} /></Field>
        <Field label="Terms" hint="Leave blank to use your company's standard quote terms."><textarea rows={2} disabled={locked} defaultValue={q.terms ?? ''} key={`x${q.updated_at}`} onBlur={(e) => e.target.value !== (q.terms ?? '') && save({ terms: e.target.value.trim() || null })} /></Field>
      </div>

      <Lines table="quote_lines" parent={{ key: 'quote_id', id: q.id }} companyId={q.company_id} rateCardId={q.rate_card_id}
        lines={(lines.data ?? []) as EditLine[]} locked={locked} quote onChange={lines.reload} />
      <p className="muted small">Lines set to “Adds to job pack” become job pack items when the client accepts. Hourly labour and travel are invoiced from approved timesheets; everything else is invoiced as quoted.</p>

      {modal === 'send' && <Ask title="Send quote" label="Sent to" placeholder="Name / email" cta="Send" note="Locks this revision and keeps an exact copy." onClose={() => setModal(null)} onOk={(t) => call('send_quote', { p_quote: q.id, p_sent_to: t })} optional />}
      {modal === 'revise' && <Ask title={`Revise — revision ${q.revision + 1}`} label="Reason (printed on the new revision)" cta="Open revision" note={`Rev ${q.revision} stays on file as sent.`} onClose={() => setModal(null)} onOk={(t) => call('revise_quote', { p_quote: q.id, p_reason: t })} />}
      {modal === 'decline' && <Ask title="Client declined" label="Note (optional)" cta="Mark declined" optional onClose={() => setModal(null)} onOk={(t) => call('decide_quote', { p_quote: q.id, p_accept: false, p_note: t })} />}
      {modal === 'accept' && <Accept onClose={() => setModal(null)} onOk={(po, note) => call('decide_quote', { p_quote: q.id, p_accept: true, p_note: note, p_client_po: po })} />}
    </section>
  );
}

export function Ask({ title, label, placeholder, note, optional, cta, onClose, onOk }: { title: string; label: string; placeholder?: string; note?: string; optional?: boolean; cta: string; onClose: () => void; onOk: (t: string) => void }) {
  const [t, setT] = useState('');
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!optional && !t.trim()} onClick={() => onOk(t.trim())}>{cta}</button></>}>
      {note && <p className="muted">{note}</p>}
      <Field label={label}><input autoFocus value={t} onChange={(e) => setT(e.target.value)} placeholder={placeholder} /></Field>
    </Modal>
  );
}

function Accept({ onClose, onOk }: { onClose: () => void; onOk: (po: string, note: string) => void }) {
  const [po, setPo] = useState(''); const [note, setNote] = useState('');
  return (
    <Modal title="Client accepted" onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button onClick={() => onOk(po.trim(), note.trim())}>Accept and create job</button></>}>
      <p className="muted">Creates the job with a job pack from the test lines. You can add the team and dates on the job.</p>
      <Field label="Client PO / reference"><input autoFocus value={po} onChange={(e) => setPo(e.target.value)} /></Field>
      <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Accepted by email from J. Smith" /></Field>
    </Modal>
  );
}
