// Scheduling board: people down the side, days across, bookings as bars. R&R days (from each person's roster) and
// leave are shaded. Each booking shows its problems (double-booked, on leave, rostered off, certificates, eye test,
// site VoC) — warnings for the planner, never blocks. Technicians see their own schedule.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { useLoad, friendlyError, voidRecord } from '../lib/data';
import { fmtDate, today } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader, VoidButton } from '../components/ui';
import './schedule.css';

interface Problem { kind: string; text: string }
interface Booking { id: string; job_id: string; member_id: string; starts_on: string; ends_on: string; shift: 'day' | 'night'; notes: string | null;
  job_number: string; title: string; job_status: string; client: string | null; site: string | null; problems: Problem[] }
interface Leave { id: string; starts_on: string; ends_on: string; kind: string; notes: string | null }
interface Person { member_id: string; name: string; methods: string[]; roster: string | null; off: string[]; leave: Leave[] }
interface Unstaffed { job_id: string; job_number: string; title: string; planned_start: string; planned_end: string | null; client: string | null; methods: string[] }
interface Board { from: string; to: string; planner: boolean; people: Person[]; bookings: Booking[]; unstaffed: Unstaffed[] }

// Dates as YYYY-MM-DD strings, worked in UTC so DST never shifts a day.
const toD = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => { const d = toD(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const diff = (a: string, b: string) => Math.round((toD(b).getTime() - toD(a).getTime()) / 86_400_000);
const monday = (s: string) => addDays(s, -((toD(s).getUTCDay() + 6) % 7));
const dow = (s: string) => toD(s).getUTCDay();
const short = (s: string) => toD(s).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const LEAVE: Record<string, string> = { annual: 'Annual leave', sick: 'Sick leave', training: 'Training', other: 'Away' };

/** Overlapping bookings for one person go on separate lanes. */
function lanes(bs: Booking[]) {
  const ends: string[] = []; const out = new Map<string, number>();
  for (const b of [...bs].sort((x, y) => x.starts_on.localeCompare(y.starts_on))) {
    let l = ends.findIndex((e) => e < b.starts_on);
    if (l < 0) { l = ends.length; ends.push(b.ends_on); } else ends[l] = b.ends_on;
    out.set(b.id, l);
  }
  return { lane: out, count: Math.max(1, ends.length) };
}

export default function Schedule() {
  const { current } = useSession();
  const cid = current!.company_id;
  const [from, setFrom] = useState(() => monday(today()));
  const [weeks, setWeeks] = useState(() => (window.innerWidth < 760 ? 1 : 2));
  const [view, setView] = useState<'board' | 'list'>(() => (window.innerWidth < 760 ? 'list' : 'board'));
  const [tick, setTick] = useState(0);
  const to = addDays(from, weeks * 7 - 1);
  const r = useLoad(() => supabase.rpc('schedule_board', { p_company: cid, p_from: from, p_to: to }), [cid, from, to, tick]);
  const b = r.data as Board | null;
  const [book, setBook] = useState<Partial<{ job_id: string; member_id: string; starts_on: string; ends_on: string }> | null>(null);
  const [open, setOpen] = useState<Booking | null>(null);
  const [person, setPerson] = useState<Person | null>(null);
  const reload = () => setTick((t) => t + 1);
  const days = useMemo(() => Array.from({ length: weeks * 7 }, (_, i) => addDays(from, i)), [from, weeks]);
  const t = today();
  const issues = b ? b.bookings.filter((x) => x.problems.length).length : 0;

  return (
    <section className="schedule">
      <PageHeader title={b && !b.planner ? 'My schedule' : 'Schedule'}
        sub={b?.planner ? 'Who’s on which job and when. Warnings show double bookings, leave, R&R days and certificates that won’t cover the job.' : 'The jobs you’re booked on.'}
        actions={b?.planner && <button onClick={() => setBook({ starts_on: t > from ? t : from })}>Book someone</button>} />
      <div className="toolbar sched-nav">
        <button className="ghost" aria-label="Earlier" onClick={() => setFrom(addDays(from, -7 * weeks))}>◀</button>
        <button className="ghost" onClick={() => setFrom(monday(t))}>This week</button>
        <button className="ghost" aria-label="Later" onClick={() => setFrom(addDays(from, 7 * weeks))}>▶</button>
        <strong className="sched-range">{short(from)} – {short(to)} {toD(to).getUTCFullYear()}</strong>
        <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} aria-label="Weeks shown">
          <option value={1}>1 week</option><option value={2}>2 weeks</option><option value={4}>4 weeks</option></select>
        <select value={view} onChange={(e) => setView(e.target.value as 'board' | 'list')} aria-label="View">
          <option value="board">Board</option><option value="list">List</option></select>
        {issues > 0 && <Badge tone="amber">{issues} booking{issues === 1 ? '' : 's'} with warnings</Badge>}
      </div>
      <ErrorNote msg={r.error} />

      {b?.planner && b.unstaffed.length > 0 && (
        <div className="card unstaffed">
          <h3>Jobs needing people</h3>
          <ul className="plain">{b.unstaffed.map((u) => (
            <li key={u.job_id} className="line">
              <span><Link to={`/jobs/${u.job_id}`}><span className="jobno">{u.job_number}</span> {u.title}</Link>
                <span className="muted small"> · {u.client} · {fmtDate(u.planned_start)}{u.planned_end && u.planned_end !== u.planned_start ? ` – ${fmtDate(u.planned_end)}` : ''}{u.methods.length ? ` · ${u.methods.join(', ')}` : ''}</span></span>
              <button className="ghost small" onClick={() => setBook({ job_id: u.job_id, starts_on: u.planned_start, ends_on: u.planned_end ?? u.planned_start })}>Book</button>
            </li>))}</ul>
        </div>)}

      {b && (b.people.length === 0 ? <Empty>No technicians yet. Add people under Technicians.</Empty>
        : view === 'board' ? (
          <div className="sched-scroll">
            <div className="sched-grid" style={{ gridTemplateColumns: `minmax(150px, 190px) repeat(${days.length}, minmax(${weeks === 4 ? 26 : 38}px, 1fr))`,
              minWidth: `${150 + days.length * (weeks === 4 ? 26 : 38)}px` }}>
              <div className="sg-corner" />
              {days.map((d) => <div key={d} className={`sg-day${dow(d) % 6 === 0 ? ' wkend' : ''}${d === t ? ' today' : ''}`}>
                <span>{toD(d).toLocaleDateString('en-AU', { weekday: 'narrow', timeZone: 'UTC' })}</span><b>{toD(d).getUTCDate()}</b></div>)}
              {b.people.map((p) => {
                const mine = b.bookings.filter((x) => x.member_id === p.member_id);
                const { lane, count } = lanes(mine);
                const off = new Set(p.off);
                const onLeave = (d: string) => p.leave.find((l) => l.starts_on <= d && l.ends_on >= d);
                return (
                  <div key={p.member_id} className="sg-row" style={{ gridColumn: `1 / span ${days.length + 1}`, gridTemplateColumns: 'subgrid', gridTemplateRows: `repeat(${count}, 34px)` }}>
                    <button className="sg-name" style={{ gridRow: `1 / span ${count}` }} disabled={!b.planner} onClick={() => setPerson(p)} title={b.planner ? 'Roster and leave' : undefined}>
                      <strong>{p.name}</strong><span className="muted small">{p.roster ? `${p.roster} · ` : ''}{p.methods.join(' ') || 'no current certs'}</span></button>
                    {days.map((d, i) => {
                      const lv = onLeave(d);
                      return <div key={d} className={`sg-cell${dow(d) % 6 === 0 ? ' wkend' : ''}${off.has(d) ? ' off' : ''}${lv ? ' leave' : ''}${d === t ? ' today' : ''}`}
                        style={{ gridColumn: i + 2, gridRow: `1 / span ${count}` }} title={lv ? LEAVE[lv.kind] : off.has(d) ? 'R&R' : undefined}
                        onClick={() => b.planner && setBook({ member_id: p.member_id, starts_on: d, ends_on: d })}>
                        {lv && i === Math.max(0, diff(from, lv.starts_on)) && <span className="sg-leave">{LEAVE[lv.kind]}</span>}</div>;
                    })}
                    {mine.map((x) => {
                      const s = Math.max(0, diff(from, x.starts_on)), e = Math.min(days.length - 1, diff(from, x.ends_on));
                      return <button key={x.id} className={`sg-bar${x.problems.length ? ' warn' : ''}${x.shift === 'night' ? ' night' : ''}`}
                        style={{ gridColumn: `${s + 2} / ${e + 3}`, gridRow: (lane.get(x.id) ?? 0) + 1 }} onClick={() => setOpen(x)}
                        title={`${x.job_number} ${x.title}${x.problems.length ? `\n⚠ ${x.problems.map((q) => q.text).join('\n⚠ ')}` : ''}`}>
                        {x.problems.length > 0 && <span className="sg-warn">⚠{x.problems.length}</span>}{x.shift === 'night' && '☾ '}<b>{x.job_number}</b> <span>{x.title}</span></button>;
                    })}
                  </div>);
              })}
            </div>
            <p className="muted small sched-key"><span className="k off" /> R&R (from roster) <span className="k leave" /> Leave <span className="k warn" /> Booking with warnings <span className="k night" /> Night shift{b.planner && ' · Tap an empty day to book someone, a name for their roster and leave.'}</p>
          </div>)
        : <Agenda b={b} onOpen={setOpen} />)}

      {book && b && <BookingForm cid={cid} board={b} init={book} onClose={() => setBook(null)} onSaved={() => { setBook(null); reload(); }} />}
      {open && b && <BookingDetail x={open} planner={b.planner} name={b.people.find((p) => p.member_id === open.member_id)?.name ?? ''}
        onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
      {person && <RosterLeave cid={cid} p={person} onClose={() => setPerson(null)} onSaved={reload} />}
    </section>
  );
}

function Agenda({ b, onOpen }: { b: Board; onOpen: (x: Booking) => void }) {
  const name = (id: string) => b.people.find((p) => p.member_id === id)?.name ?? '';
  if (!b.bookings.length) return <Empty>Nothing booked in these dates.</Empty>;
  return (
    <div className="list agenda">{b.bookings.map((x) => (
      <button key={x.id} className="row card" onClick={() => onOpen(x)}>
        <div className="row-main"><span className="jobno">{x.job_number}</span> <strong>{x.title}</strong>
          <div className="muted small">{fmtDate(x.starts_on)}{x.ends_on !== x.starts_on && ` – ${fmtDate(x.ends_on)}`} · {x.shift === 'night' ? 'night shift' : 'day shift'}{b.planner && ` · ${name(x.member_id)}`}{x.site && ` · ${x.site}`}</div>
          {x.problems.length > 0 && <ul className="plain small warn-list">{x.problems.map((q, i) => <li key={i}>⚠ {q.text}</li>)}</ul>}
        </div>
      </button>))}</div>
  );
}

function Problems({ list }: { list: Problem[] | null }) {
  if (!list) return null;
  if (!list.length) return <p className="ok-text small">✓ No clashes, and their certificates, eye test{list ? '' : ''} and VoCs cover these dates.</p>;
  return <ul className="plain warn-list">{list.map((q, i) => <li key={i}>⚠ {q.text}</li>)}</ul>;
}

function BookingForm({ cid, board, init, onClose, onSaved }: { cid: string; board: Board; init: Partial<{ job_id: string; member_id: string; starts_on: string; ends_on: string }>; onClose: () => void; onSaved: () => void }) {
  const jobs = useLoad(() => supabase.from('jobs').select('id, job_number, title, planned_start, planned_end, client:clients(name)')
    .eq('company_id', cid).is('voided_at', null).in('status', ['quoted', 'scheduled', 'in_progress']).order('job_number', { ascending: false }), [cid]);
  const list = (jobs.data ?? []) as unknown as { id: string; job_number: string; title: string; planned_start: string | null; planned_end: string | null; client: { name: string } | null }[];
  const [f, setF] = useState({ job_id: init.job_id ?? '', member_id: init.member_id ?? '', starts_on: init.starts_on ?? today(), ends_on: init.ends_on ?? init.starts_on ?? today(), shift: 'day', notes: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = f.job_id && f.member_id && f.starts_on && f.ends_on >= f.starts_on;
  const check = useLoad(() => ready ? supabase.rpc('check_booking', { p_job: f.job_id, p_member: f.member_id, p_from: f.starts_on, p_to: f.ends_on }) : Promise.resolve({ data: null, error: null }),
    [f.job_id, f.member_id, f.starts_on, f.ends_on]);
  function pickJob(id: string) {
    const j = list.find((x) => x.id === id);
    setF((v) => ({ ...v, job_id: id, ...(j?.planned_start && !init.starts_on ? { starts_on: j.planned_start, ends_on: j.planned_end ?? j.planned_start } : {}) }));
  }
  async function save() {
    setBusy(true); setErr(null);
    const { error } = await supabase.from('job_bookings').insert({ company_id: cid, job_id: f.job_id, member_id: f.member_id, starts_on: f.starts_on, ends_on: f.ends_on, shift: f.shift, notes: f.notes.trim() || null });
    setBusy(false);
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  const probs = (check.data ?? null) as Problem[] | null;
  return (
    <Modal title="Book someone on a job" onClose={onClose}
      footer={<button disabled={!ready || busy} onClick={save}>{busy ? 'Saving…' : probs?.length ? 'Book anyway' : 'Book'}</button>}>
      <Field label="Job"><select value={f.job_id} onChange={(e) => pickJob(e.target.value)}>
        <option value="">Choose a job…</option>
        {list.map((j) => <option key={j.id} value={j.id}>{j.job_number} — {j.title}{j.client ? ` (${j.client.name})` : ''}</option>)}</select></Field>
      <Field label="Person"><select value={f.member_id} onChange={(e) => setF({ ...f, member_id: e.target.value })}>
        <option value="">Choose…</option>
        {board.people.map((p) => <option key={p.member_id} value={p.member_id}>{p.name}{p.methods.length ? ` — ${p.methods.join(' ')}` : ''}</option>)}</select></Field>
      <div className="grid2">
        <Field label="From"><input type="date" value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value, ends_on: f.ends_on < e.target.value ? e.target.value : f.ends_on })} /></Field>
        <Field label="To"><input type="date" value={f.ends_on} min={f.starts_on} onChange={(e) => setF({ ...f, ends_on: e.target.value })} /></Field>
      </div>
      <div className="grid2">
        <Field label="Shift"><select value={f.shift} onChange={(e) => setF({ ...f, shift: e.target.value })}><option value="day">Day</option><option value="night">Night</option></select></Field>
        <Field label="Notes (optional)"><input value={f.notes} maxLength={500} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="e.g. fly in Monday, site induction 6am" /></Field>
      </div>
      {ready && <div className="check-box"><h4>Checks</h4>{check.loading ? <p className="muted small">Checking…</p> : <Problems list={probs} />}</div>}
      <ErrorNote msg={err ?? check.error} />
    </Modal>
  );
}

function BookingDetail({ x, planner, name, onClose, onSaved }: { x: Booking; planner: boolean; name: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ starts_on: x.starts_on, ends_on: x.ends_on, shift: x.shift, notes: x.notes ?? '' });
  const [err, setErr] = useState<string | null>(null);
  const changed = f.starts_on !== x.starts_on || f.ends_on !== x.ends_on || f.shift !== x.shift || (f.notes || null) !== x.notes;
  async function save() {
    const { error } = await supabase.from('job_bookings').update({ starts_on: f.starts_on, ends_on: f.ends_on, shift: f.shift, notes: f.notes.trim() || null }).eq('id', x.id);
    if (error) setErr(friendlyError(error.message)); else onSaved();
  }
  return (
    <Modal title={`${x.job_number} — ${name}`} onClose={onClose}
      footer={planner ? <>
        <VoidButton what="this booking" label="Remove booking" onVoid={async (r) => { const { error } = await voidRecord('job_bookings', x.id, r); if (!error) onSaved(); return error?.message; }} />
        <button disabled={!changed || f.ends_on < f.starts_on} onClick={save}>Save changes</button></> : undefined}>
      <p><Link to={`/jobs/${x.job_id}`}><strong>{x.title}</strong></Link><br /><span className="muted small">{[x.client, x.site].filter(Boolean).join(' · ')}</span></p>
      {planner ? <>
        <div className="grid2">
          <Field label="From"><input type="date" value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value })} /></Field>
          <Field label="To"><input type="date" value={f.ends_on} min={f.starts_on} onChange={(e) => setF({ ...f, ends_on: e.target.value })} /></Field>
        </div>
        <div className="grid2">
          <Field label="Shift"><select value={f.shift} onChange={(e) => setF({ ...f, shift: e.target.value as 'day' | 'night' })}><option value="day">Day</option><option value="night">Night</option></select></Field>
          <Field label="Notes"><input value={f.notes} maxLength={500} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div></>
        : <p>{fmtDate(x.starts_on)}{x.ends_on !== x.starts_on && ` – ${fmtDate(x.ends_on)}`} · {x.shift === 'night' ? 'Night shift' : 'Day shift'}{x.notes && <><br />{x.notes}</>}</p>}
      <div className="check-box"><h4>Checks</h4><Problems list={x.problems} /></div>
      <ErrorNote msg={err} />
    </Modal>
  );
}

const PRESETS: { label: string; pattern: number[] }[] = [
  { label: '5/5 5/5 4/4', pattern: [5, 5, 5, 5, 4, 4] },
  { label: '5 on 5 off', pattern: [5, 5] },
  { label: '8 on 6 off', pattern: [8, 6] },
  { label: '14 on 14 off', pattern: [14, 14] },
  { label: '2 weeks on 1 off', pattern: [14, 7] },
  { label: 'Mon–Fri', pattern: [5, 2] },
];

function RosterLeave({ cid, p, onClose, onSaved }: { cid: string; p: Person; onClose: () => void; onSaved: () => void }) {
  const [n, setN] = useState(0);
  const rosters = useLoad(() => supabase.from('member_rosters').select('id, starts_on, pattern, label').eq('member_id', p.member_id).is('voided_at', null).order('starts_on', { ascending: false }), [p.member_id, n]);
  const leave = useLoad(() => supabase.from('member_leave').select('id, starts_on, ends_on, kind, notes').eq('member_id', p.member_id).is('voided_at', null).gte('ends_on', addDays(today(), -60)).order('starts_on'), [p.member_id, n]);
  const [rf, setRf] = useState({ preset: PRESETS[0].label, custom: '', starts_on: today() });
  const [lf, setLf] = useState({ starts_on: today(), ends_on: today(), kind: 'annual', notes: '' });
  const [err, setErr] = useState<string | null>(null);
  const done = () => { setN(n + 1); onSaved(); };
  const pattern = rf.preset === 'custom' ? rf.custom.split(/[^\d]+/).filter(Boolean).map(Number) : PRESETS.find((x) => x.label === rf.preset)!.pattern;
  const patternOk = pattern.length >= 2 && pattern.length % 2 === 0 && pattern.every((x) => x > 0 && x <= 60);
  async function addRoster() {
    setErr(null);
    const label = rf.preset === 'custom' ? pattern.join('/') : rf.preset;
    const { error } = await supabase.from('member_rosters').insert({ company_id: cid, member_id: p.member_id, starts_on: rf.starts_on, pattern, label });
    if (error) setErr(friendlyError(error.message)); else done();
  }
  async function addLeave() {
    setErr(null);
    const { error } = await supabase.from('member_leave').insert({ company_id: cid, member_id: p.member_id, ...lf, notes: lf.notes.trim() || null });
    if (error) setErr(friendlyError(error.message)); else { setLf({ ...lf, notes: '' }); done(); }
  }
  const rl = (rosters.data ?? []) as { id: string; starts_on: string; pattern: number[]; label: string | null }[];
  const ll = (leave.data ?? []) as Leave[];
  return (
    <Modal title={`${p.name} — roster and leave`} onClose={onClose}>
      <h4>Roster</h4>
      <p className="muted small">The swing pattern from the first day of an “on” block. Days off show as R&R on the board, and bookings on them are flagged.</p>
      {rl.length > 0 && <ul className="plain">{rl.map((x, i) => (
        <li key={x.id} className="line"><span>{i === 0 ? <b>{x.label ?? x.pattern.join('/')}</b> : x.label ?? x.pattern.join('/')} <span className="muted small">from {fmtDate(x.starts_on)} ({x.pattern.map((v, k) => `${v} ${k % 2 ? 'off' : 'on'}`).join(', ')})</span></span>
          <VoidButton what="this roster" label="Remove" onVoid={async (r) => { const { error } = await voidRecord('member_rosters', x.id, r); if (!error) done(); return error?.message; }} /></li>))}</ul>}
      <div className="grid2">
        <Field label="Pattern"><select value={rf.preset} onChange={(e) => setRf({ ...rf, preset: e.target.value })}>
          {PRESETS.map((x) => <option key={x.label}>{x.label}</option>)}<option value="custom">Custom…</option></select></Field>
        {rf.preset === 'custom'
          ? <Field label="Days on/off, in turn" hint="e.g. 7/7 or 5/5/5/5/4/4"><input value={rf.custom} onChange={(e) => setRf({ ...rf, custom: e.target.value })} placeholder="7/7" /></Field>
          : <Field label="First day on"><input type="date" value={rf.starts_on} onChange={(e) => setRf({ ...rf, starts_on: e.target.value })} /></Field>}
      </div>
      {rf.preset === 'custom' && <Field label="First day on"><input type="date" value={rf.starts_on} onChange={(e) => setRf({ ...rf, starts_on: e.target.value })} /></Field>}
      <button className="ghost" disabled={!patternOk} onClick={addRoster}>{rl.length ? 'Change roster from this date' : 'Set roster'}</button>

      <h4>Leave and time away</h4>
      {ll.length > 0 && <ul className="plain">{ll.map((l) => (
        <li key={l.id} className="line"><span>{LEAVE[l.kind]} <span className="muted small">{fmtDate(l.starts_on)}{l.ends_on !== l.starts_on && ` – ${fmtDate(l.ends_on)}`}{l.notes && ` · ${l.notes}`}</span></span>
          <VoidButton what="this leave" label="Remove" onVoid={async (r) => { const { error } = await voidRecord('member_leave', l.id, r); if (!error) done(); return error?.message; }} /></li>))}</ul>}
      <div className="grid2">
        <Field label="From"><input type="date" value={lf.starts_on} onChange={(e) => setLf({ ...lf, starts_on: e.target.value, ends_on: lf.ends_on < e.target.value ? e.target.value : lf.ends_on })} /></Field>
        <Field label="To"><input type="date" value={lf.ends_on} min={lf.starts_on} onChange={(e) => setLf({ ...lf, ends_on: e.target.value })} /></Field>
      </div>
      <div className="grid2">
        <Field label="Type"><select value={lf.kind} onChange={(e) => setLf({ ...lf, kind: e.target.value })}>
          {Object.entries(LEAVE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Notes (optional)"><input value={lf.notes} maxLength={300} onChange={(e) => setLf({ ...lf, notes: e.target.value })} /></Field>
      </div>
      <button className="ghost" disabled={lf.ends_on < lf.starts_on} onClick={addLeave}>Add leave</button>
      <ErrorNote msg={err} />
    </Modal>
  );
}
