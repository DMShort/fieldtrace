// Manager overview on the dashboard: reporting backlog, hours this week, money owed. One RPC, figures computed in the
// database (company time zone, latest cert per item, money only for people who can see prices).
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useLoad } from '../lib/data';
import { fmtDate } from '../lib/format';
import { money } from '../commercial/common';
import { Badge, Empty } from '../components/ui';

interface Overview {
  today: string; week_start: string; report_days: number;
  jobs: Record<string, number>;
  reporting: { unreported: number; unreported_overdue: number; draft: number; awaiting_review: number; oldest_review: string | null; approved_not_issued: number; issued_30d: number; turnaround_days: number | null;
    unreported_list: { job_id: string; job_number: string; title: string; worksheets: number; oldest: string }[] };
  hours: { total: number; running: number; to_approve: number; people: { member_id: string; name: string; total: number; on_site: number; travel: number; reporting: number; running: boolean; unapproved: number }[] };
  people: { expired: number; due_30d: number };
  money: null | { owing: number; owing_count: number; overdue: number; overdue_count: number; paid_month: number; invoiced_month: number; drafts: number; quotes_open: number; quotes_open_value: number; won_30d: number; unbilled_hours: number;
    overdue_list: { id: string; number: string; client: string; total: number; due_date: string; days: number }[] };
}

const daysAgo = (iso: string, today: string) => Math.max(0, Math.round((Date.parse(today) - Date.parse(iso.slice(0, 10))) / 86_400_000));
const h = (n: number) => `${Number(n).toFixed(1)} h`;

export default function ManagerOverview({ cid }: { cid: string }) {
  const o = useLoad(() => supabase.rpc('manager_dashboard', { p_company: cid }), [cid]);
  const d = o.data as Overview | null;
  if (!d) return null;
  // Nothing to show until there's work in the system: the getting-started list does that job.
  if (!Object.values(d.jobs).some((n) => n > 0)) return null;
  const r = d.reporting, m = d.money;
  return (
    <div className="overview">
      <div className="stats">
        <Link to="/reports" className="stat card"><b className={r.unreported_overdue ? 'bad' : r.unreported ? 'amber' : ''}>{r.unreported}</b>
          <span>Jobs' fieldwork not yet reported{r.unreported_overdue ? ` · ${r.unreported_overdue} over ${d.report_days} days` : ''}</span></Link>
        <Link to="/reports" className="stat card"><b className={r.awaiting_review ? 'amber' : ''}>{r.awaiting_review}</b>
          <span>Reports waiting for review{r.oldest_review ? ` · oldest ${daysAgo(r.oldest_review, d.today)} d` : ''}</span></Link>
        <Link to="/timesheets" className="stat card"><b>{Number(d.hours.total).toFixed(0)}</b><span>Hours this week{d.hours.to_approve ? ` · ${d.hours.to_approve} entries to approve` : ''}</span></Link>
        {m ? <Link to="/commercial" className="stat card"><b className={m.overdue_count ? 'bad' : ''}>{money(m.owing)}</b>
              <span>Owed to you{m.overdue_count ? ` · ${money(m.overdue)} overdue` : ''}</span></Link>
           : <Link to="/reports" className="stat card"><b>{r.issued_30d}</b><span>Reports issued, last 30 days</span></Link>}
      </div>

      <div className="grid2">
        <div className="card">
          <h3>Reporting</h3>
          <dl className="kv">
            <dt>Draft reports</dt><dd>{r.draft}</dd>
            <dt>Approved, not yet issued</dt><dd>{r.approved_not_issued ? <Badge tone="amber">{r.approved_not_issued}</Badge> : 0}</dd>
            <dt>Issued, last 30 days</dt><dd>{r.issued_30d}</dd>
            <dt>Fieldwork to issue (90-day average)</dt><dd>{r.turnaround_days === null ? '—' : `${r.turnaround_days} days`}</dd>
          </dl>
          {r.unreported_list.length > 0 && <>
            <h4>Fieldwork waiting for a report</h4>
            <ul className="plain">{r.unreported_list.map((u) => {
              const age = daysAgo(u.oldest, d.today);
              return (<li key={u.job_id} className="line">
                <span><Link to={`/jobs/${u.job_id}`}><span className="jobno">{u.job_number}</span> {u.title}</Link> <span className="muted small">{u.worksheets} worksheet{u.worksheets === 1 ? '' : 's'}</span></span>
                <Badge tone={age > d.report_days ? 'bad' : age > 1 ? 'amber' : 'ok'}>{age === 0 ? 'today' : `${age} d`}</Badge></li>);
            })}</ul></>}
        </div>

        <div className="card">
          <h3>Hours this week <span className="muted small">from {fmtDate(d.week_start)}</span></h3>
          {d.hours.people.length === 0 ? <Empty>No time recorded this week yet.</Empty> : (
            <table className="tbl compact hours-week">
              <thead><tr><th>Person</th><th className="num">On site</th><th className="num">Travel</th><th className="num">Reporting</th><th className="num">Total</th></tr></thead>
              <tbody>{d.hours.people.map((p) => (
                <tr key={p.member_id}><td>{p.name}{p.running && <Badge tone="ok">on the clock</Badge>}{p.unapproved > 0 && <span className="muted small"> · {p.unapproved} unapproved</span>}</td>
                  <td className="num">{h(p.on_site)}</td><td className="num">{h(p.travel)}</td><td className="num">{h(p.reporting)}</td><td className="num"><b>{h(p.total)}</b></td></tr>))}</tbody>
            </table>)}
          {(d.people.expired > 0 || d.people.due_30d > 0) && <p className="small"><Link to="/people">{d.people.expired > 0 && <Badge tone="bad">{d.people.expired} expired</Badge>} {d.people.due_30d > 0 && <Badge tone="amber">{d.people.due_30d} due in 30 days</Badge>}</Link> certs, VoCs and eye tests</p>}
        </div>
      </div>

      {m && (
        <div className="card">
          <h3>Money</h3>
          <div className="money-grid">
            <div><span className="muted small">Invoiced this month</span><b>{money(m.invoiced_month)}</b></div>
            <div><span className="muted small">Paid this month</span><b>{money(m.paid_month)}</b></div>
            <div><span className="muted small">Owed ({m.owing_count} invoice{m.owing_count === 1 ? '' : 's'})</span><b>{money(m.owing)}</b></div>
            <div><span className="muted small">Overdue</span><b className={m.overdue_count ? 'bad' : ''}>{money(m.overdue)}</b></div>
            <div><span className="muted small">Quotes awaiting a decision ({m.quotes_open})</span><b>{money(m.quotes_open_value)}</b></div>
            <div><span className="muted small">Quotes won, last 30 days</span><b>{money(m.won_30d)}</b></div>
            <div><span className="muted small">Approved hours not yet invoiced</span><b className={m.unbilled_hours > 0 ? 'amber' : ''}>{h(m.unbilled_hours)}</b></div>
            <div><span className="muted small">Draft invoices</span><b>{m.drafts}</b></div>
          </div>
          {m.overdue_list.length > 0 && <>
            <h4>Overdue invoices</h4>
            <ul className="plain">{m.overdue_list.map((i) => (
              <li key={i.id} className="line"><span><Link to={`/invoices/${i.id}`}><strong>{i.number}</strong></Link> {i.client} <span className="muted small">due {fmtDate(i.due_date)}</span></span>
                <span>{money(i.total)} <Badge tone="bad">{i.days} d late</Badge></span></li>))}</ul></>}
        </div>
      )}
    </div>
  );
}
