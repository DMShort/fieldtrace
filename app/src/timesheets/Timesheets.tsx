import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord, type Job, type Member } from '../lib/data';
import { fmtDate, fmtDateTime, today } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader, Tabs, VoidButton } from '../components/ui';
import {
  ACTIVITIES, PAY_COLUMNS, activityLabel, addDays, byDay, fmtClock, fmtElapsed, fmtHours, hours, jobHours, payrollCsv,
  sumDays, toCsv, toInstant, weekDays, weekStart, weekStatus, ymd, type Activity, type DayRow, type TimeEntry,
} from './time';

interface PayRules {
  id: string; company_id: string; ordinary_daily_hours: number; ot_first_hours: number; ot_first_rate: number; ot_after_rate: number;
  saturday_first_hours: number; saturday_first_rate: number; saturday_after_rate: number; sunday_rate: number; holiday_rate: number;
  travel_paid: boolean; week_starts: number;
}
interface Holiday { id: string; day: string; name: string }
type JobLite = Pick<Job, 'id' | 'job_number' | 'title' | 'status'>;

const STATUS_BADGE: Record<string, { tone: 'ok' | 'amber' | 'bad' | 'neutral' | 'accent'; label: string }> = {
  open: { tone: 'neutral', label: 'Not submitted' }, submitted: { tone: 'amber', label: 'Submitted' },
  approved: { tone: 'ok', label: 'Approved' }, mixed: { tone: 'amber', label: 'Part submitted' }, empty: { tone: 'neutral', label: 'No time' },
};

function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function useRules(cid: string) {
  return useLoad(() => supabase.from('pay_rules').select('*').eq('company_id', cid).maybeSingle(), [cid]);
}

function useJobs(cid: string) {
  const { current, hasRole } = useSession();
  const jobs = useLoad(() => supabase.from('jobs').select('id, job_number, title, status').eq('company_id', cid).is('voided_at', null)
    .in('status', ['scheduled', 'in_progress', 'reporting', 'review']).order('job_number', { ascending: false }), [cid]);
  const mine = useLoad(() => supabase.from('job_members').select('job_id').eq('member_id', current!.id).is('voided_at', null), [current!.id]);
  const all = (jobs.data ?? []) as JobLite[];
  const onJob = new Set(((mine.data ?? []) as { job_id: string }[]).map((m) => m.job_id));
  return hasRole('admin', 'manager', 'reviewer') ? all : all.filter((j) => onJob.has(j.id));
}

export default function Timesheets() {
  const { hasRole } = useSession();
  const manager = hasRole('admin', 'manager');
  const [tab, setTab] = useState<'mine' | 'approvals' | 'rules'>('mine');
  return (
    <section>
      <PageHeader title="Timesheets" sub="Tap what you're doing as you go. Submit each week; your manager approves it for payroll and invoicing." />
      {(manager || hasRole('office')) && (
        <div className="tabbar"><Tabs value={tab} onChange={setTab} tabs={[
          { key: 'mine', label: 'My time' }, { key: 'approvals', label: 'Approvals & export' },
          ...(manager ? [{ key: 'rules' as const, label: 'Pay rules' }] : []),
        ]} /></div>
      )}
      {tab === 'mine' && <MyTime />}
      {tab === 'approvals' && <Approvals />}
      {tab === 'rules' && manager && <RulesPage />}
    </section>
  );
}

// ── My time ───────────────────────────────────────────────────────────────────────────────────────

function MyTime() {
  const { current } = useSession();
  const cid = current!.company_id;
  const rules = useRules(cid);
  const ws = (rules.data as PayRules | null)?.week_starts ?? 1;
  const [week, setWeek] = useState(() => weekStart(today(), 1));
  useEffect(() => { setWeek((w) => weekStart(w, ws)); }, [ws]);
  const days = weekDays(week);
  const from = new Date(`${week}T00:00:00`).toISOString(), to = new Date(`${addDays(week, 7)}T00:00:00`).toISOString();

  const entries = useLoad(() => supabase.from('time_entries').select('*').eq('member_id', current!.id).is('voided_at', null)
    .gte('started_at', from).lt('started_at', to).order('started_at'), [current!.id, week]);
  const running = useLoad(() => supabase.from('time_entries').select('*').eq('member_id', current!.id).is('voided_at', null).is('ended_at', null).maybeSingle(), [current!.id]);
  const split = useLoad(() => supabase.rpc('timesheet_days', { p_company: cid, p_from: week, p_to: addDays(week, 6), p_member: current!.id }), [cid, week, current!.id]);
  const jobs = useJobs(cid);
  const jobName = new Map(jobs.map((j) => [j.id, j]));
  const allJobs = useLoad(() => supabase.from('jobs').select('id, job_number, title, status').eq('company_id', cid), [cid]);
  for (const j of (allJobs.data ?? []) as JobLite[]) if (!jobName.has(j.id)) jobName.set(j.id, j);

  const list = (entries.data ?? []) as TimeEntry[];
  const grouped = byDay(list);
  const splitRows = (split.data ?? []) as DayRow[];
  const splitBy = new Map(splitRows.map((r) => [r.day, r]));
  const totals = sumDays(splitRows);
  const status = weekStatus(list);
  const [editing, setEditing] = useState<TimeEntry | 'new' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reloadAll = () => { entries.reload(); running.reload(); split.reload(); };

  async function submit() {
    setErr(null);
    const { error } = await supabase.rpc('submit_week', { p_week_start: week });
    if (error) setErr(friendlyError(error.message)); else reloadAll();
  }

  return (<>
    <Timer running={running.data as TimeEntry | null} jobs={jobs} jobName={jobName} onChange={reloadAll} />

    <div className="wnav">
      <button className="ghost small" onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week">‹</button>
      <strong>Week of {fmtDate(week)}</strong>
      <button className="ghost small" onClick={() => setWeek(addDays(week, 7))} aria-label="Next week">›</button>
      {week !== weekStart(today(), ws) && <button className="ghost small" onClick={() => setWeek(weekStart(today(), ws))}>This week</button>}
      <Badge tone={STATUS_BADGE[status].tone}>{STATUS_BADGE[status].label}</Badge>
      <span className="grow" />
      <button className="ghost" onClick={() => setEditing('new')}>Add time</button>
      {(status === 'open' || status === 'mixed') && list.some((e) => e.status === 'open') && <button onClick={submit}>Submit week</button>}
    </div>
    <ErrorNote msg={err} />

    <div className="ts-days">
      {days.map((d) => {
        const es = grouped.get(d) ?? [];
        const s = splitBy.get(d);
        return (
          <div key={d} className={`card ts-day${d === today() ? ' today' : ''}`}>
            <div className="ts-dayhead">
              <strong>{new Date(`${d}T12:00:00`).toLocaleDateString('en-AU', { weekday: 'short' })} {fmtDate(d)}</strong>
              {s && s.day_type !== 'weekday' && <Badge tone="accent">{s.day_type === 'holiday' ? 'Public holiday' : s.day_type === 'saturday' ? 'Saturday' : 'Sunday'}</Badge>}
              <span className="grow" />
              {s && <span className="muted small">{fmtHours(Number(s.worked))} h worked{Number(s.breaks) > 0 && ` · ${fmtHours(Number(s.breaks))} h break`}</span>}
            </div>
            {es.length === 0 ? <div className="muted small">No time</div> : (
              <table className="tbl ts-entries"><tbody>{es.map((e) => {
                const j = e.job_id ? jobName.get(e.job_id) : null;
                return (
                  <tr key={e.id} className={e.status === 'open' ? 'clickable' : ''} onClick={() => e.status === 'open' && e.ended_at && setEditing(e)}>
                    <td className="nowrap">{fmtClock(e.started_at)}–{e.ended_at ? fmtClock(e.ended_at) : <Badge tone="accent">running</Badge>}</td>
                    <td><span className={`act act-${e.activity}`}>{activityLabel(e.activity)}</span></td>
                    <td>{j ? <><span className="jobno">{j.job_number}</span> {j.title}</> : <span className="muted">—</span>}{e.notes && <div className="muted small">{e.notes}</div>}</td>
                    <td className="num">{fmtHours(hours(e))}</td>
                    <td>{e.status !== 'open' && <Badge tone={STATUS_BADGE[e.status].tone}>{STATUS_BADGE[e.status].label}</Badge>}{e.source === 'manual' && <span className="muted small"> manual</span>}</td>
                  </tr>);
              })}</tbody></table>
            )}
          </div>);
      })}
    </div>

    <div className="card">
      <h3>Week totals</h3>
      <table className="tbl ts-split">
        <thead><tr><th>Worked</th>{PAY_COLUMNS.map((c) => <th key={c.key} className="num">{c.label}</th>)}<th className="num">Travel</th></tr></thead>
        <tbody><tr><td><strong>{fmtHours(totals.worked)}</strong></td>{PAY_COLUMNS.map((c) => <td key={c.key} className="num">{fmtHours(totals[c.key])}</td>)}<td className="num">{fmtHours(totals.travel)}</td></tr></tbody>
      </table>
      <p className="muted small">Split by your company's pay rules. Breaks are unpaid.</p>
    </div>

    {editing && <EntryModal entry={editing === 'new' ? null : editing} jobs={jobs} defaultDay={days.includes(today()) ? today() : week}
      onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reloadAll(); }} />}
  </>);
}

function Timer({ running, jobs, jobName, onChange }: { running: TimeEntry | null; jobs: JobLite[]; jobName: Map<string, JobLite>; onChange: () => void }) {
  const [job, setJob] = useState<string>('');
  const [now, setNow] = useState(Date.now());
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (running?.job_id) setJob(running.job_id); }, [running?.job_id]);
  useEffect(() => { if (!job && jobs.length === 1) setJob(jobs[0].id); }, [jobs, job]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  async function start(a: Activity) {
    setErr(null);
    const def = ACTIVITIES.find((x) => x.key === a)!;
    if (def.needsJob && !job) { setErr(`Pick the job for ${def.label.toLowerCase()} time.`); return; }
    // No time sent: the server clock is used. With no signal the tap is queued with the time on this device.
    const { error } = await supabase.rpc('start_activity_at', { p_activity: a, p_job: def.needsJob || a === 'standby' ? job || null : null, p_at: null });
    if (error) setErr(friendlyError(error.message)); else onChange();
  }
  async function stop() { const { error } = await supabase.rpc('stop_activity_at', { p_at: null }); if (error) setErr(error.message); else onChange(); }
  const rj = running?.job_id ? jobName.get(running.job_id) : null;

  return (
    <div className="card ts-timer">
      <div className="ts-now">
        {running ? (<>
          <div className={`act act-${running.activity} big`}>{activityLabel(running.activity)}</div>
          <div className="ts-clock">{fmtElapsed(now - new Date(running.started_at).getTime())}</div>
          <div className="muted small">since {fmtClock(running.started_at)}{rj && <> · <span className="jobno">{rj.job_number}</span> {rj.title}</>}</div>
          <button className="ghost danger" onClick={stop}>Stop</button>
        </>) : <div className="muted">Not on the clock. Pick a job and tap what you're doing.</div>}
      </div>
      <div className="ts-controls">
        <label>Job
          <select value={job} onChange={(e) => setJob(e.target.value)}>
            <option value="">Choose a job…</option>
            {jobs.map((j) => <option key={j.id} value={j.id}>{j.job_number} — {j.title}</option>)}
          </select>
        </label>
        <div className="ts-buttons">
          {ACTIVITIES.map((a) => (
            <button key={a.key} className={`act-btn act-${a.key}${running?.activity === a.key && (!a.needsJob || running.job_id === job) ? ' on' : ''}`} onClick={() => start(a.key)}>{a.label}</button>
          ))}
        </div>
        <ErrorNote msg={err} />
      </div>
    </div>
  );
}

function EntryModal({ entry, jobs, defaultDay, onClose, onSaved }: { entry: TimeEntry | null; jobs: JobLite[]; defaultDay: string; onClose: () => void; onSaved: () => void }) {
  const { current } = useSession();
  const [day, setDay] = useState(entry ? ymd(new Date(entry.started_at)) : defaultDay);
  const [start, setStart] = useState(entry ? fmtClock(entry.started_at) : '07:00');
  const [end, setEnd] = useState(entry?.ended_at ? fmtClock(entry.ended_at) : '15:30');
  const [activity, setActivity] = useState<Activity>(entry?.activity ?? 'on_site');
  const [job, setJob] = useState(entry?.job_id ?? (jobs.length === 1 ? jobs[0].id : ''));
  const [notes, setNotes] = useState(entry?.notes ?? '');
  const [err, setErr] = useState<string | null>(null);
  const needsJob = ACTIVITIES.find((a) => a.key === activity)!.needsJob;
  const s = toInstant(day, start), e = toInstant(day, end, s);
  const h = (new Date(e).getTime() - new Date(s).getTime()) / 3_600_000;

  async function save() {
    setErr(null);
    if (needsJob && !job) { setErr('Pick the job.'); return; }
    const row = { started_at: s, ended_at: e, activity, job_id: needsJob || activity === 'standby' ? job || null : null, notes: notes.trim() || null };
    const { error } = entry
      ? await supabase.from('time_entries').update(row).eq('id', entry.id)
      : await supabase.from('time_entries').insert({ ...row, company_id: current!.company_id, member_id: current!.id, source: 'manual' });
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }

  return (
    <Modal title={entry ? 'Edit time' : 'Add time'} onClose={onClose} footer={<>
      {entry && <VoidButton what="this time entry" label="Remove" onVoid={async (r) => { const { error } = await voidRecord('time_entries', entry.id, r); if (!error) onSaved(); return error?.message; }} />}
      <span className="grow" /><button className="ghost" onClick={onClose}>Cancel</button><button onClick={save}>Save</button></>}>
      <div className="grid3">
        <Field label="Date"><input type="date" value={day} onChange={(ev) => setDay(ev.target.value)} /></Field>
        <Field label="Start"><input type="time" value={start} onChange={(ev) => setStart(ev.target.value)} /></Field>
        <Field label="Finish" hint={end <= start ? 'Next day (night shift)' : undefined}><input type="time" value={end} onChange={(ev) => setEnd(ev.target.value)} /></Field>
      </div>
      <Field label="Activity">
        <div className="ts-seg">{ACTIVITIES.map((a) => <button key={a.key} type="button" className={activity === a.key ? 'on' : 'ghost'} onClick={() => setActivity(a.key)}>{a.label}</button>)}</div>
      </Field>
      {(needsJob || activity === 'standby') && <Field label={needsJob ? 'Job' : 'Job (optional)'}>
        <select value={job} onChange={(ev) => setJob(ev.target.value)}><option value="">Choose a job…</option>
          {jobs.map((j) => <option key={j.id} value={j.id}>{j.job_number} — {j.title}</option>)}</select></Field>}
      <Field label="Notes"><input value={notes} onChange={(ev) => setNotes(ev.target.value)} placeholder="e.g. waited for permit, 2 h" /></Field>
      <p className="muted small">{fmtHours(h)} h</p>
      <ErrorNote msg={err} />
    </Modal>
  );
}

// ── Approvals & export ──────────────────────────────────────────────────────────────────────────────

function Approvals() {
  const { current, hasRole } = useSession();
  const cid = current!.company_id;
  const canApprove = hasRole('admin', 'manager');
  const rules = useRules(cid);
  const ws = (rules.data as PayRules | null)?.week_starts ?? 1;
  const [week, setWeek] = useState(() => addDays(weekStart(today(), 1), -7));
  const from = new Date(`${week}T00:00:00`).toISOString(), to = new Date(`${addDays(week, 7)}T00:00:00`).toISOString();
  const people = useLoad(() => supabase.from('company_members').select('id, full_name, employee_no, active').eq('company_id', cid), [cid]);
  const entries = useLoad(() => supabase.from('time_entries').select('*').eq('company_id', cid).is('voided_at', null).gte('started_at', from).lt('started_at', to).order('started_at'), [cid, week]);
  const split = useLoad(() => supabase.rpc('timesheet_days', { p_company: cid, p_from: week, p_to: addDays(week, 6) }), [cid, week]);
  const jobs = useLoad(() => supabase.from('jobs').select('id, job_number, title, status').eq('company_id', cid), [cid]);
  const jobMap = new Map(((jobs.data ?? []) as JobLite[]).map((j) => [j.id, j]));
  const names = new Map(((people.data ?? []) as Member[]).map((p) => [p.id, { name: p.full_name, employee_no: p.employee_no }]));
  const all = (entries.data ?? []) as TimeEntry[];
  const days = (split.data ?? []) as DayRow[];
  const memberIds = [...new Set(all.map((e) => e.member_id))].sort((a, b) => (names.get(a)?.name ?? '').localeCompare(names.get(b)?.name ?? ''));
  const [open, setOpen] = useState<string | null>(null);
  const [returning, setReturning] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reload = () => { entries.reload(); split.reload(); };
  useEffect(() => { setWeek((w) => weekStart(w, ws)); }, [ws]);

  async function approve(member: string) {
    setErr(null);
    const { error } = await supabase.rpc('review_week', { p_member: member, p_week_start: week, p_approve: true });
    if (error) setErr(friendlyError(error.message)); else reload();
  }
  const exportPayroll = () => download(`payroll-${week}.csv`, payrollCsv(days, names));
  const exportJobs = () => download(`job-hours-${week}.csv`, toCsv([['Job no.', 'Job', 'Employee', 'Activity', 'Hours'],
    ...jobHours(all).sort((a, b) => (jobMap.get(a.job_id)?.job_number ?? '').localeCompare(jobMap.get(b.job_id)?.job_number ?? ''))
      .map((r) => [jobMap.get(r.job_id)?.job_number ?? '', jobMap.get(r.job_id)?.title ?? '', names.get(r.member_id)?.name ?? '', activityLabel(r.activity), Math.round(r.hours * 100) / 100])]));
  const unapproved = all.filter((e) => e.status !== 'approved').length;

  return (<>
    <div className="wnav">
      <button className="ghost small" onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week">‹</button>
      <strong>Week of {fmtDate(week)}</strong>
      <button className="ghost small" onClick={() => setWeek(addDays(week, 7))} aria-label="Next week">›</button>
      <span className="grow" />
      <button className="ghost" onClick={exportJobs} disabled={!all.length}>Job hours CSV</button>
      <button className="ghost" onClick={exportPayroll} disabled={!days.length}>Payroll CSV</button>
    </div>
    {unapproved > 0 && all.length > 0 && <p className="muted small">{unapproved} entr{unapproved === 1 ? 'y is' : 'ies are'} not approved yet — the export marks them.</p>}
    <ErrorNote msg={err} />
    {!entries.loading && memberIds.length === 0 && <Empty>No time recorded this week.</Empty>}
    <table className="tbl ts-approvals">
      <thead><tr><th>Technician</th><th>Status</th><th className="num">Worked</th>{PAY_COLUMNS.map((c) => <th key={c.key} className="num">{c.label}</th>)}<th /></tr></thead>
      <tbody>{memberIds.map((m) => {
        const es = all.filter((e) => e.member_id === m);
        const st = weekStatus(es);
        const t = sumDays(days.filter((d) => d.member_id === m));
        const running = es.some((e) => !e.ended_at);
        return [
          <tr key={m} className="clickable" onClick={() => setOpen(open === m ? null : m)}>
            <td><strong>{names.get(m)?.name}</strong></td>
            <td><Badge tone={STATUS_BADGE[st].tone}>{STATUS_BADGE[st].label}</Badge>{running && <Badge tone="accent">on the clock</Badge>}</td>
            <td className="num"><strong>{fmtHours(t.worked)}</strong></td>
            {PAY_COLUMNS.map((c) => <td key={c.key} className="num">{fmtHours(t[c.key])}</td>)}
            <td className="nowrap" onClick={(ev) => ev.stopPropagation()}>
              {canApprove && es.some((e) => e.status === 'submitted') && m !== current!.id && (<>
                <button className="small" onClick={() => approve(m)}>Approve</button>{' '}
                <button className="small ghost" onClick={() => setReturning(m)}>Return</button></>)}
            </td>
          </tr>,
          open === m && <tr key={`${m}-d`} className="detail"><td colSpan={4 + PAY_COLUMNS.length}>
            <MemberWeek entries={es} jobMap={jobMap} days={days.filter((d) => d.member_id === m)} names={names} />
          </td></tr>,
        ];
      })}</tbody>
    </table>
    {returning && <ReturnModal member={returning} name={names.get(returning)?.name ?? ''} week={week} onClose={() => setReturning(null)} onDone={() => { setReturning(null); reload(); }} />}
  </>);
}

function MemberWeek({ entries, jobMap, days, names }: { entries: TimeEntry[]; jobMap: Map<string, JobLite>; days: DayRow[]; names: Map<string, { name: string }> }) {
  const g = byDay(entries);
  const approver = entries.find((e) => e.approved_by);
  return (
    <div className="ts-member">
      {[...g.entries()].map(([d, es]) => {
        const s = days.find((x) => x.day === d);
        return (
          <div key={d} className="ts-mday">
            <div className="muted small"><strong>{new Date(`${d}T12:00:00`).toLocaleDateString('en-AU', { weekday: 'short' })} {fmtDate(d)}</strong>{s && ` · ${fmtHours(Number(s.worked))} h`}{s && s.day_type !== 'weekday' && ` · ${s.day_type}`}</div>
            {es.map((e) => { const j = e.job_id ? jobMap.get(e.job_id) : null; return (
              <div key={e.id} className="small">{fmtClock(e.started_at)}–{e.ended_at ? fmtClock(e.ended_at) : '…'} <span className={`act act-${e.activity}`}>{activityLabel(e.activity)}</span> {j && <><Link to={`/jobs/${j.id}`} className="jobno">{j.job_number}</Link> {j.title}</>} {fmtHours(hours(e))} h{e.source === 'manual' && <span className="muted"> (manual)</span>}{e.notes && <span className="muted"> — {e.notes}</span>}</div>); })}
          </div>);
      })}
      {approver && <p className="muted small">Approved by {names.get(approver.approved_by!)?.name} {fmtDateTime(approver.approved_at)}</p>}
    </div>
  );
}

function ReturnModal({ member, name, week, onClose, onDone }: { member: string; name: string; week: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    const { error } = await supabase.rpc('review_week', { p_member: member, p_week_start: week, p_approve: false, p_reason: reason });
    if (error) setErr(friendlyError(error.message)); else onDone();
  }
  return (
    <Modal title={`Return ${name}'s timesheet`} onClose={onClose} footer={<><button className="ghost" onClick={onClose}>Cancel</button><button onClick={go} disabled={!reason.trim()}>Return</button></>}>
      <Field label="What needs changing?" hint="They'll see this, and it's kept in the audit trail."><input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <ErrorNote msg={err} />
    </Modal>
  );
}

// ── Pay rules ───────────────────────────────────────────────────────────────────────────────────────

function RulesPage() {
  const { current } = useSession();
  const cid = current!.company_id;
  const rules = useRules(cid);
  const hols = useLoad(() => supabase.from('public_holidays').select('id, day, name').eq('company_id', cid).is('voided_at', null).order('day'), [cid]);
  const [f, setF] = useState<PayRules | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [hDay, setHDay] = useState(''); const [hName, setHName] = useState('');
  useEffect(() => { if (rules.data) setF(rules.data as PayRules); }, [rules.data]);
  const upcoming = useMemo(() => ((hols.data ?? []) as Holiday[]).filter((h) => h.day >= addDays(today(), -60)), [hols.data]);
  if (!f) return null;
  const num = (k: keyof PayRules, label: string, hint?: string) => (
    <Field label={label} hint={hint}><input type="number" step="0.1" min="0" value={String(f[k])} onChange={(e) => setF({ ...f, [k]: e.target.value === '' ? 0 : Number(e.target.value) })} /></Field>);

  async function save() {
    setErr(null); setMsg(null);
    const { id: _id, company_id: _c, ...rest } = f!; void _id; void _c;
    const { error } = await supabase.from('pay_rules').update(rest).eq('company_id', cid);
    if (error) setErr(friendlyError(error.message)); else { setMsg('Saved. Pay splits use the new rules straight away.'); rules.reload(); }
  }
  async function addHoliday() {
    setErr(null);
    const { error } = await supabase.from('public_holidays').insert({ company_id: cid, day: hDay, name: hName.trim() });
    if (error) setErr(friendlyError(error.message)); else { setHDay(''); setHName(''); hols.reload(); }
  }

  return (
    <div className="grid2">
      <div className="card">
        <h3>Pay rules</h3>
        <p className="muted small">How worked hours are split for payroll. Every change is recorded in the audit trail.</p>
        <div className="grid2">
          {num('ordinary_daily_hours', 'Ordinary hours per weekday')}
          <Field label="Week starts on"><select value={f.week_starts} onChange={(e) => setF({ ...f, week_starts: Number(e.target.value) })}>
            {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>
          {num('ot_first_hours', 'Weekday OT hours at first rate')}
          {num('ot_first_rate', 'First OT rate', '× ordinary')}
          {num('ot_after_rate', 'OT rate after that', '× ordinary')}
          {num('saturday_first_hours', 'Saturday hours at first rate')}
          {num('saturday_first_rate', 'Saturday first rate')}
          {num('saturday_after_rate', 'Saturday rate after that')}
          {num('sunday_rate', 'Sunday rate')}
          {num('holiday_rate', 'Public holiday rate')}
        </div>
        <label className="check"><input type="checkbox" checked={f.travel_paid} onChange={(e) => setF({ ...f, travel_paid: e.target.checked })} /> Travel counts as worked time</label>
        <button onClick={save}>Save pay rules</button>
        {msg && <p className="okline">{msg}</p>}
        <ErrorNote msg={err} />
      </div>
      <div className="card">
        <h3>Public holidays</h3>
        <div className="inline-add">
          <input type="date" value={hDay} onChange={(e) => setHDay(e.target.value)} aria-label="Holiday date" />
          <input placeholder="Name, e.g. Boxing Day" value={hName} onChange={(e) => setHName(e.target.value)} aria-label="Holiday name" />
          <button onClick={addHoliday} disabled={!hDay || !hName.trim()}>Add</button>
        </div>
        {upcoming.length === 0 ? <Empty>No public holidays entered.</Empty> : (
          <table className="tbl"><tbody>{upcoming.map((h) => (
            <tr key={h.id}><td className="nowrap">{fmtDate(h.day)}</td><td>{h.name}</td>
              <td><VoidButton what={h.name} label="Remove" onVoid={async (r) => { const { error } = await voidRecord('public_holidays', h.id, r); hols.reload(); return error?.message; }} /></td></tr>))}</tbody></table>
        )}
      </div>
    </div>
  );
}
