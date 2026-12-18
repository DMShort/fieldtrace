import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord, type Member } from '../lib/data';
import { addMonths, fmtDate, today } from '../lib/format';
import { Badge, Empty, ErrorNote, ExpiryBadge, Field, Modal, PageHeader, Tabs, VoidButton } from '../components/ui';
import { RecordFiles } from '../components/Attachments';

type Status = 'in_service' | 'quarantined' | 'out_for_cal' | 'retired';
const STATUS: Record<Status, string> = { in_service: 'In service', quarantined: 'Quarantined', out_for_cal: 'Out for calibration', retired: 'Retired' };
const CATEGORIES = ['Flaw detector', 'Thickness gauge', 'Probe', 'AC yoke', 'Permanent magnet', 'Prods / power unit', 'UV lamp', 'Light meter', 'UV meter', 'Eddy current instrument', 'ET probe', 'MFL scanner', 'Reference block', 'Calibration plate', 'Thermometer', 'Weld gauge', 'Other'];
const METHODS = ['UT', 'MT', 'PT', 'ET', 'VT', 'MFL', 'RT'];

interface Eq {
  id: string; company_id: string; category: string; make: string | null; model: string | null; serial_no: string; asset_no: string | null;
  method_codes: string[]; status: Status; notes: string | null; calibrated_on: string | null; cal_due_on: string | null;
  cal_status: string; usable: boolean; held_by: string | null; voided_at: string | null;
}
interface Cons { id: string; product: string; manufacturer: string | null; method_codes: string[]; batch_no: string; expires_on: string | null; expiry_status: string }

export default function Equipment() {
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const canEdit = hasRole('admin', 'manager');
  const nav = useNavigate();
  const [tab, setTab] = useState<'equipment' | 'consumables'>('equipment');
  const [filter, setFilter] = useState<'all' | 'mine' | 'attention' | Status>('all');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState<null | 'equipment' | 'consumable'>(null);
  const eq = useLoad(() => supabase.from('equipment_status_now').select('*').eq('company_id', cid).is('voided_at', null).order('category').order('serial_no'), [cid]);
  const cons = useLoad(() => supabase.from('consumables_status').select('*').eq('company_id', cid).order('product').order('expires_on'), [cid]);
  const people = useLoad(() => supabase.from('company_members').select('id, full_name').eq('company_id', cid), [cid]);
  const names = new Map(((people.data ?? []) as Member[]).map((p) => [p.id, p.full_name]));

  const list = ((eq.data ?? []) as Eq[])
    .filter((e) => filter === 'all' ? e.status !== 'retired' : filter === 'mine' ? e.held_by === current!.id : filter === 'attention' ? (e.status !== 'retired' && (!e.usable || e.cal_status !== 'current')) : e.status === filter)
    .filter((e) => !q || `${e.category} ${e.make} ${e.model} ${e.serial_no} ${e.asset_no} ${names.get(e.held_by ?? '')}`.toLowerCase().includes(q.toLowerCase()));
  const clist = ((cons.data ?? []) as Cons[]).filter((c) => !q || `${c.product} ${c.manufacturer} ${c.batch_no}`.toLowerCase().includes(q.toLowerCase()));
  const attention = ((eq.data ?? []) as Eq[]).filter((e) => e.status !== 'retired' && (!e.usable || e.cal_status !== 'current')).length;

  return (
    <section>
      <PageHeader title="Equipment & consumables" sub="Only equipment that's in service and in calibration, and consumables in date, can be used on worksheets."
        actions={canEdit && (tab === 'equipment' ? <button onClick={() => setAdding('equipment')}>Add equipment</button> : <button onClick={() => setAdding('consumable')}>Add batch</button>)} />
      <div className="tabbar"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'equipment', label: <>Equipment {attention > 0 && <Badge tone="amber">{attention}</Badge>}</> }, { key: 'consumables', label: 'Consumables' }]} /></div>
      <div className="toolbar">
        <input className="search" placeholder={tab === 'equipment' ? 'Search item, serial, asset no., holder' : 'Search product or batch'} value={q} onChange={(e) => setQ(e.target.value)} />
        {tab === 'equipment' && <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          <option value="all">All in use</option><option value="mine">Assigned to me</option><option value="attention">Needs attention</option>
          {(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}</select>}
      </div>

      {tab === 'equipment' && (<>
        {!eq.loading && list.length === 0 && <Empty>{((eq.data ?? []) as Eq[]).length === 0
          ? <>No equipment yet. Choose <b>Add equipment</b> for each flaw detector, probe, yoke and block, with its calibration date.</> : 'No equipment matches.'}</Empty>}
        <table className="tbl">
          <thead><tr><th>Item</th><th>Serial / asset</th><th>Held by</th><th>Status</th><th>Calibration</th></tr></thead>
          <tbody>{list.map((e) => (
            <tr key={e.id} className="clickable" onClick={() => nav(`/equipment/${e.id}`)}>
              <td><Link to={`/equipment/${e.id}`} onClick={(ev) => ev.stopPropagation()}><strong>{e.category}</strong></Link><div className="muted small">{[e.make, e.model].filter(Boolean).join(' ')}{e.method_codes.length > 0 && ` · ${e.method_codes.join(', ')}`}</div></td>
              <td>{e.serial_no}<div className="muted small">{e.asset_no}</div></td>
              <td>{e.held_by ? names.get(e.held_by) : <span className="muted">In store</span>}</td>
              <td><Badge tone={e.status === 'in_service' ? 'ok' : e.status === 'retired' ? 'neutral' : 'bad'}>{STATUS[e.status]}</Badge></td>
              <td>{e.cal_due_on ? <ExpiryBadge date={e.cal_due_on} warnDays={30} /> : <Badge tone="bad">No calibration</Badge>}</td>
            </tr>))}</tbody>
        </table>
      </>)}

      {tab === 'consumables' && (<>
        {!cons.loading && clist.length === 0 && <Empty>No consumables yet. Add each batch you use — worksheets record the batch numbers.</Empty>}
        <table className="tbl">
          <thead><tr><th>Product</th><th>Batch</th><th>Methods</th><th>Expiry</th><th>Batch certificate</th><th></th></tr></thead>
          <tbody>{clist.map((c) => (
            <tr key={c.id} className={c.expiry_status === 'expired' ? 'voided' : ''}>
              <td><strong>{c.product}</strong><div className="muted small">{c.manufacturer}</div></td>
              <td>{c.batch_no}</td><td>{c.method_codes.join(', ')}</td>
              <td>{c.expires_on ? <ExpiryBadge date={c.expires_on} warnDays={30} /> : <span className="muted">No expiry</span>}</td>
              <td><RecordFiles table="consumables" id={c.id} canEdit={canEdit} /></td>
              <td>{canEdit && <VoidButton what="batch" label="Remove" onVoid={async (r) => { const { error } = await voidRecord('consumables', c.id, r); if (!error) cons.reload(); return friendlyError(error?.message); }} />}</td>
            </tr>))}</tbody>
        </table>
      </>)}

      {adding === 'equipment' && <EquipmentForm cid={cid} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); eq.reload(); }} />}
      {adding === 'consumable' && <ConsumableForm cid={cid} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); cons.reload(); }} />}
    </section>
  );
}

function useSave(onSaved: () => void) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (p: PromiseLike<{ error: { message: string } | null }>) => { setBusy(true); const { error } = await p; setBusy(false); if (error) setErr(friendlyError(error.message)); else onSaved(); };
  return { err, busy, run };
}

function MethodChips({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  return <div className="chips">{METHODS.map((m) => <label key={m} className="check pill"><input type="checkbox" checked={value.includes(m)} onChange={(e) => onChange(e.target.checked ? [...value, m] : value.filter((x) => x !== m))} /> {m}</label>)}</div>;
}

function EquipmentForm({ cid, item, onClose, onSaved }: { cid: string; item?: Eq; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ category: item?.category ?? 'Flaw detector', make: item?.make ?? '', model: item?.model ?? '', serial_no: item?.serial_no ?? '', asset_no: item?.asset_no ?? '', method_codes: item?.method_codes ?? [], notes: item?.notes ?? '' });
  const [cal, setCal] = useState({ calibrated_on: '', due_on: '', provider: '', cert_number: '' });
  const s = useSave(onSaved);
  async function save() {
    const row = { ...f, make: f.make || null, model: f.model || null, asset_no: f.asset_no || null, notes: f.notes || null, serial_no: f.serial_no.trim() };
    if (item) return s.run(supabase.from('equipment').update(row).eq('id', item.id));
    const { data, error } = await supabase.from('equipment').insert({ ...row, company_id: cid }).select('id').single();
    if (error || !cal.calibrated_on) return s.run(Promise.resolve({ error }));
    return s.run(supabase.from('calibrations').insert({ company_id: cid, equipment_id: (data as { id: string }).id, calibrated_on: cal.calibrated_on, due_on: cal.due_on || addMonths(cal.calibrated_on, 12), provider: cal.provider || null, cert_number: cal.cert_number || null }));
  }
  return (
    <Modal title={item ? 'Edit equipment' : 'Add equipment'} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={s.busy || !f.serial_no.trim()} onClick={save}>Save</button></>}>
      <div className="grid2">
        <Field label="Type"><input list="eq-cats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /><datalist id="eq-cats">{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</datalist></Field>
        <Field label="Serial no."><input autoFocus value={f.serial_no} onChange={(e) => setF({ ...f, serial_no: e.target.value })} /></Field>
        <Field label="Make"><input value={f.make} onChange={(e) => setF({ ...f, make: e.target.value })} /></Field>
        <Field label="Model"><input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></Field>
        <Field label="Asset no."><input value={f.asset_no} onChange={(e) => setF({ ...f, asset_no: e.target.value })} /></Field>
      </div>
      <Field label="Used for"><MethodChips value={f.method_codes} onChange={(v) => setF({ ...f, method_codes: v })} /></Field>
      {!item && (
        <fieldset className="fs"><legend>Current calibration (optional)</legend>
          <div className="grid2">
            <Field label="Calibrated on"><input type="date" value={cal.calibrated_on} onChange={(e) => setCal({ ...cal, calibrated_on: e.target.value, due_on: cal.due_on || addMonths(e.target.value, 12) })} /></Field>
            <Field label="Due" hint="Defaults to 12 months"><input type="date" value={cal.due_on} onChange={(e) => setCal({ ...cal, due_on: e.target.value })} /></Field>
            <Field label="Calibrated by"><input value={cal.provider} onChange={(e) => setCal({ ...cal, provider: e.target.value })} /></Field>
            <Field label="Certificate no."><input value={cal.cert_number} onChange={(e) => setCal({ ...cal, cert_number: e.target.value })} /></Field>
          </div>
        </fieldset>
      )}
      <Field label="Notes"><textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <ErrorNote msg={s.err} />
    </Modal>
  );
}

function ConsumableForm({ cid, onClose, onSaved }: { cid: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ product: '', manufacturer: '', method_codes: [] as string[], batch_no: '', expires_on: '' });
  const s = useSave(onSaved);
  return (
    <Modal title="Add consumable batch" onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={s.busy || !f.product.trim() || !f.batch_no.trim()}
        onClick={() => s.run(supabase.from('consumables').insert({ company_id: cid, ...f, product: f.product.trim(), batch_no: f.batch_no.trim(), manufacturer: f.manufacturer || null, expires_on: f.expires_on || null }))}>Save</button></>}>
      <div className="grid2">
        <Field label="Product"><input autoFocus value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} placeholder="e.g. Non-aqueous developer" /></Field>
        <Field label="Manufacturer"><input value={f.manufacturer} onChange={(e) => setF({ ...f, manufacturer: e.target.value })} /></Field>
        <Field label="Batch no."><input value={f.batch_no} onChange={(e) => setF({ ...f, batch_no: e.target.value })} /></Field>
        <Field label="Expiry"><input type="date" value={f.expires_on} onChange={(e) => setF({ ...f, expires_on: e.target.value })} /></Field>
      </div>
      <Field label="Used for"><MethodChips value={f.method_codes} onChange={(v) => setF({ ...f, method_codes: v })} /></Field>
      <ErrorNote msg={s.err} />
    </Modal>
  );
}

interface Cal { id: string; calibrated_on: string; due_on: string; provider: string | null; cert_number: string | null; voided_at: string | null; void_reason: string | null }
interface Assign { id: string; member_id: string; assigned_from: string; assigned_to: string | null; member: { full_name: string } | null }
interface Hist { id: number; at: string; user_name: string | null; reason: string | null; old_row: { status?: string } | null; new_row: { status?: string }; changed_fields: string[] | null }

export function EquipmentDetail() {
  const { id } = useParams();
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const canEdit = hasRole('admin', 'manager');
  const [modal, setModal] = useState<null | 'edit' | 'cal' | 'status' | 'assign'>(null);
  const [showVoid, setShowVoid] = useState(false);
  const eq = useLoad(() => supabase.from('equipment_status_now').select('*').eq('id', id!).maybeSingle(), [id]);
  const cals = useLoad(() => supabase.from('calibrations').select('*').eq('equipment_id', id!).order('calibrated_on', { ascending: false }), [id]);
  const assigns = useLoad(() => supabase.from('equipment_assignments').select('id, member_id, assigned_from, assigned_to, member:company_members!member_id(full_name)').eq('equipment_id', id!).is('voided_at', null).order('assigned_from', { ascending: false }), [id]);
  const hist = useLoad(() => supabase.from('audit_entries').select('id, at, user_name, reason, old_row, new_row, changed_fields').eq('record_id', id!).eq('table_name', 'equipment').order('id', { ascending: false }), [id]);
  const e = eq.data as Eq | null;
  if (eq.loading && !e) return <p className="muted">Loading…</p>;
  if (!e) return <Empty>Equipment not found. <Link to="/equipment">Back</Link></Empty>;
  const reload = () => { eq.reload(); cals.reload(); assigns.reload(); hist.reload(); setModal(null); };
  const holder = ((assigns.data ?? []) as Assign[]).find((a) => !a.assigned_to);
  const statusChanges = ((hist.data ?? []) as Hist[]).filter((h) => (h.changed_fields ?? []).includes('status'));

  return (
    <section>
      <p className="crumbs"><Link to="/equipment">Equipment</Link> ›</p>
      <PageHeader title={`${e.category} — S/N ${e.serial_no}`}
        sub={<>{[e.make, e.model, e.asset_no && `Asset ${e.asset_no}`].filter(Boolean).join(' · ')} <Badge tone={e.status === 'in_service' ? 'ok' : e.status === 'retired' ? 'neutral' : 'bad'}>{STATUS[e.status]}</Badge> {e.usable ? <Badge tone="ok">Usable on worksheets</Badge> : <Badge tone="bad">Can't be used on worksheets</Badge>}</>}
        actions={canEdit && <><button className="ghost" onClick={() => setModal('edit')}>Edit</button><button className="ghost" onClick={() => setModal('status')}>Change status…</button></>} />

      <div className="grid2">
        <div className="card">
          <div className="pagehead"><h3>Calibration</h3>{canEdit && <button className="ghost small" onClick={() => setModal('cal')}>+ Record calibration</button>}</div>
          {e.cal_due_on ? <p>Due <ExpiryBadge date={e.cal_due_on} warnDays={30} /></p> : <p className="warn">No calibration on record — it can't be used until one is entered.</p>}
          <label className="check small"><input type="checkbox" checked={showVoid} onChange={(ev) => setShowVoid(ev.target.checked)} /> Show voided</label>
          <table className="tbl"><thead><tr><th>Calibrated</th><th>Due</th><th>By / cert</th><th>Certificate</th><th></th></tr></thead>
            <tbody>{((cals.data ?? []) as Cal[]).filter((c) => showVoid || !c.voided_at).map((c) => (
              <tr key={c.id} className={c.voided_at ? 'voided' : ''}><td>{fmtDate(c.calibrated_on)}</td><td>{fmtDate(c.due_on)}</td><td>{c.provider}<div className="muted small">{c.cert_number}</div></td>
                <td><RecordFiles table="calibrations" id={c.id} canEdit={canEdit && !c.voided_at} /></td>
                <td>{c.voided_at ? <Badge>Void: {c.void_reason}</Badge> : canEdit && <VoidButton what="calibration record" onVoid={async (r) => { const { error } = await voidRecord('calibrations', c.id, r); if (!error) reload(); return friendlyError(error?.message); }} />}</td></tr>))}</tbody></table>
        </div>
        <div className="card">
          <div className="pagehead"><h3>Held by</h3>{canEdit && e.status !== 'retired' && <button className="ghost small" onClick={() => setModal('assign')}>{holder ? 'Reassign / return…' : 'Assign…'}</button>}</div>
          <p>{holder ? <><strong>{holder.member?.full_name}</strong> since {fmtDate(holder.assigned_from)}</> : <span className="muted">In store</span>}</p>
          <h4>History</h4>
          <ul className="plain">{((assigns.data ?? []) as Assign[]).map((a) => (
            <li key={a.id} className="line small"><span>{a.member?.full_name}</span><span className="muted">{fmtDate(a.assigned_from)} → {a.assigned_to ? fmtDate(a.assigned_to) : 'now'}</span></li>))}</ul>
        </div>
      </div>

      {statusChanges.length > 0 && (
        <div className="card"><h3>Status changes</h3>
          <ul className="history">{statusChanges.map((h) => (
            <li key={h.id}><span className="muted small">{fmtDate(h.at)}</span> <strong>{h.user_name}</strong> {STATUS[h.old_row?.status as Status] ?? h.old_row?.status} → <strong>{STATUS[h.new_row.status as Status]}</strong>{h.reason && <span className="muted"> — {h.reason}</span>}</li>))}</ul>
        </div>
      )}
      {e.notes && <p className="card pre">{e.notes}</p>}

      {modal === 'edit' && <EquipmentForm cid={cid} item={e} onClose={() => setModal(null)} onSaved={reload} />}
      {modal === 'cal' && <CalForm cid={cid} equipmentId={e.id} onClose={() => setModal(null)} onSaved={reload} />}
      {modal === 'status' && <StatusForm e={e} onClose={() => setModal(null)} onSaved={reload} />}
      {modal === 'assign' && <AssignForm cid={cid} e={e} holder={holder?.member_id ?? null} onClose={() => setModal(null)} onSaved={reload} />}
    </section>
  );
}

function CalForm({ cid, equipmentId, onClose, onSaved }: { cid: string; equipmentId: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ calibrated_on: today(), due_on: addMonths(today(), 12), provider: '', cert_number: '' });
  const s = useSave(onSaved);
  return (
    <Modal title="Record calibration" onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={s.busy || !f.calibrated_on || !f.due_on || !f.cert_number.trim()}
        onClick={() => s.run(supabase.from('calibrations').insert({ company_id: cid, equipment_id: equipmentId, ...f, provider: f.provider || null }))}>Save</button></>}>
      <div className="grid2">
        <Field label="Calibrated on"><input type="date" value={f.calibrated_on} onChange={(e) => setF({ ...f, calibrated_on: e.target.value, due_on: addMonths(e.target.value, 12) })} /></Field>
        <Field label="Due" hint="Defaults to 12 months"><input type="date" value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} /></Field>
        <Field label="Calibrated by"><input value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })} placeholder="Lab / provider" /></Field>
        <Field label="Certificate no."><input value={f.cert_number} onChange={(e) => setF({ ...f, cert_number: e.target.value })} /></Field>
      </div>
      <p className="muted small">Certificate scans can be attached once file storage is connected (Supabase).</p>
      <ErrorNote msg={s.err} />
    </Modal>
  );
}

function StatusForm({ e, onClose, onSaved }: { e: Eq; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState<Status>(e.status === 'in_service' ? 'quarantined' : 'in_service');
  const [reason, setReason] = useState('');
  const s = useSave(onSaved);
  return (
    <Modal title="Change status" onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={s.busy || !reason.trim() || status === e.status}
        onClick={() => s.run(supabase.rpc('set_equipment_status', { p_equipment: e.id, p_status: status, p_reason: reason }))}>Save</button></>}>
      <Field label="New status"><select value={status} onChange={(ev) => setStatus(ev.target.value as Status)}>
        {(Object.keys(STATUS) as Status[]).map((k) => <option key={k} value={k} disabled={k === e.status}>{STATUS[k]}</option>)}</select></Field>
      <Field label="Reason"><input autoFocus value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder={status === 'quarantined' ? 'e.g. Damaged cable — failed daily check' : 'e.g. Repaired and checked against reference block'} /></Field>
      {status !== 'in_service' && <p className="muted small">It can't be added to worksheets until it's back in service.</p>}
      <ErrorNote msg={s.err} />
    </Modal>
  );
}

function AssignForm({ cid, e, holder, onClose, onSaved }: { cid: string; e: Eq; holder: string | null; onClose: () => void; onSaved: () => void }) {
  const people = useLoad(() => supabase.from('company_members').select('id, full_name, is_technician').eq('company_id', cid).eq('active', true).order('full_name'), [cid]);
  const [member, setMember] = useState('');
  const s = useSave(onSaved);
  return (
    <Modal title={`Assign ${e.category} S/N ${e.serial_no}`} onClose={onClose}
      footer={<>{holder && <button className="ghost" onClick={() => s.run(supabase.rpc('assign_equipment', { p_equipment: e.id, p_member: null }))}>Return to store</button>}
        <button className="ghost" onClick={onClose}>Cancel</button><button disabled={!member || s.busy} onClick={() => s.run(supabase.rpc('assign_equipment', { p_equipment: e.id, p_member: member }))}>Assign</button></>}>
      <Field label="Technician"><select value={member} onChange={(ev) => setMember(ev.target.value)}>
        <option value="">Choose…</option>{((people.data ?? []) as Member[]).filter((p) => p.is_technician && p.id !== holder).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
      <p className="muted small">Assigned kit is listed first when that technician adds equipment to a worksheet.</p>
      <ErrorNote msg={s.err} />
    </Modal>
  );
}
