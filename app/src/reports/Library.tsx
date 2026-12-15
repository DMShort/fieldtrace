import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord } from '../lib/data';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader, VoidButton } from '../components/ui';
import { TEMPLATES, templateFor, templatesFor } from './templates';
import type { LibraryItem } from './types';

// The company's standard technique set-ups. Managers pick from these when building job packs.
export default function Library() {
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const canEdit = hasRole('admin', 'manager', 'reviewer');
  const [editing, setEditing] = useState<LibraryItem | 'new' | null>(null);
  const lib = useLoad(() => supabase.from('technique_library').select('*').eq('company_id', cid).is('voided_at', null).order('method_code').order('name'), [cid]);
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
            <div className="row-main"><Badge tone="accent">{l.method_code}</Badge> <strong>{l.name}</strong>
              <div className="muted small">{templateFor(l.template).name} · {[l.standard, l.procedure, l.acceptance && `Accept: ${l.acceptance}`, l.extent].filter(Boolean).join(' · ')}</div></div>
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
    name: item?.name ?? '', method_code: item?.method_code ?? 'MT', template: item?.template ?? 'mt_results',
    standard: item?.standard ?? '', procedure: item?.procedure ?? '', acceptance: item?.acceptance ?? '', extent: item?.extent ?? '', notes: item?.notes ?? '',
  });
  const [err, setErr] = useState<string | null>(null);
  const methods = [...new Set(TEMPLATES.map((t) => t.method))];
  async function save() {
    const row = { ...f, name: f.name.trim(), standard: f.standard || null, procedure: f.procedure || null, acceptance: f.acceptance || null, extent: f.extent || null, notes: f.notes || null };
    const { error } = item ? await supabase.from('technique_library').update(row).eq('id', item.id) : await supabase.from('technique_library').insert({ ...row, company_id: cid });
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  return (
    <Modal title={item ? 'Edit technique' : 'Add technique'} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!f.name.trim()} onClick={save}>Save</button></>}>
      <Field label="Name" hint="How it shows when building a pack"><input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. MT — structural welds, AS/NZS 1554.1 SP" /></Field>
      <div className="grid2">
        <Field label="Technique"><select value={f.method_code} onChange={(e) => setF({ ...f, method_code: e.target.value, template: templatesFor(e.target.value)[0].key })}>
          {methods.map((m) => <option key={m}>{m}</option>)}</select></Field>
        <Field label="Results sheet"><select value={f.template} onChange={(e) => setF({ ...f, template: e.target.value })}>
          {templatesFor(f.method_code).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</select></Field>
        <Field label="Standard"><input value={f.standard} onChange={(e) => setF({ ...f, standard: e.target.value })} /></Field>
        <Field label="Procedure"><input value={f.procedure} onChange={(e) => setF({ ...f, procedure: e.target.value })} /></Field>
        <Field label="Acceptance criteria"><input value={f.acceptance} onChange={(e) => setF({ ...f, acceptance: e.target.value })} /></Field>
        <Field label="Default extent"><input value={f.extent} onChange={(e) => setF({ ...f, extent: e.target.value })} /></Field>
      </div>
      <Field label="Notes for technicians"><textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <ErrorNote msg={err} />
    </Modal>
  );
}
