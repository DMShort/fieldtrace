import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError } from '../lib/data';
import { fmtDate } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader } from '../components/ui';
import { TEMPLATES } from './templates';
import { STATUS_LABEL, type Report, type ReportStatus } from './types';

export function ReportStatusBadge({ s, rev }: { s: ReportStatus; rev?: number }) {
  const tone = s === 'draft' ? 'neutral' : s === 'submitted' ? 'amber' : s === 'approved' ? 'accent' : 'ok';
  return <Badge tone={tone}>{STATUS_LABEL[s]}{rev ? ` · Rev ${rev}` : ''}</Badge>;
}

export default function Reports() {
  const { current } = useSession();
  const cid = current!.company_id;
  const [filter, setFilter] = useState<'open' | 'all' | ReportStatus>('open');
  const [q, setQ] = useState('');
  const reports = useLoad(() => supabase.from('reports')
    .select('id, report_number, title, method_code, status, revision, updated_at, job:jobs(job_number, title, client:clients(name)), technician:company_members!technician_id(full_name)')
    .eq('company_id', cid).is('voided_at', null).order('updated_at', { ascending: false }), [cid]);
  const list = ((reports.data ?? []) as Report[])
    .filter((r) => filter === 'all' || (filter === 'open' ? r.status !== 'issued' : r.status === filter))
    .filter((r) => !q || `${r.report_number} ${r.title} ${r.job?.client?.name}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <section>
      <PageHeader title="Reports" sub="Start a report from its job so it's tied to the job number." />
      <div className="toolbar">
        <input className="search" placeholder="Search report no., title, client" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          <option value="open">Not yet issued</option><option value="all">All reports</option>
          {(Object.keys(STATUS_LABEL) as ReportStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
      </div>
      <ErrorNote msg={reports.error} />
      {!reports.loading && list.length === 0 && <Empty>No reports here yet. Open a job and choose “New report”.</Empty>}
      <div className="list">
        {list.map((r) => (
          <Link key={r.id} to={`/reports/${r.id}`} className="row card">
            <div className="row-main">
              <span className="jobno">{r.report_number}</span> <strong>{r.title}</strong>
              <div className="muted small">{r.method_code} · {r.job?.client?.name} · {r.job?.title}{r.technician && ` · ${r.technician.full_name}`} · updated {fmtDate(r.updated_at)}</div>
            </div>
            <div className="row-side"><ReportStatusBadge s={r.status} rev={r.revision} /></div>
          </Link>
        ))}
      </div>
    </section>
  );
}

// Used on the job page.
export function NewReport({ jobId, companyId, onClose }: { jobId: string; companyId: string; onClose: () => void }) {
  const nav = useNavigate();
  const [template, setTemplate] = useState(TEMPLATES[0].key);
  const [title, setTitle] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const t = TEMPLATES.find((x) => x.key === template)!;
  async function create() {
    const { data, error } = await supabase.from('reports')
      .insert({ company_id: companyId, job_id: jobId, template, method_code: t.method, title: title.trim(), content: { test_date: new Date().toLocaleDateString('en-CA') } })
      .select('id').single();
    if (error) setErr(friendlyError(error.message)); else nav(`/reports/${(data as { id: string }).id}`);
  }
  return (
    <Modal title="New report" onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!title.trim()} onClick={create}>Create</button></>}>
      <Field label="Report type"><select value={template} onChange={(e) => setTemplate(e.target.value)}>
        {TEMPLATES.map((x) => <option key={x.key} value={x.key}>{x.name} ({x.method})</option>)}</select></Field>
      <Field label="Title" hint="What the client will see at the top of the report"><input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Digester 3 shell — thickness survey" /></Field>
      <p className="muted small">More report types (MT, PT, UT weld, VT, ET, MFL tank floor) will be added as templates.</p>
      <ErrorNote msg={err} />
    </Modal>
  );
}
