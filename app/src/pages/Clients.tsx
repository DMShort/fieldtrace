import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord, type Client, type Site, type Job, JOB_STATUSES } from '../lib/data';
import { fmtDate } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader, VoidButton } from '../components/ui';

type ClientRow = Client & { sites: Site[] };

export default function Clients() {
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const canEdit = hasRole('admin', 'manager', 'office');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const clients = useLoad(() => supabase.from('clients').select('*, sites(id, name, voided_at)').eq('company_id', cid).is('voided_at', null).order('name'), [cid]);
  const list = ((clients.data ?? []) as ClientRow[]).filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <section>
      <PageHeader title="Clients & sites" actions={canEdit && <button onClick={() => setAdding(true)}>Add client</button>} />
      <input className="search" placeholder="Search clients" value={q} onChange={(e) => setQ(e.target.value)} />
      <ErrorNote msg={clients.error} />
      {!clients.loading && list.length === 0 && <Empty>{q ? 'No matches.' : 'No clients yet.'}</Empty>}
      <div className="list">
        {list.map((c) => {
          const sites = c.sites.filter((s) => !s.voided_at);
          return (
            <Link key={c.id} to={`/clients/${c.id}`} className="row card">
              <div className="row-main"><strong>{c.name}</strong><div className="muted small">{sites.length} site{sites.length === 1 ? '' : 's'}{sites.length ? ': ' + sites.map((s) => s.name).join(', ') : ''}</div></div>
              <div className="row-side">{c.requires_voc && <Badge tone="accent">VoC required</Badge>}</div>
            </Link>
          );
        })}
      </div>
      {adding && <ClientForm cid={cid} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); clients.reload(); }} />}
    </section>
  );
}

export function ClientForm({ cid, client, onClose, onSaved }: { cid: string; client?: Client; onClose: () => void; onSaved: (id: string) => void }) {
  const [f, setF] = useState({ name: client?.name ?? '', abn: client?.abn ?? '', billing_email: client?.billing_email ?? '', address: client?.address ?? '', requires_voc: client?.requires_voc ?? false, notes: client?.notes ?? '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const row = { name: f.name.trim(), abn: f.abn || null, billing_email: f.billing_email || null, address: f.address || null, requires_voc: f.requires_voc, notes: f.notes || null };
    const res = client
      ? await supabase.from('clients').update(row).eq('id', client.id).select('id').single()
      : await supabase.from('clients').insert({ ...row, company_id: cid }).select('id').single();
    setBusy(false);
    if (res.error) setErr(friendlyError(res.error.message)); else onSaved((res.data as { id: string }).id);
  }
  return (
    <Modal title={client ? 'Edit client' : 'Add client'} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={busy || !f.name.trim()} onClick={save}>Save</button></>}>
      <div className="grid2">
        <Field label="Client name"><input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="ABN"><input value={f.abn} onChange={(e) => setF({ ...f, abn: e.target.value })} /></Field>
        <Field label="Accounts email"><input type="email" value={f.billing_email} onChange={(e) => setF({ ...f, billing_email: e.target.value })} /></Field>
        <Field label="Address"><input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={f.requires_voc} onChange={(e) => setF({ ...f, requires_voc: e.target.checked })} /> Technicians need a current VoC for this client before signing reports</label>
      <Field label="Notes"><textarea rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <ErrorNote msg={err} />
    </Modal>
  );
}

export function ClientDetail() {
  const { id } = useParams();
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const canEdit = hasRole('admin', 'manager', 'office');
  const [modal, setModal] = useState<null | 'edit' | 'site'>(null);
  const client = useLoad(() => supabase.from('clients').select('*').eq('id', id!).maybeSingle(), [id]);
  const sites = useLoad(() => supabase.from('sites').select('*').eq('client_id', id!).is('voided_at', null).order('name'), [id]);
  const jobs = useLoad(() => supabase.from('jobs').select('id, job_number, title, status, planned_start, site:sites(name)').eq('client_id', id!).is('voided_at', null).order('created_at', { ascending: false }).limit(20), [id]);
  const c = client.data as Client | null;
  if (client.loading && !c) return <p className="muted">Loading…</p>;
  if (!c) return <Empty>Client not found. <Link to="/clients">Back</Link></Empty>;

  return (
    <section>
      <p className="crumbs"><Link to="/clients">Clients</Link> ›</p>
      <PageHeader title={c.name} sub={<>{[c.abn && `ABN ${c.abn}`, c.billing_email, c.address].filter(Boolean).join(' · ')} {c.requires_voc && <Badge tone="accent">VoC required</Badge>}</>}
        actions={canEdit && <>
          <button className="ghost" onClick={() => setModal('edit')}>Edit</button>
          <VoidButton what="client" label="Archive" onVoid={async (r) => { const { error } = await voidRecord('clients', c.id, r); if (!error) history.back(); return friendlyError(error?.message); }} />
        </>} />
      {c.notes && <p className="card">{c.notes}</p>}

      <div className="pagehead"><h2>Sites</h2>{canEdit && <button className="ghost" onClick={() => setModal('site')}>+ Add site</button>}</div>
      {((sites.data ?? []) as Site[]).length === 0 && <Empty>No sites yet.</Empty>}
      <div className="list">
        {((sites.data ?? []) as Site[]).map((s) => (
          <div key={s.id} className="row card">
            <div className="row-main"><strong>{s.name}</strong><div className="muted small">{s.address}</div></div>
            <div className="row-side">
              {s.requires_voc === true && <Badge tone="accent">VoC required</Badge>}
              {s.requires_voc === false && <Badge>No VoC needed</Badge>}
              {canEdit && <VoidButton what="site" label="Archive" onVoid={async (r) => { const { error } = await voidRecord('sites', s.id, r); if (!error) sites.reload(); return friendlyError(error?.message); }} />}
            </div>
          </div>
        ))}
      </div>

      <h2>Recent jobs</h2>
      {((jobs.data ?? []) as Job[]).length === 0 && <Empty>No jobs for this client yet.</Empty>}
      <div className="list">
        {((jobs.data ?? []) as Job[]).map((j) => (
          <Link key={j.id} to={`/jobs/${j.id}`} className="row card">
            <div className="row-main"><strong>{j.job_number}</strong> {j.title}<div className="muted small">{j.site?.name} · {fmtDate(j.planned_start)}</div></div>
            <div className="row-side"><StatusBadge s={j.status} /></div>
          </Link>
        ))}
      </div>

      {modal === 'edit' && <ClientForm cid={cid} client={c} onClose={() => setModal(null)} onSaved={() => { setModal(null); client.reload(); }} />}
      {modal === 'site' && <SiteForm cid={cid} clientId={c.id} onClose={() => setModal(null)} onSaved={() => { setModal(null); sites.reload(); }} />}
    </section>
  );
}

export function SiteForm({ cid, clientId, onClose, onSaved }: { cid: string; clientId: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: '', address: '', requires_voc: '' });
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    const { error } = await supabase.from('sites').insert({ company_id: cid, client_id: clientId, name: f.name.trim(), address: f.address || null, requires_voc: f.requires_voc === '' ? null : f.requires_voc === 'y' });
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  return (
    <Modal title="Add site" onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!f.name.trim()} onClick={save}>Save</button></>}>
      <Field label="Site name"><input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Refinery — Digestion" /></Field>
      <Field label="Address"><input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      <Field label="VoC needed at this site?"><select value={f.requires_voc} onChange={(e) => setF({ ...f, requires_voc: e.target.value })}>
        <option value="">Same as client</option><option value="y">Yes</option><option value="n">No</option></select></Field>
      <ErrorNote msg={err} />
    </Modal>
  );
}

export function StatusBadge({ s }: { s: Job['status'] }) {
  const tone = s === 'in_progress' ? 'accent' : s === 'review' || s === 'reporting' ? 'amber' : s === 'complete' || s === 'invoiced' ? 'ok' : s === 'cancelled' ? 'bad' : 'neutral';
  return <Badge tone={tone}>{JOB_STATUSES.find((x) => x.key === s)?.label ?? s}</Badge>;
}
