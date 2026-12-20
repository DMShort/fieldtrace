import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord, ROLE_LABELS, type Member, type Client } from '../lib/data';
import { addMonths, fmtDate, today } from '../lib/format';
import { Badge, Empty, ErrorNote, ExpiryBadge, Field, Modal, PageHeader, RoleChips, Tabs, VoidButton } from '../components/ui';
import { AuthChip, type Auth } from './People';
import ReportPermissions from './ReportPermissions';
import { RecordFiles } from '../components/Attachments';
import { inviteLinkLabel, inviteMessage, isLocalApp, sendInvite } from '../lib/invite';

type Tab = 'quals' | 'vocs' | 'eyes' | 'holds';

interface Qual { id: string; scheme: string; method_code: string; level: number; sector: string | null; cert_number: string | null; issued_on: string | null; expires_on: string | null; voided_at: string | null; void_reason: string | null; }
interface Voc { id: string; method_code: string; client_id: string | null; procedure_ref: string | null; assessed_by: string; assessed_on: string; expires_on: string | null; voided_at: string | null; void_reason: string | null; client?: { name: string } | null; }
interface Eye { id: string; tested_on: string; expires_on: string; near_vision_pass: boolean; near_vision_detail: string | null; colour_vision_pass: boolean | null; examiner: string; voided_at: string | null; void_reason: string | null; }
interface Override { id: string; method_code: string | null; action: string; reason: string; effective_from: string; effective_to: string | null; voided_at: string | null; created_at: string; }

export default function Person() {
  const { id } = useParams();
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const canEdit = hasRole('admin', 'manager');
  const [tab, setTab] = useState<Tab>('quals');
  const [showVoid, setShowVoid] = useState(false);
  const [modal, setModal] = useState<null | 'qual' | 'voc' | 'eye' | 'suspend' | 'edit'>(null);

  const member = useLoad(() => supabase.from('company_members').select('*').eq('id', id!).maybeSingle(), [id]);
  const auths = useLoad(() => supabase.from('technician_authorisations').select('*').eq('member_id', id!), [id]);
  const quals = useLoad(() => supabase.from('qualifications').select('*').eq('member_id', id!).order('method_code'), [id]);
  const vocs = useLoad(() => supabase.from('vocs').select('*, client:clients(name)').eq('member_id', id!).order('assessed_on', { ascending: false }), [id]);
  const eyes = useLoad(() => supabase.from('eye_tests').select('*').eq('member_id', id!).order('tested_on', { ascending: false }), [id]);
  const holds = useLoad(() => supabase.from('authorisation_overrides').select('*').eq('member_id', id!).order('created_at', { ascending: false }), [id]);
  const reloadAll = () => { auths.reload(); quals.reload(); vocs.reload(); eyes.reload(); holds.reload(); member.reload(); };

  const m = member.data as Member | null;
  if (member.loading && !m) return <p className="muted">Loading…</p>;
  if (!m) return <Empty>Person not found. <Link to="/people">Back to technicians</Link></Empty>;

  const vis = <T extends { voided_at: string | null }>(rows: T[] | null) => (rows ?? []).filter((r) => showVoid || !r.voided_at);
  const doVoid = (table: string) => async (rid: string, reason: string) => {
    const { error } = await voidRecord(table, rid, reason);
    if (!error) reloadAll();
    return friendlyError(error?.message);
  };

  const a = (auths.data ?? []) as Auth[];
  const activeHolds = ((holds.data ?? []) as Override[]).filter((h) => !h.voided_at && h.action === 'suspend' && (!h.effective_to || h.effective_to >= today()));

  return (
    <section>
      <p className="crumbs"><Link to="/people">Technicians</Link> ›</p>
      <PageHeader title={m.full_name}
        sub={<>{m.invite_email}{m.employee_no && ` · ${m.employee_no}`}{m.phone && ` · ${m.phone}`} <RoleChips roles={m.roles} /> {!m.active && <Badge tone="bad">Inactive</Badge>}</>}
        actions={canEdit && <><button className="ghost" onClick={() => setModal('edit')}>Edit</button><button className="ghost" onClick={() => setModal('suspend')}>Suspend…</button></>} />

      <InviteStatus m={m} canEdit={canEdit} onChange={reloadAll} />

      <div className="card">
        <h3>Can sign for today</h3>
        {a.length ? <div className="chips">{a.sort((x, y) => x.method_code.localeCompare(y.method_code)).map((x) => <AuthChip key={x.method_code} a={x} />)}</div>
          : <p className="muted">No qualifications recorded.</p>}
        {activeHolds.map((h) => (
          <p key={h.id} className="warn small">Suspended{h.method_code ? ` for ${h.method_code}` : ' for all methods'} from {fmtDate(h.effective_from)}{h.effective_to && ` to ${fmtDate(h.effective_to)}`}: {h.reason}
            {canEdit && <> · <VoidButton what="suspension" label="Lift" onVoid={(r) => doVoid('authorisation_overrides')(h.id, r)} /></>}</p>
        ))}
      </div>

      <ReportPermissions m={m} auths={a} onChange={reloadAll} />

      <div className="tabbar">
        <Tabs<Tab> value={tab} onChange={setTab} tabs={[
          { key: 'quals', label: 'Qualifications' }, { key: 'vocs', label: 'VoCs' }, { key: 'eyes', label: 'Eye tests' }, { key: 'holds', label: 'Suspensions' },
        ]} />
        <label className="check small"><input type="checkbox" checked={showVoid} onChange={(e) => setShowVoid(e.target.checked)} /> Show voided</label>
      </div>

      {tab === 'quals' && (
        <>
          {canEdit && <button className="ghost" onClick={() => setModal('qual')}>+ Add qualification</button>}
          {vis(quals.data as Qual[]).length === 0 && <Empty>No qualifications.</Empty>}
          <table className="tbl">
            <thead><tr><th>Method</th><th>Level</th><th>Scheme / sector</th><th>Cert no.</th><th>Issued</th><th>Expiry</th><th>Certificate</th><th></th></tr></thead>
            <tbody>{vis(quals.data as Qual[]).map((q) => (
              <tr key={q.id} className={q.voided_at ? 'voided' : ''}>
                <td><strong>{q.method_code}</strong></td><td>{q.level}</td><td>{q.scheme}{q.sector && <div className="muted small">{q.sector}</div>}</td>
                <td>{q.cert_number ?? '—'}</td><td>{fmtDate(q.issued_on)}</td>
                <td>{q.voided_at ? <Badge>Void: {q.void_reason}</Badge> : <ExpiryBadge date={q.expires_on} />}</td>
                <td><RecordFiles table="qualifications" id={q.id} canEdit={canEdit && !q.voided_at} /></td>
                <td>{canEdit && !q.voided_at && <VoidButton what="qualification" onVoid={(r) => doVoid('qualifications')(q.id, r)} />}</td>
              </tr>))}</tbody>
          </table>
        </>
      )}

      {tab === 'vocs' && (
        <>
          {canEdit && <button className="ghost" onClick={() => setModal('voc')}>+ Add VoC</button>}
          {vis(vocs.data as Voc[]).length === 0 && <Empty>No VoCs. Clients marked "VoC required" need one before this person can sign reports for them.</Empty>}
          <table className="tbl">
            <thead><tr><th>Method</th><th>Client</th><th>Procedure</th><th>Assessed</th><th>Expiry</th><th>Evidence</th><th></th></tr></thead>
            <tbody>{vis(vocs.data as Voc[]).map((v) => (
              <tr key={v.id} className={v.voided_at ? 'voided' : ''}>
                <td><strong>{v.method_code}</strong></td><td>{v.client?.name ?? 'Any'}</td><td>{v.procedure_ref ?? '—'}</td>
                <td>{fmtDate(v.assessed_on)}<div className="muted small">{v.assessed_by}</div></td>
                <td>{v.voided_at ? <Badge>Void: {v.void_reason}</Badge> : <ExpiryBadge date={v.expires_on} />}</td>
                <td><RecordFiles table="vocs" id={v.id} canEdit={canEdit && !v.voided_at} /></td>
                <td>{canEdit && !v.voided_at && <VoidButton what="VoC" onVoid={(r) => doVoid('vocs')(v.id, r)} />}</td>
              </tr>))}</tbody>
          </table>
        </>
      )}

      {tab === 'eyes' && (
        <>
          {canEdit && <button className="ghost" onClick={() => setModal('eye')}>+ Add eye test</button>}
          {vis(eyes.data as Eye[]).length === 0 && <Empty>No eye tests recorded. A current near-vision test is needed to sign any report.</Empty>}
          <table className="tbl">
            <thead><tr><th>Tested</th><th>Near vision</th><th>Colour</th><th>Examiner</th><th>Expiry</th><th>Certificate</th><th></th></tr></thead>
            <tbody>{vis(eyes.data as Eye[]).map((e) => (
              <tr key={e.id} className={e.voided_at ? 'voided' : ''}>
                <td>{fmtDate(e.tested_on)}</td>
                <td>{e.near_vision_pass ? <Badge tone="ok">Pass</Badge> : <Badge tone="bad">Fail</Badge>}<div className="muted small">{e.near_vision_detail}</div></td>
                <td>{e.colour_vision_pass == null ? '—' : e.colour_vision_pass ? 'Pass' : 'Fail'}</td><td>{e.examiner}</td>
                <td>{e.voided_at ? <Badge>Void: {e.void_reason}</Badge> : <ExpiryBadge date={e.expires_on} warnDays={30} />}</td>
                <td><RecordFiles table="eye_tests" id={e.id} canEdit={canEdit && !e.voided_at} /></td>
                <td>{canEdit && !e.voided_at && <VoidButton what="eye test" onVoid={(r) => doVoid('eye_tests')(e.id, r)} />}</td>
              </tr>))}</tbody>
          </table>
        </>
      )}

      {tab === 'holds' && (
        <>
          {vis(holds.data as Override[]).length === 0 && <Empty>No suspensions on record.</Empty>}
          <table className="tbl">
            <thead><tr><th>Recorded</th><th>Method</th><th>From</th><th>To</th><th>Reason</th><th></th></tr></thead>
            <tbody>{vis(holds.data as Override[]).map((h) => (
              <tr key={h.id} className={h.voided_at ? 'voided' : ''}>
                <td>{fmtDate(h.created_at)}</td><td>{h.method_code ?? 'All'}</td><td>{fmtDate(h.effective_from)}</td><td>{fmtDate(h.effective_to)}</td><td>{h.reason}</td>
                <td>{h.voided_at ? <Badge>Lifted</Badge> : null}</td>
              </tr>))}</tbody>
          </table>
        </>
      )}

      {modal === 'qual' && <QualForm cid={cid} memberId={m.id} onClose={() => setModal(null)} onSaved={() => { setModal(null); reloadAll(); }} />}
      {modal === 'voc' && <VocForm cid={cid} memberId={m.id} onClose={() => setModal(null)} onSaved={() => { setModal(null); reloadAll(); }} />}
      {modal === 'eye' && <EyeForm cid={cid} memberId={m.id} onClose={() => setModal(null)} onSaved={() => { setModal(null); reloadAll(); }} />}
      {modal === 'suspend' && <SuspendForm cid={cid} memberId={m.id} onClose={() => setModal(null)} onSaved={() => { setModal(null); reloadAll(); }} />}
      {modal === 'edit' && <EditPerson m={m} onClose={() => setModal(null)} onSaved={() => { setModal(null); reloadAll(); }} />}
    </section>
  );
}

function useMethods() {
  return useLoad(() => supabase.from('ndt_methods').select('code, name').order('code'), []);
}

function FormModal({ title, onClose, busy, disabled, onSave, err, children }: { title: string; onClose: () => void; busy: boolean; disabled?: boolean; onSave: () => void; err: string | null; children: React.ReactNode }) {
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={busy || disabled} onClick={onSave}>Save</button></>}>
      {children}<ErrorNote msg={err} />
    </Modal>
  );
}

function useSaver(onSaved: () => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (p: PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true); const { error } = await p; setBusy(false);
    if (error) setErr(friendlyError(error.message)); else onSaved();
  };
  return { busy, err, run };
}

function QualForm({ cid, memberId, onClose, onSaved }: { cid: string; memberId: string; onClose: () => void; onSaved: () => void }) {
  const methods = useMethods();
  const s = useSaver(onSaved);
  const [f, setF] = useState({ scheme: 'ISO 9712 (AINDT)', method_code: 'UT', level: '2', sector: '', cert_number: '', issued_on: '', expires_on: '' });
  return (
    <FormModal title="Add qualification" onClose={onClose} busy={s.busy} err={s.err} disabled={!f.expires_on}
      onSave={() => s.run(supabase.from('qualifications').insert({ company_id: cid, member_id: memberId, ...f, level: Number(f.level), sector: f.sector || null, cert_number: f.cert_number || null, issued_on: f.issued_on || null }))}>
      <div className="grid2">
        <Field label="Scheme"><input list="schemes" value={f.scheme} onChange={(e) => setF({ ...f, scheme: e.target.value })} />
          <datalist id="schemes"><option>ISO 9712 (AINDT)</option><option>PCN</option><option>ASNT SNT-TC-1A</option><option>CSWIP</option><option>AWS CWI</option></datalist></Field>
        <Field label="Method"><select value={f.method_code} onChange={(e) => setF({ ...f, method_code: e.target.value })}>
          {((methods.data ?? []) as { code: string; name: string }[]).map((x) => <option key={x.code} value={x.code}>{x.code} — {x.name}</option>)}</select></Field>
        <Field label="Level"><select value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })}><option>1</option><option>2</option><option>3</option></select></Field>
        <Field label="Sector"><input value={f.sector} onChange={(e) => setF({ ...f, sector: e.target.value })} placeholder="e.g. Welds, Multi-sector" /></Field>
        <Field label="Certificate no."><input value={f.cert_number} onChange={(e) => setF({ ...f, cert_number: e.target.value })} /></Field>
        <Field label="Issued"><input type="date" value={f.issued_on} onChange={(e) => setF({ ...f, issued_on: e.target.value })} /></Field>
        <Field label="Expires"><input type="date" value={f.expires_on} onChange={(e) => setF({ ...f, expires_on: e.target.value })} /></Field>
      </div>
    </FormModal>
  );
}

function VocForm({ cid, memberId, onClose, onSaved }: { cid: string; memberId: string; onClose: () => void; onSaved: () => void }) {
  const methods = useMethods();
  const clients = useLoad(() => supabase.from('clients').select('id, name').eq('company_id', cid).is('voided_at', null).order('name'), [cid]);
  const s = useSaver(onSaved);
  const [f, setF] = useState({ method_code: 'UT', client_id: '', procedure_ref: '', assessed_by: '', assessed_on: today(), expires_on: addMonths(today(), 24) });
  const procs = useLoad(() => supabase.from('procedures').select('number, client_id').eq('company_id', cid).eq('method_code', f.method_code).in('status', ['approved', 'draft']).is('voided_at', null), [cid, f.method_code]);
  const procNums = [...new Set(((procs.data ?? []) as { number: string; client_id: string | null }[]).filter((x) => !f.client_id || !x.client_id || x.client_id === f.client_id).map((x) => x.number))];
  return (
    <FormModal title="Add VoC" onClose={onClose} busy={s.busy} err={s.err} disabled={!f.assessed_by}
      onSave={() => s.run(supabase.from('vocs').insert({ company_id: cid, member_id: memberId, ...f, client_id: f.client_id || null, procedure_ref: f.procedure_ref || null, expires_on: f.expires_on || null }))}>
      <div className="grid2">
        <Field label="Method"><select value={f.method_code} onChange={(e) => setF({ ...f, method_code: e.target.value })}>
          {((methods.data ?? []) as { code: string }[]).map((x) => <option key={x.code}>{x.code}</option>)}</select></Field>
        <Field label="Client"><select value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value })}>
          <option value="">Any client</option>{((clients.data ?? []) as Client[]).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Procedure" hint="Procedure number only (no revision). Leave blank if the VoC covers every procedure for this method at the client."><input value={f.procedure_ref} list="voc-procs" onChange={(e) => setF({ ...f, procedure_ref: e.target.value.toUpperCase() })} placeholder="e.g. WA-UT-004" />
          <datalist id="voc-procs">{procNums.map((n) => <option key={n} value={n} />)}</datalist></Field>
        <Field label="Assessed by"><input value={f.assessed_by} onChange={(e) => setF({ ...f, assessed_by: e.target.value })} placeholder="Name / organisation" /></Field>
        <Field label="Assessed on"><input type="date" value={f.assessed_on} onChange={(e) => setF({ ...f, assessed_on: e.target.value })} /></Field>
        <Field label="Expires" hint="Leave blank if it doesn't expire"><input type="date" value={f.expires_on} onChange={(e) => setF({ ...f, expires_on: e.target.value })} /></Field>
      </div>
    </FormModal>
  );
}

function EyeForm({ cid, memberId, onClose, onSaved }: { cid: string; memberId: string; onClose: () => void; onSaved: () => void }) {
  const s = useSaver(onSaved);
  const [f, setF] = useState({ tested_on: today(), expires_on: addMonths(today(), 12), near_vision_pass: true, near_vision_detail: 'Jaeger J1 at not less than 30 cm', colour_vision_pass: true, colour_vision_detail: '', examiner: '' });
  return (
    <FormModal title="Add eye test" onClose={onClose} busy={s.busy} err={s.err} disabled={!f.examiner}
      onSave={() => s.run(supabase.from('eye_tests').insert({ company_id: cid, member_id: memberId, ...f, colour_vision_detail: f.colour_vision_detail || null }))}>
      <div className="grid2">
        <Field label="Tested on"><input type="date" value={f.tested_on} onChange={(e) => setF({ ...f, tested_on: e.target.value, expires_on: addMonths(e.target.value, 12) })} /></Field>
        <Field label="Expires" hint="Defaults to 12 months"><input type="date" value={f.expires_on} onChange={(e) => setF({ ...f, expires_on: e.target.value })} /></Field>
        <Field label="Near vision"><select value={f.near_vision_pass ? 'y' : 'n'} onChange={(e) => setF({ ...f, near_vision_pass: e.target.value === 'y' })}><option value="y">Pass</option><option value="n">Fail</option></select></Field>
        <Field label="Near vision detail"><input value={f.near_vision_detail} onChange={(e) => setF({ ...f, near_vision_detail: e.target.value })} /></Field>
        <Field label="Colour vision"><select value={f.colour_vision_pass ? 'y' : 'n'} onChange={(e) => setF({ ...f, colour_vision_pass: e.target.value === 'y' })}><option value="y">Pass</option><option value="n">Fail</option></select></Field>
        <Field label="Examiner"><input value={f.examiner} onChange={(e) => setF({ ...f, examiner: e.target.value })} placeholder="Optometrist / practice" /></Field>
      </div>
    </FormModal>
  );
}

function SuspendForm({ cid, memberId, onClose, onSaved }: { cid: string; memberId: string; onClose: () => void; onSaved: () => void }) {
  const methods = useMethods();
  const { current } = useSession();
  const s = useSaver(onSaved);
  const [f, setF] = useState({ method_code: '', reason: '', effective_from: today(), effective_to: '' });
  return (
    <FormModal title="Suspend authorisation" onClose={onClose} busy={s.busy} err={s.err} disabled={!f.reason.trim()}
      onSave={() => s.run(supabase.from('authorisation_overrides').insert({ company_id: cid, member_id: memberId, action: 'suspend', method_code: f.method_code || null, reason: f.reason.trim(), effective_from: f.effective_from, effective_to: f.effective_to || null, set_by: current!.id }))}>
      <p className="muted">They won't be able to sign reports for this method until the suspension ends or is lifted.</p>
      <div className="grid2">
        <Field label="Method"><select value={f.method_code} onChange={(e) => setF({ ...f, method_code: e.target.value })}>
          <option value="">All methods</option>{((methods.data ?? []) as { code: string }[]).map((x) => <option key={x.code}>{x.code}</option>)}</select></Field>
        <Field label="From"><input type="date" value={f.effective_from} onChange={(e) => setF({ ...f, effective_from: e.target.value })} /></Field>
        <Field label="Until" hint="Blank = until lifted"><input type="date" value={f.effective_to} onChange={(e) => setF({ ...f, effective_to: e.target.value })} /></Field>
      </div>
      <Field label="Reason"><input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="e.g. Pending retraining after audit finding" /></Field>
    </FormModal>
  );
}

function EditPerson({ m, onClose, onSaved }: { m: Member; onClose: () => void; onSaved: () => void }) {
  const s = useSaver(onSaved);
  const [f, setF] = useState({ full_name: m.full_name, employee_no: m.employee_no ?? '', phone: m.phone ?? '', roles: m.roles, is_technician: m.is_technician, active: m.active });
  const toggle = (r: string) => setF((x) => ({ ...x, roles: x.roles.includes(r) ? x.roles.filter((y) => y !== r) : [...x.roles, r] }));
  return (
    <FormModal title={`Edit ${m.full_name}`} onClose={onClose} busy={s.busy} err={s.err} disabled={!f.roles.length}
      onSave={() => s.run(supabase.from('company_members').update({ ...f, employee_no: f.employee_no || null, phone: f.phone || null }).eq('id', m.id))}>
      <div className="grid2">
        <Field label="Full name"><input value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
        <Field label="Employee no."><input value={f.employee_no} onChange={(e) => setF({ ...f, employee_no: e.target.value })} /></Field>
        <Field label="Phone"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      </div>
      <Field label="Roles"><div className="chips">{Object.entries(ROLE_LABELS).map(([k, l]) => (
        <label key={k} className="check pill"><input type="checkbox" checked={f.roles.includes(k)} onChange={() => toggle(k)} /> {l}</label>))}</div></Field>
      <label className="check"><input type="checkbox" checked={f.is_technician} onChange={(e) => setF({ ...f, is_technician: e.target.checked })} /> Does inspection work</label>
      <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active (can sign in)</label>
    </FormModal>
  );
}

function InviteStatus({ m, canEdit, onChange }: { m: Member; canEdit: boolean; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; link?: string; bad?: boolean } | null>(null);
  const local = isLocalApp();
  // Windows app: a manager can give someone who has forgotten their password a new set-password link.
  if (m.user_id && !(local && canEdit && m.active)) return null;
  async function go() {
    setBusy(true); setMsg(null);
    try { const r = await sendInvite(m.id, false, !!m.user_id); setMsg({ text: inviteMessage(r, m.invite_email), link: r.dev_link }); onChange(); }
    catch (e) { setMsg({ text: (e as Error).message, bad: true }); }
    setBusy(false);
  }
  const label = local ? (busy ? 'Preparing…' : 'Set-password link') : busy ? 'Sending…' : m.invited_at ? 'Resend invite' : 'Send invite';
  return (
    <div className="card invite-status">
      {m.user_id
        ? <p><strong>Forgotten password?</strong> Make a link that lets {m.full_name} choose a new one. It's recorded in the audit trail.
            {' '}<button className="ghost small" disabled={busy} onClick={go}>{label}</button></p>
        : <p><strong>Not signed in yet.</strong> {m.invited_at ? <>{local ? 'Link made' : 'Invite sent'} {fmtDate(m.invited_at)}{(m.invite_count ?? 0) > 1 && ` (${m.invite_count} times)`}.</> : local ? 'No set-password link made yet.' : 'No invite sent.'}
            {canEdit && <> <button className="ghost small" disabled={busy} onClick={go}>{label}</button></>}</p>}
      {msg && <p className={msg.bad ? 'warn small' : 'okline small'}>{msg.text}{msg.link && <> <a href={msg.link}>{inviteLinkLabel()}</a></>}</p>}
    </div>
  );
}
