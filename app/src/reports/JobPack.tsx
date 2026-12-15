import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord } from '../lib/data';
import { fmtDate } from '../lib/format';
import { Badge, ErrorNote, Field, Modal } from '../components/ui';
import { TEMPLATES, templateFor, templatesFor } from './templates';
import { CHANGE_LABEL, PACK_STATUS_LABEL, type LibraryItem, type PackItem } from './types';

// The job pack: what the manager planned, and what changed on site.
export default function JobPack({ jobId, companyId, onTeam }: { jobId: string; companyId: string; onTeam: boolean }) {
  const { hasRole } = useSession();
  const nav = useNavigate();
  const isManager = hasRole('admin', 'manager', 'office');
  const canWork = onTeam || hasRole('admin', 'manager', 'reviewer');
  const [modal, setModal] = useState<null | { kind: 'add' | 'library' | 'technique' | 'scope' | 'ack'; item?: PackItem }>(null);
  const [err, setErr] = useState<string | null>(null);
  const items = useLoad(() => supabase.from('job_pack_items')
    .select('*, changer:company_members!changed_by(full_name), worksheets(id, status, voided_at)')
    .eq('job_id', jobId).is('voided_at', null).order('seq'), [jobId]);
  const list = (items.data ?? []) as PackItem[];
  const methodOf = (id: string | null) => list.find((x) => x.id === id)?.method_code;
  const done = () => { setModal(null); items.reload(); };

  async function open(item: PackItem) {
    setErr(null);
    const { data, error } = await supabase.rpc('start_worksheet', { p_item: item.id });
    if (error) setErr(friendlyError(error.message)); else nav(`/worksheets/${data}`);
  }

  return (
    <div className="card pack">
      <div className="pagehead">
        <h3>Job pack</h3>
        <div className="actions">
          {isManager && <button className="ghost small" onClick={() => setModal({ kind: 'library' })}>+ From library</button>}
          {canWork && <button className="ghost small" onClick={() => setModal({ kind: 'add' })}>+ Add technique</button>}
        </div>
      </div>
      {list.length === 0 && <p className="muted">No techniques planned yet.{isManager && ' Add them from your technique library so technicians have the standard, procedure and acceptance criteria on site.'}</p>}
      <ul className="plain">
        {list.map((it) => {
          const ws = (it.worksheets ?? []).find((w) => !w.voided_at);
          const closed = it.status === 'replaced' || it.status === 'not_done';
          return (
            <li key={it.id} className={`pack-item ${closed ? 'closed' : ''}`}>
              <div className="pack-main">
                <div><span className="seq">{it.seq}</span> <Badge tone="accent">{it.method_code}</Badge> <strong className={it.status === 'replaced' ? 'strike' : ''}>{it.scope}</strong></div>
                <div className="muted small">{[it.standard, it.procedure, it.acceptance && `Accept: ${it.acceptance}`, it.extent && `Extent: ${it.extent}`].filter(Boolean).join(' · ') || templateFor(it.template).name}</div>
                {it.change_type && (
                  <div className={`change ${it.manager_reviewed_at ? 'reviewed' : ''}`}>
                    <strong>{CHANGE_LABEL[it.change_type]}</strong>
                    {it.change_type === 'technique_change' && methodOf(it.related_item_id) && ` from ${methodOf(it.related_item_id)}`}
                    {it.change_type === 'supplementary' && methodOf(it.related_item_id) && ` to ${methodOf(it.related_item_id)}`}
                    : {it.change_reason} <span className="muted">— {it.changer?.full_name}, {fmtDate(it.changed_at)}</span>
                    {it.manager_reviewed_at
                      ? <div className="muted small">✔ Reviewed by manager{it.manager_note && `: ${it.manager_note}`}</div>
                      : <div className="small"><Badge tone="amber">Waiting for manager</Badge> {isManager && <button className="ghost small" onClick={() => setModal({ kind: 'ack', item: it })}>Mark reviewed…</button>}</div>}
                  </div>
                )}
              </div>
              <div className="pack-side">
                <Badge tone={it.status === 'done' ? 'ok' : it.status === 'in_progress' ? 'accent' : closed ? 'neutral' : 'neutral'}>{PACK_STATUS_LABEL[it.status]}</Badge>
                {!closed && canWork && <button className={it.status === 'done' ? 'ghost small' : 'small'} onClick={() => open(it)}>{ws ? (it.status === 'done' ? 'View results' : 'Continue') : 'Start results'}</button>}
                {!closed && it.status !== 'done' && canWork && <button className="ghost small" onClick={() => setModal({ kind: 'technique', item: it })}>Change technique…</button>}
                {!closed && it.status !== 'done' && canWork && <button className="ghost small" onClick={() => setModal({ kind: 'scope', item: it })}>Change scope…</button>}
                {isManager && it.status === 'planned' && !it.change_type && !ws && <button className="icon" title="Remove from pack" onClick={async () => { await voidRecord('job_pack_items', it.id, 'Removed from pack before work started'); items.reload(); }}>✕</button>}
              </div>
            </li>
          );
        })}
      </ul>
      <ErrorNote msg={err} />

      {modal?.kind === 'library' && <LibraryPicker companyId={companyId} jobId={jobId} onClose={() => setModal(null)} onDone={done} />}
      {modal?.kind === 'add' && <AddTechnique companyId={companyId} jobId={jobId} items={list} asManager={isManager} onClose={() => setModal(null)} onDone={done} />}
      {modal?.kind === 'technique' && modal.item && <ChangeTechnique item={modal.item} onClose={() => setModal(null)} onDone={done} />}
      {modal?.kind === 'scope' && modal.item && <ChangeScope item={modal.item} onClose={() => setModal(null)} onDone={done} />}
      {modal?.kind === 'ack' && modal.item && <Acknowledge item={modal.item} methodFrom={methodOf(modal.item.related_item_id)} onClose={() => setModal(null)} onDone={done} />}
    </div>
  );
}

function useRun(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (p: PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true); const { error } = await p; setBusy(false);
    if (error) setErr(friendlyError(error.message)); else onDone();
  };
  return { busy, err, run };
}

function MethodTemplate({ method, template, onMethod, onTemplate }: { method: string; template: string; onMethod: (m: string) => void; onTemplate: (t: string) => void }) {
  const methods = [...new Set(TEMPLATES.map((t) => t.method))];
  return (
    <div className="grid2">
      <Field label="Technique"><select value={method} onChange={(e) => { onMethod(e.target.value); onTemplate(templatesFor(e.target.value)[0]?.key ?? ''); }}>
        {methods.map((m) => <option key={m}>{m}</option>)}</select></Field>
      <Field label="Results sheet"><select value={template} onChange={(e) => onTemplate(e.target.value)}>
        {templatesFor(method).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</select></Field>
    </div>
  );
}

function LibraryPicker({ companyId, jobId, onClose, onDone }: { companyId: string; jobId: string; onClose: () => void; onDone: () => void }) {
  const lib = useLoad(() => supabase.from('technique_library').select('*').eq('company_id', companyId).is('voided_at', null).order('method_code').order('name'), [companyId]);
  const [pick, setPick] = useState<LibraryItem | null>(null);
  const [scope, setScope] = useState('');
  const r = useRun(onDone);
  return (
    <Modal title="Add from technique library" onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!pick || !scope.trim() || r.busy}
        onClick={() => r.run(supabase.from('job_pack_items').insert({ company_id: companyId, job_id: jobId, seq: 0, method_code: pick!.method_code, template: pick!.template,
          scope: scope.trim(), standard: pick!.standard, procedure: pick!.procedure, acceptance: pick!.acceptance, extent: pick!.extent, notes: pick!.notes }))}>Add to pack</button></>}>
      {((lib.data ?? []) as LibraryItem[]).length === 0 && <p className="muted">Your library is empty. Add your standard set-ups under Admin → Technique library.</p>}
      <ul className="plain picklist">{((lib.data ?? []) as LibraryItem[]).map((l) => (
        <li key={l.id} className={`line ${pick?.id === l.id ? 'picked' : ''}`} onClick={() => setPick(l)}>
          <span><Badge tone="accent">{l.method_code}</Badge> {l.name}<div className="muted small">{[l.standard, l.procedure, l.acceptance].filter(Boolean).join(' · ')}</div></span>
          {pick?.id === l.id && <span className="okline-text">✔</span>}
        </li>))}</ul>
      {pick && <Field label="What to test" hint="Item, area or welds — e.g. Spool S-101 butt welds W1–W4"><input autoFocus value={scope} onChange={(e) => setScope(e.target.value)} /></Field>}
      <ErrorNote msg={r.err} />
    </Modal>
  );
}

function AddTechnique({ companyId, jobId, items, asManager, onClose, onDone }: { companyId: string; jobId: string; items: PackItem[]; asManager: boolean; onClose: () => void; onDone: () => void }) {
  const [method, setMethod] = useState('PT');
  const [template, setTemplate] = useState('pt_results');
  const [f, setF] = useState({ scope: '', standard: '', procedure: '', acceptance: '', extent: '', reason: '', kind: 'supplementary', related: '' });
  const [asPlanned, setAsPlanned] = useState(asManager);
  const r = useRun(onDone);
  const save = () => asPlanned
    ? r.run(supabase.from('job_pack_items').insert({ company_id: companyId, job_id: jobId, seq: 0, method_code: method, template, scope: f.scope.trim(),
        standard: f.standard || null, procedure: f.procedure || null, acceptance: f.acceptance || null, extent: f.extent || null }))
    : r.run(supabase.rpc('pack_add_item', { p_job: jobId, p_method: method, p_template: template, p_scope: f.scope, p_reason: f.reason,
        p_kind: f.kind, p_related: f.related || null, p_procedure: f.procedure || null, p_standard: f.standard || null, p_acceptance: f.acceptance || null }));
  return (
    <Modal title="Add technique" onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={r.busy || !f.scope.trim() || (!asPlanned && !f.reason.trim())} onClick={save}>Add</button></>}>
      {asManager && <label className="check"><input type="checkbox" checked={asPlanned} onChange={(e) => setAsPlanned(e.target.checked)} /> Part of the planned scope (no change to record)</label>}
      {!asPlanned && (
        <div className="grid2">
          <Field label="Why is it being added?"><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            <option value="supplementary">Supplementary — to confirm findings</option><option value="added">Added scope — extra work requested</option></select></Field>
          <Field label="Related to"><select value={f.related} onChange={(e) => setF({ ...f, related: e.target.value })}>
            <option value="">—</option>{items.filter((i) => i.status !== 'replaced').map((i) => <option key={i.id} value={i.id}>{i.seq}. {i.method_code} — {i.scope}</option>)}</select></Field>
        </div>
      )}
      <MethodTemplate method={method} template={template} onMethod={setMethod} onTemplate={setTemplate} />
      <Field label="What to test"><input autoFocus value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })} placeholder="e.g. W2 root — confirm UT indication" /></Field>
      <div className="grid2">
        <Field label="Standard"><input value={f.standard} onChange={(e) => setF({ ...f, standard: e.target.value })} /></Field>
        <Field label="Procedure"><input value={f.procedure} onChange={(e) => setF({ ...f, procedure: e.target.value })} /></Field>
        <Field label="Acceptance criteria"><input value={f.acceptance} onChange={(e) => setF({ ...f, acceptance: e.target.value })} /></Field>
        <Field label="Extent"><input value={f.extent} onChange={(e) => setF({ ...f, extent: e.target.value })} /></Field>
      </div>
      {!asPlanned && <Field label="Reason" hint="Your manager uses this to adjust the quote or follow up with the client."><input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="e.g. Linear indication found by UT — PT to confirm surface-breaking" /></Field>}
      <ErrorNote msg={r.err} />
    </Modal>
  );
}

function ChangeTechnique({ item, onClose, onDone }: { item: PackItem; onClose: () => void; onDone: () => void }) {
  const first = TEMPLATES.find((t) => t.method !== item.method_code)!;
  const [method, setMethod] = useState(first.method);
  const [template, setTemplate] = useState(first.key);
  const [procedure, setProcedure] = useState('');
  const [reason, setReason] = useState('');
  const r = useRun(onDone);
  return (
    <Modal title={`Change technique — ${item.method_code}: ${item.scope}`} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={r.busy || !reason.trim() || method === item.method_code}
        onClick={() => r.run(supabase.rpc('pack_change_technique', { p_item: item.id, p_method: method, p_template: template, p_reason: reason, p_procedure: procedure || null }))}>Change technique</button></>}>
      <p className="muted">The {item.method_code} line stays in the pack marked “replaced”, so the change is on record. Scope and acceptance criteria carry over.</p>
      <MethodTemplate method={method} template={template} onMethod={setMethod} onTemplate={setTemplate} />
      <Field label="Procedure for the new technique"><input value={procedure} onChange={(e) => setProcedure(e.target.value)} placeholder="e.g. CN-PT-001 Rev 2" /></Field>
      <Field label="Reason" hint="Your manager uses this to adjust the quote or follow up with the client."><input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Spool is 316 stainless — non-magnetic, MT not possible" /></Field>
      <ErrorNote msg={r.err} />
    </Modal>
  );
}

function ChangeScope({ item, onClose, onDone }: { item: PackItem; onClose: () => void; onDone: () => void }) {
  const [extent, setExtent] = useState(item.extent ?? '');
  const [notDone, setNotDone] = useState(false);
  const [reason, setReason] = useState('');
  const r = useRun(onDone);
  return (
    <Modal title={`Change scope — ${item.method_code}: ${item.scope}`} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={r.busy || !reason.trim()}
        onClick={() => r.run(supabase.rpc('pack_change_scope', { p_item: item.id, p_reason: reason, p_extent: notDone ? null : extent, p_not_done: notDone }))}>Save change</button></>}>
      <label className="check"><input type="checkbox" checked={notDone} onChange={(e) => setNotDone(e.target.checked)} /> Not done at all (no access, cancelled, not ready…)</label>
      {!notDone && <Field label="Extent actually tested"><input value={extent} onChange={(e) => setExtent(e.target.value)} placeholder="e.g. 18 of 24 points" /></Field>}
      <Field label="Reason" hint="Your manager uses this to adjust the quote or follow up with the client."><input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Scaffold not erected on north side" /></Field>
      <ErrorNote msg={r.err} />
    </Modal>
  );
}

function Acknowledge({ item, methodFrom, onClose, onDone }: { item: PackItem; methodFrom?: string; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const r = useRun(onDone);
  return (
    <Modal title="Review field change" onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={r.busy} onClick={() => r.run(supabase.rpc('pack_acknowledge', { p_item: item.id, p_note: note }))}>Mark reviewed</button></>}>
      <p><strong>{item.change_type && CHANGE_LABEL[item.change_type]}{methodFrom && ` (${methodFrom} → ${item.method_code})`}</strong> — {item.scope}</p>
      <p className="muted">“{item.change_reason}” — {item.changer?.full_name}</p>
      <Field label="What you did about it (optional)"><input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Variation sent to client; quote updated" /></Field>
      <ErrorNote msg={r.err} />
    </Modal>
  );
}
