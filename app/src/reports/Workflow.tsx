import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { ErrorNote, Field, Modal } from '../components/ui';
import type { Issue, Report } from './types';

// Sign → review → issue → revise. All rules are enforced by the database;
// this just shows the right buttons and explains what's blocking.
export default function Workflow({ report: r, tick, onChange }: { report: Report; tick: number; onChange: () => void }) {
  const { current, hasRole } = useSession();
  const me = current!.id;
  const [problems, setProblems] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<null | 'return' | 'approve' | 'issue' | 'revise'>(null);
  const issues = useLoad(() => supabase.from('report_issues').select('id, revision, issued_at, issued_to, content_hash, revision_reason').eq('report_id', r.id).order('revision', { ascending: false }), [r.id, r.status]);

  useEffect(() => {
    if (r.status !== 'draft') { setProblems(null); return; }
    supabase.rpc('report_sign_problems', { p_report: r.id }).then(({ data, error }) => {
      if (error) setErr(error.message); else setProblems(((data ?? []) as { problem: string }[]).map((x) => x.problem));
    });
  }, [r.id, r.status, tick]);

  async function call(fn: string, args: Record<string, unknown>) {
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc(fn, args);
    setBusy(false);
    if (error) { setErr(friendlyError(error.message)); return false; }
    setModal(null); onChange(); return true;
  }

  const isReviewer = hasRole('reviewer', 'admin');
  const canIssue = hasRole('admin', 'manager', 'reviewer', 'office');
  const canRevise = hasRole('admin', 'manager', 'reviewer');
  const issued = (issues.data ?? []) as Issue[];

  return (
    <div className={`card workflow wf-${r.status}`}>
      <ol className="wf-steps">
        {(['draft', 'submitted', 'approved', 'issued'] as const).map((s, i) => {
          const idx = ['draft', 'submitted', 'approved', 'issued'].indexOf(r.status);
          return <li key={s} className={i < idx ? 'done' : i === idx ? 'on' : ''}>{['Draft', 'Signed', 'Reviewed', 'Issued'][i]}</li>;
        })}
      </ol>

      {r.status === 'draft' && (
        <div className="wf-body">
          {r.review_comment && <p className="warn">Returned by reviewer: {r.review_comment}</p>}
          {problems === null ? <p className="muted">Checking…</p> : problems.length ? (
            <>
              <p><strong>Before you can sign:</strong></p>
              <ul className="problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
            </>
          ) : <p className="okline-text">✔ Ready to sign. Signing locks the report and sends it for review.</p>}
          <button disabled={busy || !problems || problems.length > 0} onClick={() => call('sign_report', { p_report: r.id })}>Sign and submit</button>
        </div>
      )}

      {r.status === 'submitted' && (
        <div className="wf-body">
          <p>Signed by <strong>{r.technician?.full_name}</strong> {fmtDateTime(r.technician_signed_at)}. Waiting for review.</p>
          {isReviewer && r.technician_id !== me ? (
            <div className="actions"><button onClick={() => setModal('approve')}>Approve</button><button className="ghost" onClick={() => setModal('return')}>Return to draft…</button></div>
          ) : <p className="muted small">{r.technician_id === me ? "You can't review your own report." : 'A reviewer (Level 2/3 in this method) needs to approve it.'}</p>}
        </div>
      )}

      {r.status === 'approved' && (
        <div className="wf-body">
          <p>Signed by <strong>{r.technician?.full_name}</strong>, reviewed by <strong>{r.reviewer?.full_name}</strong> {fmtDateTime(r.reviewed_at)}.{r.review_comment && <span className="muted"> “{r.review_comment}”</span>}</p>
          {canIssue ? <button onClick={() => setModal('issue')}>Issue to client…</button> : <p className="muted small">Ready for the office to issue.</p>}
        </div>
      )}

      {r.status === 'issued' && (
        <div className="wf-body">
          <p>Issued {fmtDateTime(r.issued_at)}. Signed by <strong>{r.technician?.full_name}</strong>, reviewed by <strong>{r.reviewer?.full_name}</strong>.</p>
          <div className="actions">
            {issued[0] && <Link className="btn" to={`/reports/${r.id}/issued/${issued[0].id}`}>Open client copy (PDF)</Link>}
            {canRevise && <button className="ghost" onClick={() => setModal('revise')}>Open a revision…</button>}
          </div>
        </div>
      )}

      {issued.length > 0 && (
        <details className="issued-list">
          <summary>Issued copies ({issued.length})</summary>
          <ul className="plain">{issued.map((i) => (
            <li key={i.id} className="line"><span><Link to={`/reports/${r.id}/issued/${i.id}`}>Rev {i.revision}</Link> · {fmtDateTime(i.issued_at)}{i.issued_to && ` · to ${i.issued_to}`}{i.revision_reason && <span className="muted small"> · {i.revision_reason}</span>}</span></li>
          ))}</ul>
        </details>
      )}

      <ErrorNote msg={err} />

      {modal === 'approve' && <ReasonModal title="Approve report" label="Review note (optional)" optional busy={busy} cta="Approve"
        onClose={() => setModal(null)} onOk={(t) => call('review_report', { p_report: r.id, p_approve: true, p_comment: t })} />}
      {modal === 'return' && <ReasonModal title="Return to draft" label="What needs fixing?" busy={busy} cta="Return to technician"
        onClose={() => setModal(null)} onOk={(t) => call('review_report', { p_report: r.id, p_approve: false, p_comment: t })} />}
      {modal === 'issue' && <ReasonModal title="Issue to client" label="Issued to" placeholder="Name / email of the client contact" busy={busy} cta="Issue"
        note="Freezes an exact copy of this revision. The client copy contains only the report."
        onClose={() => setModal(null)} onOk={(t) => call('issue_report', { p_report: r.id, p_issued_to: t })} />}
      {modal === 'revise' && <ReasonModal title={`Open revision ${r.revision + 1}`} label="Reason for the revision" placeholder="e.g. Client asked to add nozzle N4" busy={busy} cta="Open revision"
        note={`Rev ${r.revision} stays on file exactly as issued. The report goes back to draft and must be signed, reviewed and issued again.`}
        onClose={() => setModal(null)} onOk={(t) => call('revise_report', { p_report: r.id, p_reason: t })} />}
    </div>
  );
}

function ReasonModal({ title, label, placeholder, note, optional, busy, cta, onClose, onOk }:
  { title: string; label: string; placeholder?: string; note?: string; optional?: boolean; busy: boolean; cta: string; onClose: () => void; onOk: (t: string) => void }) {
  const [t, setT] = useState('');
  return (
    <Modal title={title} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={busy || (!optional && !t.trim())} onClick={() => onOk(t.trim())}>{cta}</button></>}>
      {note && <p className="muted">{note}</p>}
      <Field label={label}><input autoFocus value={t} onChange={(e) => setT(e.target.value)} placeholder={placeholder} /></Field>
    </Modal>
  );
}
