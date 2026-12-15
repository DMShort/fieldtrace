import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord, type Member } from '../lib/data';
import { fmtDate } from '../lib/format';
import { Badge, ErrorNote, Field, Modal, VoidButton } from '../components/ui';

interface RAuth { id: string; method_code: string; reason: string; created_at: string; voided_at: string | null; granter?: { full_name: string } | null }
interface Auth { method_code: string; level: number; authorised: boolean }

const PERMS = [
  { key: 'can_write_reports', label: 'Write reports', hint: 'Start reports on their jobs, submit them, and open revisions of issued reports.' },
  { key: 'can_review_reports', label: 'Review reports', hint: 'Approve or return reports in the methods below. Never their own testing.' },
  { key: 'can_issue_reports', label: 'Issue reports', hint: 'Send approved reports to the client.' },
] as const;

/** Report permissions for one person: write / review / issue, and the methods they may review. */
export default function ReportPermissions({ m, auths, onChange }: { m: Member; auths: Auth[]; onChange: () => void }) {
  const { current, hasRole } = useSession();
  const canEdit = hasRole('admin', 'manager') && m.id !== current!.id;
  const minLevel = current!.company.review_min_level ?? 2;
  const ra = useLoad(() => supabase.from('review_authorisations').select('id, method_code, reason, created_at, voided_at, granter:company_members!granted_by(full_name)')
    .eq('member_id', m.id).is('voided_at', null).order('method_code'), [m.id]);
  const methods = useLoad(() => supabase.from('ndt_methods').select('code, name').order('code'), []);
  const [editing, setEditing] = useState(false);
  const [granting, setGranting] = useState(false);
  const list = (ra.data ?? []) as RAuth[];
  const qual = (code: string) => auths.find((a) => a.method_code === code);

  return (
    <div className="card report-perms">
      <div className="pagehead"><h3>Reports</h3>{canEdit && <button className="ghost small" onClick={() => setEditing(true)}>Change…</button>}</div>
      <div className="chips">
        {PERMS.map((p) => <Badge key={p.key} tone={m[p.key] ? 'ok' : 'neutral'}>{m[p.key] ? '✔' : '✕'} {p.label}</Badge>)}
      </div>
      {m.id === current!.id && hasRole('admin', 'manager') && <p className="muted small">Someone else changes your own report permissions.</p>}
      {m.can_review_reports && (
        <div className="review-methods">
          <p className="small"><strong>May review</strong> <span className="muted">(needs a current Level {minLevel}+ certificate and eye test in the method)</span></p>
          {list.length === 0 && <p className="warn small">No methods yet — they can't review anything until a method is added.</p>}
          <ul className="plain">{list.map((x) => {
            const q = qual(x.method_code); const ok = !!q && q.authorised && q.level >= minLevel;
            return (
              <li key={x.id} className="line"><span><strong>{x.method_code}</strong> {ok ? <Badge tone="ok">can review today</Badge>
                : <Badge tone="amber">{!q ? 'no certificate' : !q.authorised ? 'certificate / eye test not current' : `Level ${q.level} — needs ${minLevel}`}</Badge>}
                <span className="muted small"> · {x.reason} · {fmtDate(x.created_at)}{x.granter && ` by ${x.granter.full_name}`}</span></span>
                {canEdit && <VoidButton what={`${x.method_code} review authorisation`} label="Remove" onVoid={async (r) => { const { error } = await voidRecord('review_authorisations', x.id, r); ra.reload(); return friendlyError(error?.message); }} />}
              </li>);
          })}</ul>
          {canEdit && <button className="ghost small" onClick={() => setGranting(true)}>+ Add method</button>}
        </div>
      )}
      {editing && <EditPerms m={m} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onChange(); }} />}
      {granting && <GrantMethod m={m} methods={((methods.data ?? []) as { code: string; name: string }[]).filter((x) => !list.some((l) => l.method_code === x.code))}
        auths={auths} minLevel={minLevel} onClose={() => setGranting(false)} onSaved={() => { setGranting(false); ra.reload(); }} />}
    </div>
  );
}

function EditPerms({ m, onClose, onSaved }: { m: Member; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState({ can_write_reports: !!m.can_write_reports, can_review_reports: !!m.can_review_reports, can_issue_reports: !!m.can_issue_reports });
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    const { error } = await supabase.rpc('set_report_permissions', { p_member: m.id, p_write: v.can_write_reports, p_review: v.can_review_reports, p_issue: v.can_issue_reports, p_reason: reason });
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  return (
    <Modal title={`Report permissions — ${m.full_name}`} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button onClick={save} disabled={!reason.trim()}>Save</button></>}>
      {PERMS.map((p) => (
        <label key={p.key} className="check perm"><input type="checkbox" checked={v[p.key]} onChange={(e) => setV({ ...v, [p.key]: e.target.checked })} />
          <span><strong>{p.label}</strong><br /><span className="muted small">{p.hint}</span></span></label>
      ))}
      <Field label="Reason" hint="Kept in the audit trail, e.g. “Passed Level 3 MT — approved as reviewer by QA manager”.">
        <input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <ErrorNote msg={err} />
    </Modal>
  );
}

function GrantMethod({ m, methods, auths, minLevel, onClose, onSaved }: { m: Member; methods: { code: string; name: string }[]; auths: Auth[]; minLevel: number; onClose: () => void; onSaved: () => void }) {
  const [code, setCode] = useState(methods.find((x) => auths.some((a) => a.method_code === x.code))?.code ?? methods[0]?.code ?? '');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const q = auths.find((a) => a.method_code === code);
  async function save() {
    const { error } = await supabase.rpc('grant_review_method', { p_member: m.id, p_method: code, p_reason: reason });
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  return (
    <Modal title={`Allow ${m.full_name} to review…`} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button onClick={save} disabled={!code || !reason.trim()}>Add</button></>}>
      <Field label="Method"><select value={code} onChange={(e) => setCode(e.target.value)}>
        {methods.map((x) => <option key={x.code} value={x.code}>{x.code} — {x.name}</option>)}</select></Field>
      {code && (!q ? <p className="warn small">No {code} certificate on file — they won't be able to review {code} until one is added.</p>
        : q.level < minLevel ? <p className="warn small">Their {code} certificate is Level {q.level}; reviews need Level {minLevel}+.</p>
        : !q.authorised ? <p className="warn small">Their {code} certificate or eye test isn't current.</p>
        : <p className="okline small">Level {q.level} {code}, current — they can review {code} straight away.</p>)}
      <Field label="Reason" hint="Kept in the audit trail."><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Level 3 UT, approved by QA manager" /></Field>
      <ErrorNote msg={err} />
    </Modal>
  );
}

/** Company setting: minimum level to review. */
export function ReviewLevelSetting() {
  const { current, hasRole, refreshMe } = useSession();
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState(current!.company.review_min_level ?? 2);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
    if (!hasRole('admin', 'manager')) return null;
  const shown = current!.company.review_min_level ?? 2;
  async function save() {
    const { error } = await supabase.rpc('set_review_min_level', { p_company: current!.company_id, p_level: level, p_reason: reason });
    if (error) { setErr(friendlyError(error.message)); return; }
    setOpen(false); setReason(''); await refreshMe();
  }
  return (
    <>
      <button className="ghost small review-level" onClick={() => setOpen(true)}>Reviews need Level {shown}+ ▾</button>
      {open && (
        <Modal title="Minimum level to review reports" onClose={() => setOpen(false)}
          footer={<><button className="ghost" onClick={() => setOpen(false)}>Cancel</button><button onClick={save} disabled={!reason.trim()}>Save</button></>}>
          <p className="muted">A reviewer needs a current certificate at this level (or higher) in every method in the report, plus a current eye test.</p>
          <div className="ts-seg">{[2, 3].map((l) => <button key={l} type="button" className={level === l ? 'on' : 'ghost'} onClick={() => setLevel(l)}>Level {l}</button>)}</div>
          <Field label="Reason" hint="Kept in the audit trail, e.g. the procedure that sets it."><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <ErrorNote msg={err} />
        </Modal>
      )}
    </>
  );
}
