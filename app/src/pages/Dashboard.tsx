import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, type Job } from '../lib/data';
import { daysUntil, fmtDate, today } from '../lib/format';
import { Badge, Empty, ExpiryBadge, PageHeader } from '../components/ui';
import { StatusBadge } from './Clients';
import ManagerOverview from './ManagerOverview';
import GettingStarted from './GettingStarted';

import { CHANGE_LABEL, type ChangeType } from '../reports/types';
import { InstallNudge } from './GetApp';
interface PackChange { id: string; job_id: string; job_number: string; method_code: string; scope: string; change_type: ChangeType; change_reason: string; changed_at: string; changed_by_name: string | null; related_method: string | null }
interface Queued { report_id: string; report_number: string; title: string; job_number: string; submitted_at: string; prepared_by: string | null; assigned: boolean }
interface Expiring { company_id: string; member_id: string; kind: string; label: string; expires_on: string }

export default function Dashboard() {
  const { current, hasModule, hasRole } = useSession();
  const manager = hasRole('admin', 'manager', 'office');
  const cid = current!.company_id;
  const horizon = new Date(Date.now() + 60 * 86_400_000).toLocaleDateString('en-CA');
  const expiring = useLoad(() => supabase.from('expiring_items').select('*').eq('company_id', cid), [cid]);
  const people = useLoad(() => supabase.from('company_members').select('id, full_name, active').eq('company_id', cid), [cid]);
  const jobs = useLoad(() => supabase.from('jobs').select('*, client:clients(name), site:sites(name)').eq('company_id', cid).is('voided_at', null)
    .in('status', ['scheduled', 'in_progress', 'reporting', 'review']).order('planned_start', { ascending: true }), [cid]);
  const equipment = useLoad(() => hasModule('equipment')
    ? supabase.from('equipment_status_now').select('id, category, serial_no, asset_no, cal_due_on, cal_status, usable').eq('company_id', cid).is('voided_at', null).neq('cal_status', 'current')
    : Promise.resolve({ data: [], error: null }), [cid, hasModule('equipment')]);

  const queue = useLoad(() => current!.can_review_reports ? supabase.rpc('review_queue', { p_company: cid }) : Promise.resolve({ data: [], error: null }), [cid, current!.can_review_reports]);
  const changes = useLoad(() => supabase.from('pack_changes_to_review').select('*').eq('company_id', cid).order('changed_at', { ascending: false }), [cid]);
  const names = new Map(((people.data ?? []) as { id: string; full_name: string; active: boolean }[]).map((p) => [p.id, p]));
  const latest = new Map<string, Expiring>();
  for (const e of (expiring.data ?? []) as Expiring[]) {
    const k = `${e.member_id}|${e.kind}|${e.label}`;
    if (!latest.has(k) || latest.get(k)!.expires_on < e.expires_on) latest.set(k, e);
  }
  // A renewed certificate supersedes the old one, so only the latest per item counts.
  const exp = [...latest.values()].filter((e) => e.expires_on <= horizon && names.get(e.member_id)?.active !== false)
    .sort((a, b) => a.expires_on.localeCompare(b.expires_on));
  const all = (jobs.data ?? []) as Job[];
  const byStatus = (s: string) => all.filter((j) => j.status === s);
  const kindLabel: Record<string, string> = { qualification: 'Cert', voc: 'VoC', eye_test: 'Eye test' };

  return (
    <section>
      <PageHeader title={`Good ${greeting()}`} sub={`${current!.company.name} · ${fmtDate(today())}`} />
      <InstallNudge />
      {manager && <GettingStarted cid={cid} />}
      {manager && <ManagerOverview cid={cid} />}
      <div className="stats">
        <Link to="/jobs" className="stat card"><b>{byStatus('in_progress').length}</b><span>In progress</span></Link>
        <Link to="/jobs" className="stat card"><b>{byStatus('scheduled').length}</b><span>Scheduled</span></Link>
        <Link to="/jobs" className="stat card"><b>{byStatus('reporting').length + byStatus('review').length}</b><span>Reporting / review</span></Link>
        <Link to="/people" className="stat card"><b className={exp.some((e) => daysUntil(e.expires_on)! < 0) ? 'bad' : exp.length ? 'amber' : ''}>{exp.length}</b><span>Expired or due in 60 days</span></Link>
      </div>

      {((queue.data ?? []) as Queued[]).length > 0 && (
        <div className="card attention review-queue">
          <h3>Reports waiting for your review <Badge tone="amber">{(queue.data as Queued[]).length}</Badge></h3>
          <ul className="plain">{((queue.data ?? []) as Queued[]).map((q) => (
            <li key={q.report_id} className="line">
              <span><Link to={`/reports/${q.report_id}`}><strong>{q.report_number}</strong></Link> {q.title}
                <div className="muted small">{q.prepared_by && `From ${q.prepared_by} · `}submitted {fmtDate(q.submitted_at)}{q.assigned ? ' · assigned to you' : ' · any authorised reviewer'}</div></span>
            </li>))}</ul>
        </div>
      )}

      {((changes.data ?? []) as PackChange[]).length > 0 && (
        <div className="card attention">
          <h3>Job pack changes from site <Badge tone="amber">{(changes.data as PackChange[]).length} to review</Badge></h3>
          <p className="muted small">Technicians changed what was planned. Check the quote or follow up with the client, then mark each as reviewed on the job.</p>
          <ul className="plain">{((changes.data ?? []) as PackChange[]).map((c) => (
            <li key={c.id} className="line">
              <span><Link to={`/jobs/${c.job_id}`}><span className="jobno">{c.job_number}</span></Link> <strong>{CHANGE_LABEL[c.change_type]}{c.change_type === 'technique_change' && c.related_method && ` ${c.related_method} → ${c.method_code}`}</strong>{c.change_type !== 'technique_change' && ` · ${c.method_code}`} — {c.scope}
                <div className="muted small">“{c.change_reason}” — {c.changed_by_name}, {fmtDate(c.changed_at)}</div></span>
            </li>))}</ul>
        </div>
      )}

      <div className="grid2">
        <div className="card">
          <h3>Expiring and expired</h3>
          {exp.length === 0 ? <Empty>Nothing due in the next 60 days.</Empty> : (
            <ul className="plain">
              {exp.map((e) => (
                <li key={`${e.member_id}${e.kind}${e.label}`} className="line">
                  <span><Link to={`/people/${e.member_id}`}>{names.get(e.member_id)?.full_name ?? '…'}</Link> <span className="muted small">{e.kind === 'eye_test' ? 'Eye test' : `${kindLabel[e.kind] ?? e.kind}: ${e.label}`}</span></span>
                  <ExpiryBadge date={e.expires_on} />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="card">
          <h3>Open jobs</h3>
          {all.length === 0 ? <Empty>No open jobs.</Empty> : (
            <ul className="plain">
              {all.slice(0, 10).map((j) => (
                <li key={j.id} className="line">
                  <span><Link to={`/jobs/${j.id}`}><span className="jobno">{j.job_number}</span> {j.title}</Link> <span className="muted small">{j.client?.name}</span></span>
                  <StatusBadge s={j.status} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {hasModule('equipment') && ((equipment.data ?? []) as unknown[]).length > 0 && (
        <div className="card">
          <h3>Equipment calibration</h3>
          <ul className="plain">
            {((equipment.data ?? []) as { id: string; category: string; serial_no: string; asset_no: string | null; cal_due_on: string | null; usable: boolean }[]).map((e) => (
              <li key={e.id} className="line">
                <span>{e.category} <span className="muted small">{e.asset_no ?? ''} S/N {e.serial_no}</span></span>
                {e.cal_due_on ? <ExpiryBadge date={e.cal_due_on} warnDays={30} /> : <Badge tone="bad">No calibration</Badge>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
}
