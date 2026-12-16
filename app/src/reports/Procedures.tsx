// Procedures register: controlled procedures with revisions, Level 3 approval, the controlled copy (PDF)
// and test limits that override the company's for that procedure.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord } from '../lib/data';
import { fmtDate, fmtDateTime } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader } from '../components/ui';
import { RecordFiles } from '../components/Attachments';
import { TECHNIQUES, templatesFor, techniqueShort, type TemplateRule } from './templates';

export interface Procedure {
  id: string; company_id: string; number: string; revision: string; title: string; method_code: string;
  client_id: string | null; site_id: string | null; standard: string | null; acceptance: string | null; scope: string | null; notes: string | null;
  effective_on: string | null; status: 'draft' | 'approved' | 'superseded' | 'withdrawn';
  approved_at: string | null; approved_external: string | null; supersedes: string | null; superseded_by: string | null; superseded_at: string | null;
  revision_reason: string | null; withdrawn_reason: string | null; withdrawn_at: string | null; updated_at: string; created_at: string;
  client?: { name: string } | null; site?: { name: string } | null; approver?: { full_name: string } | null;
}
interface Rule extends TemplateRule { id: string }

export const PROC_BADGE: Record<Procedure['status'], { tone: 'ok' | 'amber' | 'neutral' | 'bad'; label: string }> = {
  approved: { tone: 'ok', label: 'Current' }, draft: { tone: 'amber', label: 'Draft' },
  superseded: { tone: 'neutral', label: 'Superseded' }, withdrawn: { tone: 'bad', label: 'Withdrawn' },
};
export const procLabel = (p: { number: string; revision: string }) => `${p.number} Rev ${p.revision}`;
const SEL = '*, client:clients(name), site:sites(name), approver:company_members!approved_by(full_name)';

export default function Procedures() {
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const canEdit = hasRole('admin', 'manager', 'reviewer');
  const [method, setMethod] = useState('');
  const [showOld, setShowOld] = useState(false);
  const [adding, setAdding] = useState(false);
  const list = useLoad(() => supabase.from('procedures').select(SEL).eq('company_id', cid).is('voided_at', null).order('number').order('created_at', { ascending: false }), [cid]);
  const all = (list.data ?? []) as Procedure[];
  const shown = all.filter((p) => (!method || p.method_code === method) && (showOld || p.status === 'approved' || p.status === 'draft'));
  const nav = useNavigate();
  return (
    <section>
      <PageHeader title="Procedures" sub="Controlled procedures and their revisions. Approved revisions are locked; library entries and job packs use the current one."
        actions={canEdit && <button onClick={() => setAdding(true)}>New procedure</button>} />
      <div className="filters">
        <select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Method"><option value="">All methods</option>
          {TECHNIQUES.map((t) => <option key={t.code} value={t.code}>{t.code}</option>)}</select>
        <label className="chk"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Show superseded and withdrawn</label>
      </div>
      <ErrorNote msg={list.error} />
      {!list.loading && shown.length === 0 && <Empty>No procedures yet.{canEdit && ' Add your company procedures and any client procedures you work to.'}</Empty>}
      {shown.length > 0 && <div className="tbl-wrap"><table className="tbl">
        <thead><tr><th>Procedure</th><th>Title</th><th>Method</th><th>Applies to</th><th>Status</th></tr></thead>
        <tbody>{shown.map((p) => (
          <tr key={p.id} className="clickable" onClick={() => nav(`/procedures/${p.id}`)}>
            <td className="nowrap"><strong>{procLabel(p)}</strong></td><td>{p.title}</td>
            <td><Badge tone="accent">{techniqueShort(p.method_code)}</Badge></td>
            <td>{p.client?.name ? <>{p.client.name}{p.site && ` · ${p.site.name}`}</> : <span className="muted">All clients</span>}</td>
            <td><Badge tone={PROC_BADGE[p.status].tone}>{PROC_BADGE[p.status].label}</Badge>
              {p.status === 'approved' && p.effective_on && <span className="muted small"> since {fmtDate(p.effective_on)}</span>}</td>
          </tr>))}</tbody>
      </table></div>}
      {adding && <ProcedureForm cid={cid} onClose={() => setAdding(false)} onSaved={(id) => nav(`/procedures/${id}`)} />}
    </section>
  );
}

function ProcedureForm({ cid, item, onClose, onSaved }: { cid: string; item?: Procedure; onClose: () => void; onSaved: (id: string) => void }) {
  const clients = useLoad(() => supabase.from('clients').select('id, name').eq('company_id', cid).is('voided_at', null).order('name'), [cid]);
  const [f, setF] = useState({ number: item?.number ?? '', revision: item?.revision ?? '1', title: item?.title ?? '', method_code: item?.method_code ?? 'UT',
    client_id: item?.client_id ?? '', site_id: item?.site_id ?? '', standard: item?.standard ?? '', acceptance: item?.acceptance ?? '', scope: item?.scope ?? '',
    notes: item?.notes ?? '', effective_on: item?.effective_on ?? '' });
  const sites = useLoad(() => f.client_id ? supabase.from('sites').select('id, name').eq('client_id', f.client_id).is('voided_at', null).order('name') : Promise.resolve({ data: [], error: null }), [f.client_id]);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    const row = { ...f, number: f.number.trim().toUpperCase(), revision: f.revision.trim(), title: f.title.trim(), client_id: f.client_id || null, site_id: f.site_id || null,
      standard: f.standard || null, acceptance: f.acceptance || null, scope: f.scope || null, notes: f.notes || null, effective_on: f.effective_on || null };
    const res = item ? await supabase.from('procedures').update(row).eq('id', item.id).select('id').single()
      : await supabase.from('procedures').insert({ ...row, company_id: cid }).select('id').single();
    if (res.error) setErr(friendlyError(res.error.message.includes('procedures_rev_once') ? `${row.number} Rev ${row.revision} already exists.` : res.error.message));
    else onSaved((res.data as { id: string }).id);
  }
  return (
    <Modal title={item ? `Edit ${procLabel(item)}` : 'New procedure'} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!f.number.trim() || !f.revision.trim() || !f.title.trim()} onClick={save}>Save draft</button></>}>
      {!item && <p className="muted small">Starts as a draft. Attach the controlled copy and any test limits, then a Level 3 approves it.</p>}
      <div className="grid2">
        <Field label="Procedure number"><input autoFocus={!item} disabled={!!item} value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} placeholder="e.g. CN-UT-002 or the client's number" /></Field>
        <Field label="Revision"><input disabled={!!item} value={f.revision} onChange={(e) => setF({ ...f, revision: e.target.value })} /></Field>
      </div>
      <Field label="Title"><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <div className="grid2">
        <Field label="Method"><select disabled={!!item} value={f.method_code} onChange={(e) => setF({ ...f, method_code: e.target.value })}>
          {TECHNIQUES.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
        <Field label="Client" hint="Leave as All clients for your own company procedures."><select value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value, site_id: '' })}>
          <option value="">All clients</option>{((clients.data ?? []) as { id: string; name: string }[]).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        {f.client_id && <Field label="Site (optional)"><select value={f.site_id} onChange={(e) => setF({ ...f, site_id: e.target.value })}>
          <option value="">All of this client's sites</option>{((sites.data ?? []) as { id: string; name: string }[]).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
        <Field label="Standard"><input value={f.standard} onChange={(e) => setF({ ...f, standard: e.target.value })} /></Field>
        <Field label="Acceptance criteria"><input value={f.acceptance} onChange={(e) => setF({ ...f, acceptance: e.target.value })} /></Field>
        <Field label="Effective from"><input type="date" value={f.effective_on} onChange={(e) => setF({ ...f, effective_on: e.target.value })} /></Field>
      </div>
      <Field label="Scope"><textarea rows={2} value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })} /></Field>
      <Field label="Notes"><input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <ErrorNote msg={err} />
    </Modal>
  );
}

export function ProcedurePage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { hasRole, current } = useSession();
  const canEdit = hasRole('admin', 'manager', 'reviewer');
  const p0 = useLoad(() => supabase.from('procedures').select(SEL).eq('id', id!).maybeSingle(), [id]);
  const p = p0.data as unknown as Procedure | null;
  const history = useLoad(() => p ? supabase.from('procedures').select(SEL).eq('company_id', p.company_id).ilike('number', p.number).is('voided_at', null).order('created_at', { ascending: false }) : Promise.resolve({ data: [], error: null }), [p?.number, p?.updated_at]);
  const used = useLoad(() => supabase.from('technique_library').select('id, name').eq('procedure_id', id!).is('voided_at', null), [id, p?.updated_at]);
  const [modal, setModal] = useState<null | 'edit' | 'approve' | 'revise' | 'withdraw'>(null);
  const [err, setErr] = useState<string | null>(null);
  if (p0.loading && !p) return <p className="muted">Loading…</p>;
  if (!p) return <Empty>Procedure not found. <Link to="/procedures">Back</Link></Empty>;
  const draft = p.status === 'draft';
  const hist = ((history.data ?? []) as Procedure[]).slice().sort((a, b) =>
    (a.status === 'draft' ? 1 : 0) !== (b.status === 'draft' ? 1 : 0) ? (a.status === 'draft' ? -1 : 1)
      : (b.approved_at ?? b.created_at).localeCompare(a.approved_at ?? a.created_at));
  const newer = hist.find((h) => h.id === p.superseded_by);

  async function rpc(fn: string, args: Record<string, unknown>) {
    setErr(null);
    const { data, error } = await supabase.rpc(fn, args);
    if (error) { setErr(friendlyError(error.message)); return; }
    setModal(null);
    if (fn === 'revise_procedure') nav(`/procedures/${data}`); else p0.reload();
  }
  async function discard() {
    const { error } = await voidRecord('procedures', p!.id, 'Draft discarded');
    if (error) setErr(friendlyError(error.message)); else nav('/procedures');
  }

  return (
    <section>
      <p className="crumbs"><Link to="/procedures">Procedures</Link> ›</p>
      <PageHeader title={`${procLabel(p)} — ${p.title}`}
        sub={<><Badge tone="accent">{techniqueShort(p.method_code)}</Badge> <Badge tone={PROC_BADGE[p.status].tone}>{PROC_BADGE[p.status].label}</Badge>
          {' '}{p.client?.name ? `${p.client.name}${p.site ? ` · ${p.site.name}` : ''}` : 'All clients'}</>} />

      <div className="card workflow">
        {draft && <><p>Draft{p.revision_reason && <> — revision reason: <strong>{p.revision_reason}</strong></>}. Attach the controlled copy and set any limits, then approve.</p>
          {canEdit && <div className="actions"><button onClick={() => setModal('approve')}>Approve…</button><button className="ghost" onClick={() => setModal('edit')}>Edit</button>
            <button className="ghost" onClick={discard}>Discard draft</button></div>}</>}
        {p.status === 'approved' && <><p>Current revision, approved {fmtDateTime(p.approved_at)} by {p.approved_external ? <>external Level 3 <strong>{p.approved_external}</strong> (recorded by {p.approver?.full_name})</> : <strong>{p.approver?.full_name}</strong>}.
          {p.effective_on && ` Effective ${fmtDate(p.effective_on)}.`}</p>
          {canEdit && <div className="actions"><button onClick={() => setModal('revise')}>New revision…</button><button className="ghost" onClick={() => setModal('withdraw')}>Withdraw…</button></div>}</>}
        {p.status === 'superseded' && <p>Superseded {fmtDate(p.superseded_at)}{newer && <> by <Link to={`/procedures/${newer.id}`}>{procLabel(newer)}</Link></>}. Work already started on this revision keeps it; new work uses the current one.</p>}
        {p.status === 'withdrawn' && <p>Withdrawn {fmtDate(p.withdrawn_at)}: {p.withdrawn_reason}. It can't be used on new work.</p>}
        <ErrorNote msg={err} />
      </div>

      <div className="grid-side">
        <div className="card">
          <h3>Details</h3>
          <dl className="kv">
            <dt>Standard</dt><dd>{p.standard ?? '—'}</dd>
            <dt>Acceptance</dt><dd>{p.acceptance ?? '—'}</dd>
            {p.scope && <><dt>Scope</dt><dd>{p.scope}</dd></>}
            {p.notes && <><dt>Notes</dt><dd>{p.notes}</dd></>}
          </dl>
          <h4>Controlled copy</h4>
          <RecordFiles table="procedures" id={p.id} canEdit={canEdit && draft} />
          {!draft && <p className="muted small">Locked with the approved revision.</p>}
          <h4>Revisions</h4>
          <ul className="plain">{hist.map((h) => (
            <li key={h.id} className={`line small ${h.id === p.id ? 'on' : ''}`}>
              <span><Link to={`/procedures/${h.id}`}>Rev {h.revision}</Link> <Badge tone={PROC_BADGE[h.status].tone}>{PROC_BADGE[h.status].label}</Badge>
                {h.revision_reason && <div className="muted">{h.revision_reason}</div>}</span>
              <span className="muted">{fmtDate(h.approved_at ?? h.created_at)}</span>
            </li>))}</ul>
          {((used.data ?? []) as { id: string; name: string }[]).length > 0 && <><h4>Used by library entries</h4>
            <ul className="plain small">{((used.data ?? []) as { id: string; name: string }[]).map((u) => <li key={u.id}>{u.name}</li>)}</ul></>}
        </div>
        <RulesCard p={p} canEdit={canEdit && draft} companyId={current!.company_id} />
      </div>

      {modal === 'edit' && <ProcedureForm cid={p.company_id} item={p} onClose={() => setModal(null)} onSaved={() => { setModal(null); p0.reload(); }} />}
      {modal === 'approve' && <Approve p={p} onClose={() => setModal(null)} onOk={(ext) => rpc('approve_procedure', { p_proc: p.id, p_external: ext || null })} />}
      {modal === 'revise' && <Revise p={p} onClose={() => setModal(null)} onOk={(rev, reason) => rpc('revise_procedure', { p_proc: p.id, p_revision: rev, p_reason: reason })} />}
      {modal === 'withdraw' && <Reason title={`Withdraw ${procLabel(p)}`} note="It stays on record but can't be used on new work. Library entries that use it are flagged." cta="Withdraw"
        onClose={() => setModal(null)} onOk={(r) => rpc('withdraw_procedure', { p_proc: p.id, p_reason: r })} />}
    </section>
  );
}

function Approve({ p, onClose, onOk }: { p: Procedure; onClose: () => void; onOk: (external: string) => void }) {
  const { current } = useSession();
  const me = useLoad(() => supabase.from('qualifications').select('level, expires_on').eq('member_id', current!.id).eq('method_code', p.method_code).is('voided_at', null).gte('level', 3), [current!.id, p.method_code]);
  const l3 = ((me.data ?? []) as { level: number; expires_on: string | null }[]).some((q) => !q.expires_on || q.expires_on >= new Date().toISOString().slice(0, 10));
  const [ext, setExt] = useState('');
  return (
    <Modal title={`Approve ${procLabel(p)}`} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={me.loading || (!l3 && !ext.trim())} onClick={() => onOk(l3 ? '' : ext.trim())}>Approve</button></>}>
      <p className="muted">Approving locks this revision, its controlled copy and its limits. If an earlier revision is current, it becomes superseded and library entries move to this one.</p>
      {l3 ? <p className="ok-text">✓ You hold a current {p.method_code} Level 3 — approving as yourself.</p> : <>
        <p>You don't hold a current {p.method_code} Level 3. Record the Level 3 who approved it:</p>
        <Field label="External Level 3 — name and certificate number"><input autoFocus value={ext} onChange={(e) => setExt(e.target.value)} placeholder="e.g. J. Citizen, AINDT L3 UT #3-1234" /></Field></>}
    </Modal>
  );
}

function Revise({ p, onClose, onOk }: { p: Procedure; onClose: () => void; onOk: (rev: string, reason: string) => void }) {
  const next = /^\d+$/.test(p.revision) ? String(Number(p.revision) + 1) : /^[A-Y]$/i.test(p.revision) ? String.fromCharCode(p.revision.charCodeAt(0) + 1) : '';
  const [rev, setRev] = useState(next); const [reason, setReason] = useState('');
  return (
    <Modal title={`New revision of ${p.number}`} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!rev.trim() || !reason.trim()} onClick={() => onOk(rev.trim(), reason.trim())}>Create draft</button></>}>
      <p className="muted">Copies Rev {p.revision} and its limits into a new draft. Rev {p.revision} stays current until the new one is approved.</p>
      <div className="grid2"><Field label="New revision"><input value={rev} onChange={(e) => setRev(e.target.value)} /></Field></div>
      <Field label="What's changing"><input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Client spec update — temperature range 0–45 °C" /></Field>
    </Modal>
  );
}

function Reason({ title, note, cta, onClose, onOk }: { title: string; note: string; cta: string; onClose: () => void; onOk: (r: string) => void }) {
  const [r, setR] = useState('');
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!r.trim()} onClick={() => onOk(r.trim())}>{cta}</button></>}>
      <p className="muted">{note}</p>
      <Field label="Reason"><input autoFocus value={r} onChange={(e) => setR(e.target.value)} /></Field>
    </Modal>
  );
}

// Test limits for this procedure (override the company's and the defaults on its worksheets).
function RulesCard({ p, canEdit, companyId }: { p: Procedure; canEdit: boolean; companyId: string }) {
  const sheets = templatesFor(p.method_code);
  const [tpl, setTpl] = useState(sheets[0]?.key ?? '');
  const base = useLoad(() => supabase.rpc('effective_rules', { p_company: companyId }), [companyId]);
  const mine = useLoad(() => supabase.from('procedure_rules').select('*').eq('procedure_id', p.id).is('voided_at', null).order('template').order('key'), [p.id]);
  const [err, setErr] = useState<string | null>(null);
  const baseRules = ((base.data ?? []) as Rule[]).filter((r) => r.template === tpl && !r.key.startsWith('_') && (r.min_value != null || r.max_value != null || r.unit));
  const own = (mine.data ?? []) as Rule[];
  async function set(b: Rule, min: string, max: string) {
    setErr(null);
    const existing = own.find((o) => o.template === tpl && o.key === b.key && o.when_key === b.when_key && o.when_value === b.when_value);
    const v = { min_value: min === '' ? null : Number(min), max_value: max === '' ? null : Number(max) };
    const { error } = existing ? await supabase.from('procedure_rules').update(v).eq('id', existing.id)
      : await supabase.from('procedure_rules').insert({ company_id: p.company_id, procedure_id: p.id, template: tpl, key: b.key, label: b.label, required: true, unit: b.unit, when_key: b.when_key, when_value: b.when_value, ...v });
    if (error) setErr(friendlyError(error.message)); else mine.reload();
  }
  async function clear(o: Rule) {
    const { error } = await voidRecord('procedure_rules', o.id, 'Back to the company limit');
    if (error) setErr(friendlyError(error.message)); else mine.reload();
  }
  return (
    <div className="card">
      <h3>Test limits</h3>
      <p className="muted small">Limits set here apply to worksheets on jobs that use this procedure, instead of your company's limits.</p>
      {sheets.length > 1 && <select value={tpl} onChange={(e) => setTpl(e.target.value)} aria-label="Results sheet">{sheets.map((s) => <option key={s.key} value={s.key}>{s.sub}</option>)}</select>}
      {baseRules.length === 0 ? <p className="muted small">This results sheet has no numeric limits.</p> : (
        <table className="tbl limits-tbl"><thead><tr><th>Condition</th><th>Company</th><th>This procedure</th><th></th></tr></thead>
          <tbody>{baseRules.map((b) => {
            const o = own.find((x) => x.template === tpl && x.key === b.key && x.when_key === b.when_key && x.when_value === b.when_value);
            const range = (r: { min_value: number | null; max_value: number | null }) => r.min_value != null && r.max_value != null ? `${r.min_value}–${r.max_value}` : r.min_value != null ? `≥ ${r.min_value}` : r.max_value != null ? `≤ ${r.max_value}` : '—';
            return (
              <tr key={`${b.key}${b.when_value ?? ''}`} className={o ? 'overridden' : ''}>
                <td>{b.label}{b.when_value && <span className="muted small"> ({b.when_value})</span>} <span className="muted small">{b.unit}</span></td>
                <td className="muted">{range(b)}</td>
                <td>{canEdit ? <span className="minmax">
                  <input aria-label={`${b.label} min`} inputMode="decimal" defaultValue={o?.min_value ?? ''} placeholder="min" key={`n${o?.id ?? 'x'}`} onBlur={(e) => e.target.value !== String(o?.min_value ?? '') && set(b, e.target.value, String(o?.max_value ?? (o ? '' : b.max_value ?? '')))} />
                  <input aria-label={`${b.label} max`} inputMode="decimal" defaultValue={o?.max_value ?? ''} placeholder="max" key={`x${o?.id ?? 'x'}`} onBlur={(e) => e.target.value !== String(o?.max_value ?? '') && set(b, String(o?.min_value ?? (o ? '' : b.min_value ?? '')), e.target.value)} />
                </span> : o ? <strong>{range(o)}</strong> : <span className="muted">company</span>}</td>
                <td>{canEdit && o && <button className="ghost small" onClick={() => clear(o)}>Use company</button>}</td>
              </tr>);
          })}</tbody></table>)}
      {own.filter((o) => o.template !== tpl).length > 0 && <p className="muted small">Also set for: {[...new Set(own.filter((o) => o.template !== tpl).map((o) => o.template))].join(', ')}</p>}
      <ErrorNote msg={err} />
    </div>
  );
}
