import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError } from '../lib/data';
import { fmtDate } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader } from '../components/ui';
import { STATUS_LABEL, type Report, type ReportStatus } from './types';
import { techniqueShort } from './templates';

export function ReportStatusBadge({ s, rev }: { s: ReportStatus; rev?: number }) {
  const tone = s === 'draft' ? 'neutral' : s === 'submitted' ? 'amber' : s === 'approved' ? 'accent' : 'ok';
  return <Badge tone={tone}>{STATUS_LABEL[s]}{rev ? ` · Rev ${rev}` : ''}</Badge>;
}

type Row = Report & { assigned_reviewer_id: string | null; preparer: { full_name: string } | null; assigned: { full_name: string } | null; reviewer: { full_name: string } | null };
/** Who reviewed it, or who it's assigned to for review. */
const reviewerName = (r: Row) => r.reviewer?.full_name ?? r.assigned?.full_name ?? null;

export default function Reports() {
  const { current } = useSession();
  const cid = current!.company_id;
  const [filter, setFilter] = useState<'open' | 'all' | 'mine' | ReportStatus>('open');
  const me = current!.id;
  const [q, setQ] = useState('');
  const reports = useLoad(() => supabase.from('reports')
    .select('id, report_number, title, status, revision, updated_at, assigned_reviewer_id, job:jobs(job_number, title, client:clients(name)), preparer:company_members!prepared_by(full_name), assigned:company_members!assigned_reviewer_id(full_name), reviewer:company_members!reviewer_id(full_name)')
    .eq('company_id', cid).is('voided_at', null).order('updated_at', { ascending: false }), [cid]);
  const list = ((reports.data ?? []) as unknown as Row[])
    .filter((r) => filter === 'all' || (filter === 'open' ? r.status !== 'issued' : filter === 'mine' ? r.status === 'submitted' && r.assigned_reviewer_id === me : r.status === filter))
    .filter((r) => !q || `${r.report_number} ${r.title} ${r.job?.client?.name} ${r.preparer?.full_name ?? ''} ${reviewerName(r) ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <section>
      <PageHeader title="Reports" sub="Create reports from a job once its results are completed." />
      <div className="toolbar">
        <input className="search" placeholder="Search report no., title, client, person" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          <option value="open">Not yet issued</option><option value="mine">Waiting for my review</option><option value="all">All reports</option>
          {(Object.keys(STATUS_LABEL) as ReportStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
      </div>
      <ErrorNote msg={reports.error} />
      {!reports.loading && list.length === 0 && <Empty>No reports here. Open a job and choose “New report”.</Empty>}
      <div className="list">
        {list.map((r) => (
          <Link key={r.id} to={`/reports/${r.id}`} className="row card">
            <div className="row-main"><span className="jobno">{r.report_number}</span> <strong>{r.title}</strong>
              <div className="muted small">{r.job?.client?.name} · {r.job?.title} · updated {fmtDate(r.updated_at)}</div>
              <div className="muted small">{r.preparer && <>Prepared by {r.preparer.full_name}</>}{r.preparer && reviewerName(r) && ' · '}
                {reviewerName(r) && <>{r.reviewer ? 'Reviewed by' : 'Reviewer'} <span className={r.assigned_reviewer_id === me && r.status === 'submitted' ? 'me' : ''}>{reviewerName(r)}</span></>}</div></div>
            <div className="row-side"><ReportStatusBadge s={r.status} rev={r.revision} /></div>
          </Link>
        ))}
      </div>
    </section>
  );
}

export interface DoneWorksheet { id: string; method_code: string; status: string; item: { scope: string; seq: number } | null; technician: { full_name: string } | null }

export function useCompletedWorksheets(jobId: string) {
  return useLoad(() => supabase.from('worksheets')
    .select('id, method_code, status, item:job_pack_items(scope, seq), technician:company_members!technician_id(full_name)')
    .eq('job_id', jobId).is('voided_at', null).order('created_at'), [jobId]);
}

// From the job page: pick completed results → one combined report, or one per technique.
export function NewReport({ jobId, companyId, jobTitle, onClose }: { jobId: string; companyId: string; jobTitle?: string; onClose: () => void }) {
  const nav = useNavigate();
  const ws = useCompletedWorksheets(jobId);
  const all = ((ws.data ?? []) as DoneWorksheet[]).sort((a, b) => (a.item?.seq ?? 0) - (b.item?.seq ?? 0));
  const [picked, setPicked] = useState<string[] | null>(null);
  const sel = picked ?? all.filter((w) => w.status === 'completed').map((w) => w.id);
  const [mode, setMode] = useState<'combined' | 'separate'>('combined');
  const [title, setTitle] = useState(jobTitle ? `${jobTitle} — NDT report` : '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true); setErr(null);
    const groups = mode === 'combined' ? [sel] : sel.map((id) => [id]);
    let first: string | null = null;
    for (const g of groups) {
      const w = all.find((x) => x.id === g[0]);
      const t = mode === 'combined' ? title.trim() : `${title.trim() || 'Report'} — ${w?.method_code}: ${w?.item?.scope ?? ''}`;
      const { data, error } = await supabase.from('reports').insert({ company_id: companyId, job_id: jobId, title: t }).select('id').single();
      if (error) { setErr(friendlyError(error.message)); setBusy(false); return; }
      const rid = (data as { id: string }).id; first ??= rid;
      const { error: e2 } = await supabase.from('report_sections').insert(g.map((worksheet_id, i) => ({ company_id: companyId, report_id: rid, worksheet_id, seq: i + 1 })));
      if (e2) { setErr(friendlyError(e2.message)); setBusy(false); return; }
    }
    setBusy(false);
    if (groups.length === 1 && first) nav(`/reports/${first}`); else onClose();
  }

  return (
    <Modal title="New report" onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={busy || !sel.length || !title.trim()} onClick={create}>
        {mode === 'combined' ? 'Create report' : `Create ${sel.length} report${sel.length === 1 ? '' : 's'}`}</button></>}>
      <Field label="Report title"><input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <p className="small"><strong>Results to include</strong></p>
      {all.length === 0 && <p className="muted">No results recorded on this job yet.</p>}
      {all.map((w) => (
        <label key={w.id} className="check">
          <input type="checkbox" checked={sel.includes(w.id)} disabled={w.status !== 'completed'}
            onChange={(e) => setPicked(e.target.checked ? [...sel, w.id] : sel.filter((x) => x !== w.id))} />
          <Badge tone="accent">{techniqueShort(w.method_code)}</Badge> {w.item?.scope} <span className="muted small">{w.status === 'completed' ? `· ${w.technician?.full_name}` : '· not completed yet'}</span>
        </label>
      ))}
      {sel.length > 1 && (
        <div className="seg">
          <label className="check"><input type="radio" checked={mode === 'combined'} onChange={() => setMode('combined')} /> One combined job report (recommended)</label>
          <label className="check"><input type="radio" checked={mode === 'separate'} onChange={() => setMode('separate')} /> A separate report for each</label>
        </div>
      )}
      <ErrorNote msg={err} />
    </Modal>
  );
}
