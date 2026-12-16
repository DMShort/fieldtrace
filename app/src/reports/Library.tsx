import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord } from '../lib/data';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader, VoidButton } from '../components/ui';
import { templateFor, techniqueShort } from './templates';
import TechniquePicker from './TechniquePicker';
import type { LibraryItem } from './types';
import { procLabel, PROC_BADGE } from './Procedures';

export const LIB_SELECT = '*, proc:procedures(number, revision, status), client:clients(name), site:sites(name)';

// The company's standard technique set-ups. Managers pick from these when building job packs.
export default function Library() {
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const canEdit = hasRole('admin', 'manager', 'reviewer');
  const [editing, setEditing] = useState<LibraryItem | 'new' | null>(null);
  const lib = useLoad(() => supabase.from('technique_library').select(LIB_SELECT).eq('company_id', cid).is('voided_at', null).order('method_code').order('name'), [cid]);
  const list = (lib.data ?? []) as LibraryItem[];
  return (
    <section>
      <PageHeader title="Technique library" sub="Your standard set-ups — standard, procedure, acceptance criteria and results sheet. Managers add these to job packs in one click."
        actions={canEdit && <button onClick={() => setEditing('new')}>Add technique</button>} />
      <ErrorNote msg={lib.error} />
      {!lib.loading && list.length === 0 && <Empty>No techniques yet.</Empty>}
      <div className="list">
        {list.map((l) => (
          <div key={l.id} className="row card">
            <div className="row-main"><Badge tone="accent">{techniqueShort(l.method_code)}</Badge> <strong>{l.name}</strong>
              {l.client && <> <Badge tone="neutral">{l.client.name}{l.site ? ` · ${l.site.name}` : ''}</Badge></>}
              {l.proc && l.proc.status !== 'approved' && <> <Badge tone={PROC_BADGE[l.proc.status].tone}>{procLabel(l.proc)} {PROC_BADGE[l.proc.status].label.toLowerCase()}</Badge></>}
              <div className="muted small">{templateFor(l.template).sub} · {[l.standard, l.procedure, l.acceptance && `Accept: ${l.acceptance}`, l.extent].filter(Boolean).join(' · ')}</div></div>
            {canEdit && <div className="row-side actions">
              <button className="ghost small" onClick={() => setEditing(l)}>Edit</button>
              <VoidButton what="technique" label="Archive" onVoid={async (r) => { const { error } = await voidRecord('technique_library', l.id, r); if (!error) lib.reload(); return friendlyError(error?.message); }} />
            </div>}
          </div>
        ))}
      </div>
      {editing && <LibraryForm cid={cid} item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); lib.reload(); }} />}
    </section>
  );
}

function LibraryForm({ cid, item, onClose, onSaved }: { cid: string; item: LibraryItem | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: item?.name ?? '', method_code: item?.method_code ?? 'MT', template: item?.template ?? 'mt_visible',
    standard: item?.standard ?? '', procedure: item?.procedure ?? '', acceptance: item?.acceptance ?? '', extent: item?.extent ?? '', notes: item?.notes ?? '',
    procedure_id: item?.procedure_id ?? '', client_id: item?.client_id ?? '', site_id: item?.site_id ?? '',
  });
  const procs = useLoad(() => supabase.from('procedures').select('id, number, revision, title, client_id, site_id, standard, acceptance, client:clients(name)')
    .eq('company_id', cid).eq('method_code', f.method_code).eq('status', 'approved').is('voided_at', null).order('number'), [cid, f.method_code]);
  const clients = useLoad(() => supabase.from('clients').select('id, name').eq('company_id', cid).is('voided_at', null).order('name'), [cid]);
  const sites = useLoad(() => f.client_id ? supabase.from('sites').select('id, name').eq('client_id', f.client_id).is('voided_at', null).order('name') : Promise.resolve({ data: [], error: null }), [f.client_id]);
  type P = { id: string; number: string; revision: string; title: string; client_id: string | null; site_id: string | null; standard: string | null; acceptance: string | null; client?: { name: string } | null };
  const procList = (procs.data ?? []) as unknown as P[];
  const chosen = procList.find((x) => x.id === f.procedure_id);
  function pickProc(id: string) {
    const x = procList.find((q) => q.id === id);
    if (!x) { setF({ ...f, procedure_id: '' }); return; }
    setF({ ...f, procedure_id: id, procedure: `${x.number} Rev ${x.revision}`, client_id: x.client_id ?? f.client_id, site_id: x.site_id ?? (x.client_id ? '' : f.site_id),
      standard: f.standard || x.standard || '', acceptance: f.acceptance || x.acceptance || '' });
  }
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    const row = { ...f, name: f.name.trim(), standard: f.standard || null, procedure: f.procedure || null, acceptance: f.acceptance || null, extent: f.extent || null, notes: f.notes || null,
      procedure_id: f.procedure_id || null, client_id: f.client_id || null, site_id: f.site_id || null };
    const { error } = item ? await supabase.from('technique_library').update(row).eq('id', item.id) : await supabase.from('technique_library').insert({ ...row, company_id: cid });
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  return (
    <Modal title={item ? 'Edit technique' : 'Add technique'} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!f.name.trim()} onClick={save}>Save</button></>}>
      <Field label="Name" hint="How it shows when building a pack"><input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. MT — structural welds, AS/NZS 1554.1 SP" /></Field>
      <TechniquePicker method={f.method_code} template={f.template} onChange={(m, t) => setF({ ...f, method_code: m, template: t, procedure_id: m === f.method_code ? f.procedure_id : '' })} />
      <div className="grid2">
        <Field label="Procedure (from the register)" hint={procList.length === 0 ? `No approved ${f.method_code} procedures yet — add them under Procedures, or type one below.` : 'Keeps up with new revisions automatically.'}>
          <select value={f.procedure_id} onChange={(e) => pickProc(e.target.value)} aria-label="Procedure">
            <option value="">— not from the register —</option>
            {procList.map((x) => <option key={x.id} value={x.id}>{x.number} Rev {x.revision} — {x.title}{x.client ? ` (${x.client.name})` : ''}</option>)}</select></Field>
        <Field label="Client" hint={chosen?.client_id ? 'Set by the procedure.' : 'Only offered on this client\'s jobs. Leave as All clients for company-wide.'}>
          <select disabled={!!chosen?.client_id} value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value, site_id: '' })} aria-label="Client">
            <option value="">All clients</option>{((clients.data ?? []) as { id: string; name: string }[]).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        {f.client_id && <Field label="Site (optional)"><select disabled={!!chosen?.site_id} value={f.site_id} onChange={(e) => setF({ ...f, site_id: e.target.value })} aria-label="Site">
          <option value="">All of this client's sites</option>{((sites.data ?? []) as { id: string; name: string }[]).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
        <Field label="Standard"><input value={f.standard} onChange={(e) => setF({ ...f, standard: e.target.value })} /></Field>
        {!f.procedure_id && <Field label="Procedure (typed)"><input value={f.procedure} onChange={(e) => setF({ ...f, procedure: e.target.value })} /></Field>}
        <Field label="Acceptance criteria"><input value={f.acceptance} onChange={(e) => setF({ ...f, acceptance: e.target.value })} /></Field>
        <Field label="Default extent"><input value={f.extent} onChange={(e) => setF({ ...f, extent: e.target.value })} /></Field>
      </div>
      <Field label="Notes for technicians"><textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <ErrorNote msg={err} />
    </Modal>
  );
}
