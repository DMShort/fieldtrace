import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader } from '../components/ui';
import { ReportStatusBadge, useCompletedWorksheets, type DoneWorksheet } from './Reports';
import { techniqueShort } from './templates';
import type { Issue, Report } from './types';

interface Section { id: string; seq: number; worksheet_id: string; worksheet: { id: string; method_code: string; status: string; technician_id: string | null; completed_at: string | null; item: { scope: string } | null; technician: { full_name: string } | null } | null }

const FIELDS = [
  { key: 'summary', label: 'Summary', placeholder: 'Overall findings for the client' },
  { key: 'recommendations', label: 'Recommendations', placeholder: 'e.g. Repair W2 and re-test' },
  { key: 'limitations', label: 'Limitations', placeholder: 'e.g. S-102 not available for testing' },
];

export default function ReportPage() {
  const { id } = useParams();
  const report = useLoad(() => supabase.from('reports')
    .select('*, job:jobs(job_number, title, client:clients(name), site:sites(name)), preparer:company_members!prepared_by(full_name), reviewer:company_members!reviewer_id(full_name)')
    .eq('id', id!).maybeSingle(), [id]);
  const sections = useLoad(() => supabase.from('report_sections')
    .select('id, seq, worksheet_id, worksheet:worksheets(id, method_code, status, technician_id, completed_at, item:job_pack_items(scope), technician:company_members!technician_id(full_name))')
    .eq('report_id', id!).is('voided_at', null).order('seq'), [id]);
  const [tick, setTick] = useState(0);
  const r = report.data as Report | null;
  if (report.loading && !r) return <p className="muted">Loading…</p>;
  if (!r) return <Empty>Report not found. <Link to="/reports">Back</Link></Empty>;
  const secs = (sections.data ?? []) as Section[];
  const locked = !!r.locked_at;
  const reloadAll = () => { report.reload(); sections.reload(); setTick((x) => x + 1); };

  return (
    <section className="report-editor">
      <p className="crumbs"><Link to="/reports">Reports</Link> › <Link to={`/jobs/${r.job_id}`}>{r.job?.job_number}</Link> ›</p>
      <PageHeader title={`${r.report_number} — ${r.title}`} sub={<>{r.job?.client?.name}{r.job?.site && ` · ${r.job.site.name}`} <ReportStatusBadge s={r.status} rev={r.revision} /></>} />
      <Workflow r={r} sections={secs} tick={tick} onChange={reloadAll} />
      <Sections r={r} secs={secs} locked={locked} onChange={reloadAll} />
      <ReportText r={r} locked={locked} onSaved={() => { report.reload(); setTick((x) => x + 1); }} />
    </section>
  );
}

function Sections({ r, secs, locked, onChange }: { r: Report; secs: Section[]; locked: boolean; onChange: () => void }) {
  const ws = useCompletedWorksheets(r.job_id);
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inReport = new Set(secs.map((s) => s.worksheet_id));
  const avail = ((ws.data ?? []) as DoneWorksheet[]).filter((w) => !inReport.has(w.id));
  async function add(wid: string) {
    const { error } = await supabase.from('report_sections').insert({ company_id: r.company_id, report_id: r.id, worksheet_id: wid, seq: (secs.at(-1)?.seq ?? 0) + 1 });
    if (error) setErr(friendlyError(error.message)); else { setAdding(false); onChange(); }
  }
  return (
    <div className="card">
      <div className="pagehead"><h3>Results in this report</h3>{!locked && <button className="ghost small" onClick={() => setAdding(true)}>+ Add results</button>}</div>
      {secs.length === 0 && <p className="muted">No results added yet.</p>}
      <ul className="plain">{secs.map((s, i) => (
        <li key={s.id} className="line">
          <span><span className="seq">{i + 1}</span> <Badge tone="accent">{techniqueShort(s.worksheet?.method_code ?? '')}</Badge> <Link to={`/worksheets/${s.worksheet_id}`}>{s.worksheet?.item?.scope}</Link>
            <span className="muted small"> · {s.worksheet?.status === 'completed' ? `completed by ${s.worksheet?.technician?.full_name} ${fmtDateTime(s.worksheet?.completed_at)}` : 'not completed'}</span></span>
          {!locked && <button className="ghost small danger" onClick={async () => { await voidRecord('report_sections', s.id, 'Removed from report while drafting'); onChange(); }}>Remove</button>}
        </li>))}</ul>
      <ErrorNote msg={err} />
      {adding && (
        <Modal title="Add results" onClose={() => setAdding(false)}>
          {avail.length === 0 && <p className="muted">Everything on this job is already in the report.</p>}
          <ul className="plain">{avail.map((w) => (
            <li key={w.id} className="line"><span><Badge tone="accent">{w.method_code}</Badge> {w.item?.scope} <span className="muted small">{w.status === 'completed' ? '' : '· not completed yet'}</span></span>
              <button className="small" onClick={() => add(w.id)}>Add</button></li>))}</ul>
        </Modal>
      )}
    </div>
  );
}

function ReportText({ r, locked, onSaved }: { r: Report; locked: boolean; onSaved: () => void }) {
  const [title, setTitle] = useState(r.title);
  const [c, setC] = useState<Record<string, unknown>>(r.content ?? {});
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setTitle(r.title); setC(r.content ?? {}); }, [r.id, r.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  async function save(next = c, t = title) {
    if (locked || (JSON.stringify(next) === JSON.stringify(r.content) && t === r.title)) return;
    const { error } = await supabase.from('reports').update({ content: next, title: t.trim() || r.title }).eq('id', r.id);
    if (error) setErr(friendlyError(error.message)); else { setErr(null); onSaved(); }
  }
  return (
    <div className="card">
      <h3>Report text</h3>
      <Field label="Title"><input value={title} disabled={locked} onChange={(e) => setTitle(e.target.value)} onBlur={() => save(c, title)} /></Field>
      {FIELDS.map((f) => (
        <Field key={f.key} label={f.label}><textarea rows={3} value={String(c[f.key] ?? '')} disabled={locked} placeholder={f.placeholder}
          onChange={(e) => setC({ ...c, [f.key]: e.target.value })} onBlur={() => save()} /></Field>
      ))}
      <ErrorNote msg={err} />
    </div>
  );
}

function Workflow({ r, sections, tick, onChange }: { r: Report; sections: Section[]; tick: number; onChange: () => void }) {
  const { current, hasRole } = useSession();
  const me = current!.id;
  const [problems, setProblems] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<null | 'return' | 'approve' | 'issue' | 'revise'>(null);
  const issues = useLoad(() => supabase.from('report_issues').select('id, revision, issued_at, issued_to, content_hash, revision_reason').eq('report_id', r.id).order('revision', { ascending: false }), [r.id, r.status]);
  useEffect(() => {
    if (r.status !== 'draft') { setProblems(null); return; }
    supabase.rpc('report_problems', { p_report: r.id }).then(({ data, error }) => {
      if (error) setErr(error.message); else setProblems(((data ?? []) as { problem: string }[]).map((x) => x.problem));
    });
  }, [r.id, r.status, tick]);
  async function call(fn: string, args: Record<string, unknown>) {
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc(fn, args);
    setBusy(false);
    if (error) { setErr(friendlyError(error.message)); return; }
    setModal(null); onChange();
  }
  const didTesting = sections.some((s) => s.worksheet?.technician_id === me);
  const isReviewer = hasRole('reviewer', 'admin');
  const issued = (issues.data ?? []) as Issue[];
  const steps = ['draft', 'submitted', 'approved', 'issued'];
  const idx = steps.indexOf(r.status);

  return (
    <div className={`card workflow wf-${r.status}`}>
      <ol className="wf-steps">{['Draft', 'Submitted', 'Reviewed', 'Issued'].map((s, i) => <li key={s} className={i < idx ? 'done' : i === idx ? 'on' : ''}>{s}</li>)}</ol>
      {r.status === 'draft' && (
        <div className="wf-body">
          {r.review_comment && <p className="warn">Returned by reviewer: {r.review_comment}</p>}
          {problems === null ? <p className="muted">Checking…</p> : problems.length
            ? <><p><strong>Before it can be submitted:</strong></p><ul className="problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul></>
            : <p className="okline-text">✔ All results completed. Submitting locks the report and sends it for review.</p>}
          <button disabled={busy || !problems || problems.length > 0} onClick={() => call('submit_report', { p_report: r.id })}>Submit for review</button>
        </div>
      )}
      {r.status === 'submitted' && (
        <div className="wf-body">
          <p>Submitted by <strong>{r.preparer?.full_name}</strong> {fmtDateTime(r.submitted_at)}. Waiting for review.</p>
          {isReviewer && !didTesting
            ? <div className="actions"><button onClick={() => setModal('approve')}>Approve</button><button className="ghost" onClick={() => setModal('return')}>Return to draft…</button></div>
            : <p className="muted small">{didTesting ? 'You did some of the testing, so someone else needs to review it.' : 'A reviewer qualified in every technique in the report needs to approve it.'}</p>}
        </div>
      )}
      {r.status === 'approved' && (
        <div className="wf-body">
          <p>Reviewed by <strong>{r.reviewer?.full_name}</strong> {fmtDateTime(r.reviewed_at)}.{r.review_comment && <span className="muted"> “{r.review_comment}”</span>}</p>
          {hasRole('admin', 'manager', 'reviewer', 'office') ? <button onClick={() => setModal('issue')}>Issue to client…</button> : <p className="muted small">Ready for the office to issue.</p>}
        </div>
      )}
      {r.status === 'issued' && (
        <div className="wf-body">
          <p>Issued {fmtDateTime(r.issued_at)}. Reviewed by <strong>{r.reviewer?.full_name}</strong>.</p>
          <div className="actions">
            {issued[0] && <Link className="btn" to={`/reports/${r.id}/issued/${issued[0].id}`}>Open client copy (PDF)</Link>}
            {hasRole('admin', 'manager', 'reviewer') && <button className="ghost" onClick={() => setModal('revise')}>Open a revision…</button>}
          </div>
        </div>
      )}
      {issued.length > 0 && (
        <details className="issued-list"><summary>Issued copies ({issued.length})</summary>
          <ul className="plain">{issued.map((i) => (
            <li key={i.id} className="line"><span><Link to={`/reports/${r.id}/issued/${i.id}`}>Rev {i.revision}</Link> · {fmtDateTime(i.issued_at)}{i.issued_to && ` · to ${i.issued_to}`}{i.revision_reason && <span className="muted small"> · {i.revision_reason}</span>}</span></li>))}</ul>
        </details>
      )}
      <ErrorNote msg={err} />
      {modal === 'approve' && <Ask title="Approve report" label="Review note (optional)" optional cta="Approve" busy={busy} onClose={() => setModal(null)} onOk={(t) => call('review_report', { p_report: r.id, p_approve: true, p_comment: t })} />}
      {modal === 'return' && <Ask title="Return to draft" label="What needs fixing?" cta="Return" busy={busy} onClose={() => setModal(null)} onOk={(t) => call('review_report', { p_report: r.id, p_approve: false, p_comment: t })} />}
      {modal === 'issue' && <Ask title="Issue to client" label="Issued to" placeholder="Client contact name / email" cta="Issue" busy={busy} note="Freezes an exact copy of this revision. The client copy contains only the report."
        onClose={() => setModal(null)} onOk={(t) => call('issue_report', { p_report: r.id, p_issued_to: t })} />}
      {modal === 'revise' && <Ask title={`Open revision ${r.revision + 1}`} label="Reason for the revision" cta="Open revision" busy={busy}
        note={`Rev ${r.revision} stays on file exactly as issued. To change results, reopen the worksheet (with a reason) once the report is back in draft.`}
        onClose={() => setModal(null)} onOk={(t) => call('revise_report', { p_report: r.id, p_reason: t })} />}
    </div>
  );
}

function Ask({ title, label, placeholder, note, optional, busy, cta, onClose, onOk }: { title: string; label: string; placeholder?: string; note?: string; optional?: boolean; busy: boolean; cta: string; onClose: () => void; onOk: (t: string) => void }) {
  const [t, setT] = useState('');
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={busy || (!optional && !t.trim())} onClick={() => onOk(t.trim())}>{cta}</button></>}>
      {note && <p className="muted">{note}</p>}
      <Field label={label}><input autoFocus value={t} onChange={(e) => setT(e.target.value)} placeholder={placeholder} /></Field>
    </Modal>
  );
}
