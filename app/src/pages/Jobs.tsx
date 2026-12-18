import JobTime from '../timesheets/JobTime';
import { JobCommercial } from '../commercial/InvoicePage';
import { OfflineReady } from '../components/Offline';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord, JOB_STATUSES, type Client, type Job, type JobStatus, type Member, type Site } from '../lib/data';
import { fmtDate, fmtDateTime } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader, VoidButton } from '../components/ui';
import { StatusBadge } from './Clients';
import { NewReport, ReportStatusBadge } from '../reports/Reports';
import JobPack from '../reports/JobPack';
import type { Report } from '../reports/types';

const OPEN: JobStatus[] = ['quoted', 'scheduled', 'in_progress', 'reporting', 'review'];

export default function Jobs() {
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const canCreate = hasRole('admin', 'manager', 'office');
  const [filter, setFilter] = useState<'open' | 'all' | JobStatus>('open');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const jobs = useLoad(() => supabase.from('jobs')
    .select('*, client:clients(name), site:sites(name), lead:company_members!lead_member_id(full_name)')
    .eq('company_id', cid).is('voided_at', null).order('created_at', { ascending: false }), [cid]);
  const list = ((jobs.data ?? []) as Job[])
    .filter((j) => filter === 'all' || (filter === 'open' ? OPEN.includes(j.status) : j.status === filter))
    .filter((j) => !q || `${j.job_number} ${j.title} ${j.client?.name} ${j.site?.name}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <section>
      <PageHeader title="Jobs" sub="Every quote, timesheet, report and invoice hangs off a job number."
        actions={canCreate && <button onClick={() => setAdding(true)}>New job</button>} />
      <div className="toolbar">
        <input className="search" placeholder="Search job no., title, client" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          <option value="open">Open jobs</option><option value="all">All jobs</option>
          {JOB_STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
      </div>
      <ErrorNote msg={jobs.error} />
      {!jobs.loading && list.length === 0 && <Empty>{((jobs.data ?? []) as Job[]).length === 0
        ? <>No jobs yet. Choose <b>New job</b> to create your first, or turn an accepted quote into one from Quotes &amp; invoices.</> : 'No jobs match.'}</Empty>}
      <div className="list">
        {list.map((j) => (
          <Link key={j.id} to={`/jobs/${j.id}`} className="row card">
            <div className="row-main">
              <span className="jobno">{j.job_number}</span> <strong>{j.title}</strong>
              <div className="muted small">{j.client?.name}{j.site && ` · ${j.site.name}`}{j.lead && ` · Lead: ${j.lead.full_name}`}{j.planned_start && ` · ${fmtDate(j.planned_start)}`}</div>
            </div>
            <div className="row-side"><StatusBadge s={j.status} /></div>
          </Link>
        ))}
      </div>
      {adding && <JobForm cid={cid} onClose={() => setAdding(false)} />}
    </section>
  );
}

function JobForm({ cid, job, onClose, onSaved }: { cid: string; job?: Job; onClose: () => void; onSaved?: () => void }) {
  const nav = useNavigate();
  const clients = useLoad(() => supabase.from('clients').select('id, name').eq('company_id', cid).is('voided_at', null).order('name'), [cid]);
  const people = useLoad(() => supabase.from('company_members').select('id, full_name, is_technician').eq('company_id', cid).eq('active', true).order('full_name'), [cid]);
  const [f, setF] = useState({
    client_id: job?.client_id ?? '', site_id: job?.site_id ?? '', title: job?.title ?? '', scope: job?.scope ?? '', client_po: job?.client_po ?? '',
    planned_start: job?.planned_start ?? '', planned_end: job?.planned_end ?? '', lead_member_id: job?.lead_member_id ?? '', status: job?.status ?? 'scheduled',
  });
  const sites = useLoad(() => f.client_id ? supabase.from('sites').select('id, name').eq('client_id', f.client_id).is('voided_at', null).order('name') : Promise.resolve({ data: [], error: null }), [f.client_id]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const row = { client_id: f.client_id, site_id: f.site_id || null, title: f.title.trim(), scope: f.scope || null, client_po: f.client_po || null,
      planned_start: f.planned_start || null, planned_end: f.planned_end || null, lead_member_id: f.lead_member_id || null, status: f.status };
    if (job) {
      const { error } = await supabase.from('jobs').update(row).eq('id', job.id);
      setBusy(false);
      if (error) setErr(friendlyError(error.message)); else onSaved?.();
      return;
    }
    const { data, error } = await supabase.from('jobs').insert({ ...row, company_id: cid }).select('id').single();
    if (!error && f.lead_member_id) await supabase.from('job_members').insert({ job_id: (data as { id: string }).id, member_id: f.lead_member_id, company_id: cid });
    setBusy(false);
    if (error) setErr(friendlyError(error.message)); else nav(`/jobs/${(data as { id: string }).id}`);
  }

  return (
    <Modal title={job ? `Edit ${job.job_number}` : 'New job'} onClose={onClose}
      footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={busy || !f.client_id || !f.title.trim()} onClick={save}>{job ? 'Save' : 'Create job'}</button></>}>
      {!job && <p className="muted small">The job number is assigned automatically when you save.</p>}
      <div className="grid2">
        <Field label="Client"><select value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value, site_id: '' })}>
          <option value="">Choose…</option>{((clients.data ?? []) as Client[]).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Site"><select value={f.site_id} onChange={(e) => setF({ ...f, site_id: e.target.value })} disabled={!f.client_id}>
          <option value="">—</option>{((sites.data ?? []) as Site[]).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
      </div>
      <Field label="Job title"><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Digester 3 nozzle welds — UT" /></Field>
      <Field label="Scope"><textarea rows={3} value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })} /></Field>
      <div className="grid2">
        <Field label="Client PO / ref."><input value={f.client_po} onChange={(e) => setF({ ...f, client_po: e.target.value })} /></Field>
        <Field label="Lead technician"><select value={f.lead_member_id} onChange={(e) => setF({ ...f, lead_member_id: e.target.value })}>
          <option value="">—</option>{((people.data ?? []) as Member[]).filter((p) => p.is_technician).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
        <Field label="Planned start"><input type="date" value={f.planned_start} onChange={(e) => setF({ ...f, planned_start: e.target.value })} /></Field>
        <Field label="Planned finish"><input type="date" value={f.planned_end} onChange={(e) => setF({ ...f, planned_end: e.target.value })} /></Field>
        <Field label="Status"><select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as JobStatus })}>
          {JOB_STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></Field>
      </div>
      <ErrorNote msg={err} />
    </Modal>
  );
}

interface TeamRow { id: string; member_id: string; voided_at: string | null; member: { full_name: string } | null }
interface AuditRow { id: number; table_name: string; action: string; changed_fields: string[] | null; reason: string | null; at: string; user_name: string | null; new_row: Record<string, unknown>; old_row: Record<string, unknown> | null }

export function JobDetail() {
  const { id } = useParams();
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const isOffice = hasRole('admin', 'manager', 'office');
  const [modal, setModal] = useState<null | 'edit' | 'team' | 'report'>(null);
  const job = useLoad(() => supabase.from('jobs').select('*, client:clients(name, requires_voc), site:sites(name, address, requires_voc), lead:company_members!lead_member_id(full_name)').eq('id', id!).maybeSingle(), [id]);
  const team = useLoad(() => supabase.from('job_members').select('id, member_id, voided_at, member:company_members!member_id(full_name)').eq('job_id', id!).is('voided_at', null), [id]);
  const reports = useLoad(() => supabase.from('reports').select('id, report_number, title, status, revision').eq('job_id', id!).is('voided_at', null).order('report_number'), [id]);
  const history = useLoad(() => supabase.from('audit_entries').select('id, table_name, action, changed_fields, reason, at, user_name, new_row, old_row').eq('record_id', id!).order('id', { ascending: false }), [id]);
  const j = job.data as (Job & { client: { name: string; requires_voc: boolean } | null; site: { name: string; address: string | null; requires_voc: boolean | null } | null }) | null;
  if (job.loading && !j) return <p className="muted">Loading…</p>;
  if (!j) return <Empty>Job not found. <Link to="/jobs">Back</Link></Empty>;
  const vocNeeded = j.site?.requires_voc ?? j.client?.requires_voc;
  const reloadAll = () => { job.reload(); team.reload(); history.reload(); };

  async function setStatus(s: JobStatus) {
    await supabase.from('jobs').update({ status: s }).eq('id', j!.id);
    reloadAll();
  }

  return (
    <section>
      <p className="crumbs"><Link to="/jobs">Jobs</Link> ›</p>
      <PageHeader title={`${j.job_number} — ${j.title}`}
        sub={<><Link to={`/clients/${j.client_id}`}>{j.client?.name}</Link>{j.site && ` · ${j.site.name}`} {vocNeeded && <Badge tone="accent">VoC required</Badge>}</>}
        actions={isOffice && <>
          <button className="ghost" onClick={() => setModal('edit')}>Edit</button>
          <VoidButton what="job" label="Cancel job" onVoid={async (r) => { const { error } = await voidRecord('jobs', j.id, r); if (!error) reloadAll(); return friendlyError(error?.message); }} />
        </>} />

      <OfflineReady jobId={j.id} />
      <div className="card statusbar">
        <span className="muted small">Status</span>
        <div className="steps">
          {JOB_STATUSES.filter((s) => s.key !== 'cancelled').map((s) => (
            <button key={s.key} className={`step ${j.status === s.key ? 'on' : ''}`} onClick={() => setStatus(s.key)} disabled={j.status === s.key}>{s.label}</button>
          ))}
        </div>
      </div>

      <div className="grid2">
        <div className="card">
          <h3>Details</h3>
          <dl className="dl">
            <dt>Client PO</dt><dd>{j.client_po ?? '—'}</dd>
            <dt>Planned</dt><dd>{fmtDate(j.planned_start)} → {fmtDate(j.planned_end)}</dd>
            <dt>Lead</dt><dd>{j.lead?.full_name ?? '—'}</dd>
            <dt>Site address</dt><dd>{j.site?.address ?? '—'}</dd>
          </dl>
          {j.scope && <><h4>Scope</h4><p className="pre">{j.scope}</p></>}
        </div>
        <div className="card">
          <div className="pagehead"><h3>Team</h3>{isOffice && <button className="ghost small" onClick={() => setModal('team')}>+ Add</button>}</div>
          {((team.data ?? []) as TeamRow[]).length === 0 && <p className="muted">Nobody assigned.</p>}
          {((team.data ?? []) as TeamRow[]).map((t) => (
            <div key={t.id} className="teamrow">
              <Link to={`/people/${t.member_id}`}>{t.member?.full_name}</Link>
              {isOffice && <VoidButton what="from job" label="Remove" onVoid={async (r) => { const { error } = await voidRecord('job_members', t.id, r); if (!error) team.reload(); return friendlyError(error?.message); }} />}
            </div>
          ))}
        </div>
      </div>

      <JobPack jobId={j.id} companyId={cid} onTeam={((team.data ?? []) as TeamRow[]).some((t) => t.member_id === current!.id)} />

      <div className="card">
        <div className="pagehead"><h3>Reports</h3><button className="ghost small" onClick={() => setModal('report')}>+ New report</button></div>
        {((reports.data ?? []) as Report[]).length === 0 && <p className="muted">No reports yet. Once results are completed, create one combined report (or one per technique).</p>}
        <ul className="plain">{((reports.data ?? []) as Report[]).map((x) => (
          <li key={x.id} className="line"><Link to={`/reports/${x.id}`}><span className="jobno">{x.report_number}</span> {x.title}</Link><ReportStatusBadge s={x.status} rev={x.revision} /></li>))}</ul>
      </div>

      <JobCommercial jobId={j.id} />
      <JobTime jobId={j.id} />

      <div className="card">
        <h3>History</h3>
        <ul className="history">
          {((history.data ?? []) as AuditRow[]).map((h) => (
            <li key={h.id}>
              <span className="muted small">{fmtDateTime(h.at)}</span> <strong>{h.user_name ?? 'System'}</strong>{' '}
              {h.action === 'INSERT' ? 'created the job' : h.action === 'VOID' ? 'cancelled the job' : `changed ${describe(h)}`}
              {h.reason && <span className="muted"> — {h.reason}</span>}
            </li>
          ))}
        </ul>
      </div>

      {modal === 'edit' && <JobForm cid={cid} job={j} onClose={() => setModal(null)} onSaved={() => { setModal(null); reloadAll(); }} />}
      {modal === 'report' && <NewReport jobId={j.id} companyId={cid} jobTitle={j.title} onClose={() => { setModal(null); reports.reload(); }} />}
      {modal === 'team' && <AddTeam cid={cid} jobId={j.id} existing={((team.data ?? []) as TeamRow[]).map((t) => t.member_id)} onClose={() => setModal(null)} onSaved={() => { setModal(null); team.reload(); }} />}
    </section>
  );
}

const FIELD_LABELS: Record<string, string> = { status: 'status', title: 'title', scope: 'scope', client_po: 'client PO', planned_start: 'planned start', planned_end: 'planned finish', lead_member_id: 'lead technician', site_id: 'site', client_id: 'client', locked_at: 'lock' };
function describe(h: AuditRow) {
  const f = (h.changed_fields ?? []).filter((x) => x !== 'updated_at');
  if (f.length === 1 && f[0] === 'status') return `status to ${JOB_STATUSES.find((s) => s.key === h.new_row.status)?.label ?? h.new_row.status}`;
  return f.map((x) => FIELD_LABELS[x] ?? x.replace(/_/g, ' ')).join(', ');
}

function AddTeam({ cid, jobId, existing, onClose, onSaved }: { cid: string; jobId: string; existing: string[]; onClose: () => void; onSaved: () => void }) {
  const people = useLoad(() => supabase.from('company_members').select('id, full_name, is_technician').eq('company_id', cid).eq('active', true).order('full_name'), [cid]);
  const [pick, setPick] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    const { error } = await supabase.from('job_members').insert(pick.map((member_id) => ({ job_id: jobId, member_id, company_id: cid })));
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  const avail = ((people.data ?? []) as Member[]).filter((p) => !existing.includes(p.id));
  return (
    <Modal title="Add to team" onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button disabled={!pick.length} onClick={save}>Add {pick.length || ''}</button></>}>
      {avail.length === 0 && <p className="muted">Everyone is already on this job.</p>}
      {avail.map((p) => (
        <label key={p.id} className="check"><input type="checkbox" checked={pick.includes(p.id)} onChange={(e) => setPick(e.target.checked ? [...pick, p.id] : pick.filter((x) => x !== p.id))} /> {p.full_name}{!p.is_technician && <span className="muted small"> (office)</span>}</label>
      ))}
      <ErrorNote msg={err} />
    </Modal>
  );
}
