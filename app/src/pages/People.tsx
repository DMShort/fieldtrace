import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, ROLE_LABELS, type Member } from '../lib/data';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader, RoleChips } from '../components/ui';
import { ReviewLevelSetting } from './ReportPermissions';
import { inviteLinkLabel, inviteMessage, isLocalApp, sendInvite } from '../lib/invite';

export interface Auth {
  member_id: string; full_name: string; method_code: string; level: number;
  qualification_status: 'current' | 'expiring' | 'expired';
  qualification_expires_on: string | null; eye_test_ok: boolean; eye_test_expires_on: string | null;
  suspended: boolean; authorised: boolean;
}

export function AuthChip({ a }: { a: Auth }) {
  const tone = !a.authorised ? 'bad' : a.qualification_status === 'expiring' ? 'amber' : 'ok';
  const why = !a.authorised
    ? a.suspended ? 'Suspended' : a.qualification_status === 'expired' ? 'Certificate expired' : !a.eye_test_ok ? 'Eye test not current' : 'Not authorised'
    : a.qualification_status === 'expiring' ? 'Certificate expiring soon' : 'Authorised';
  return <Badge tone={tone} title={why}><span className={a.authorised ? '' : 'strike'}>{a.method_code} L{a.level}</span></Badge>;
}

export default function People() {
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const members = useLoad(() => supabase.from('company_members').select('*').eq('company_id', cid).order('full_name'), [cid]);
  const auths = useLoad(() => supabase.from('technician_authorisations').select('*').eq('company_id', cid), [cid]);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<{ msg: string; link?: string } | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  const byMember = new Map<string, Auth[]>();
  ((auths.data ?? []) as Auth[]).forEach((a) => byMember.set(a.member_id, [...(byMember.get(a.member_id) ?? []), a].sort((x, y) => x.method_code.localeCompare(y.method_code))));
  const list = ((members.data ?? []) as Member[]).filter((m) => showInactive || m.active);

  return (
    <section>
      <PageHeader title="Technicians & staff"
        sub="What each person can sign for updates itself the day a certificate, VoC or eye test expires."
        actions={hasRole('admin', 'manager') && <><ReviewLevelSetting /><button onClick={() => setAdding(true)}>Add person</button></>} />
      <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show inactive</label>
      <ErrorNote msg={members.error} />
      {!members.loading && list.length === 0 && <Empty>No people yet. Add your technicians to get started.</Empty>}
      <div className="list">
        {list.map((m) => (
          <Link to={`/people/${m.id}`} key={m.id} className="row card">
            <div className="row-main">
              <strong>{m.full_name}</strong>{!m.active && <Badge>Inactive</Badge>}
              <div className="muted small">{m.invite_email}{m.employee_no && ` · ${m.employee_no}`}{!m.user_id && ' · invite not yet accepted'}</div>
            </div>
            <div className="row-side">
              <RoleChips roles={m.roles} />
              <div className="chips">{(byMember.get(m.id) ?? []).map((a) => <AuthChip key={a.method_code} a={a} />)}</div>
            </div>
          </Link>
        ))}
      </div>
      {notice && <p className="okline invite-notice">{notice.msg}{notice.link && <> <a href={notice.link} className="small">{inviteLinkLabel()}</a></>}</p>}
      {adding && <AddPerson companyId={cid} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); members.reload(); }} onInvited={(msg, link) => setNotice({ msg, link })} />}
    </section>
  );
}

export function AddPerson({ companyId, onClose, onSaved, onInvited }: { companyId: string; onClose: () => void; onSaved: () => void; onInvited?: (msg: string, devLink?: string) => void }) {
  const [f, setF] = useState({ full_name: '', invite_email: '', employee_no: '', phone: '', roles: ['technician'] as string[], is_technician: true });
  const [invite, setInvite] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = (r: string) => setF((x) => ({ ...x, roles: x.roles.includes(r) ? x.roles.filter((y) => y !== r) : [...x.roles, r] }));
  async function save() {
    setBusy(true);
    const { data, error } = await supabase.from('company_members').insert({
      company_id: companyId, full_name: f.full_name.trim(), invite_email: f.invite_email.trim().toLowerCase(),
      employee_no: f.employee_no || null, phone: f.phone || null, roles: f.roles, is_technician: f.is_technician,
    }).select('id').single();
    if (error) { setBusy(false); setErr(friendlyError(error.message)); return; }
    if (invite) {
      try { const r = await sendInvite((data as { id: string }).id); onInvited?.(inviteMessage(r, f.invite_email.trim().toLowerCase()), r.dev_link); }
      catch (e) { onInvited?.(`Added, but the invite email failed: ${(e as Error).message}. Use “Send invite” on their page to try again.`); }
    }
    setBusy(false); onSaved();
  }
  return (
    <Modal title="Add person" onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={busy || !f.full_name || !f.invite_email || !f.roles.length} onClick={save}>Add</button></>}>
      <div className="grid2">
        <Field label="Full name"><input autoFocus value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
        <Field label="Email" hint="They sign in with this address."><input type="email" value={f.invite_email} onChange={(e) => setF({ ...f, invite_email: e.target.value })} /></Field>
        <Field label="Employee no."><input value={f.employee_no} onChange={(e) => setF({ ...f, employee_no: e.target.value })} /></Field>
        <Field label="Phone"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      </div>
      <Field label="Roles">
        <div className="chips">
          {Object.entries(ROLE_LABELS).map(([k, l]) => (
            <label key={k} className="check pill"><input type="checkbox" checked={f.roles.includes(k)} onChange={() => toggle(k)} /> {l}</label>
          ))}
        </div>
      </Field>
      <label className="check"><input type="checkbox" checked={f.is_technician} onChange={(e) => setF({ ...f, is_technician: e.target.checked })} /> Does inspection work (has qualifications)</label>
      <label className="check"><input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} /> {isLocalApp() ? 'Make a link for them to set a password' : 'Email them an invite to set a password'}</label>
      <ErrorNote msg={err} />
    </Modal>
  );
}
