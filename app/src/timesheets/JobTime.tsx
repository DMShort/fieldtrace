import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, type Member } from '../lib/data';
import { ACTIVITIES, fmtHours, jobHours, type TimeEntry } from './time';

/** Hours booked to a job, by person and activity (managers and office). */
export default function JobTime({ jobId }: { jobId: string }) {
  const { current, hasModule, hasRole } = useSession();
  const show = hasModule('timesheets') && hasRole('admin', 'manager', 'office');
  const entries = useLoad(() => show ? supabase.from('time_entries').select('*').eq('job_id', jobId).is('voided_at', null) : Promise.resolve({ data: [], error: null }), [jobId, show]);
  const people = useLoad(() => supabase.from('company_members').select('id, full_name').eq('company_id', current!.company_id), [current!.company_id]);
  if (!show) return null;
  const list = (entries.data ?? []) as TimeEntry[];
  const rows = jobHours(list);
  const names = new Map(((people.data ?? []) as Member[]).map((p) => [p.id, p.full_name]));
  const acts = ACTIVITIES.filter((a) => a.key !== 'break' && rows.some((r) => r.activity === a.key));
  const members = [...new Set(rows.map((r) => r.member_id))];
  const cell = (m: string | null, a: string | null) => rows.filter((r) => (!m || r.member_id === m) && (!a || r.activity === a)).reduce((s, r) => s + r.hours, 0);
  const approved = list.filter((e) => e.status === 'approved' && e.activity !== 'break').length;
  return (
    <div className="card job-time">
      <h3>Time on this job</h3>
      {rows.length === 0 ? <p className="muted">No time booked yet.</p> : (<>
        <table className="tbl">
          <thead><tr><th>Technician</th>{acts.map((a) => <th key={a.key} className="num">{a.label}</th>)}<th className="num">Total</th></tr></thead>
          <tbody>
            {members.map((m) => <tr key={m}><td>{names.get(m)}</td>{acts.map((a) => <td key={a.key} className="num">{fmtHours(cell(m, a.key))}</td>)}<td className="num"><strong>{fmtHours(cell(m, null))}</strong></td></tr>)}
            <tr><td><strong>Total</strong></td>{acts.map((a) => <td key={a.key} className="num"><strong>{fmtHours(cell(null, a.key))}</strong></td>)}<td className="num"><strong>{fmtHours(cell(null, null))}</strong></td></tr>
          </tbody>
        </table>
        <p className="muted small">{approved} of {list.filter((e) => e.activity !== 'break').length} entries approved.</p>
      </>)}
    </div>
  );
}
