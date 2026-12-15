// Timesheet helpers: weeks, hours, grouping and CSV. Pure functions (unit tested).

export type Activity = 'travel' | 'on_site' | 'reporting' | 'standby' | 'admin' | 'training' | 'break';
export type TimeStatus = 'open' | 'submitted' | 'approved';

export const ACTIVITIES: { key: Activity; label: string; needsJob: boolean; tone: string }[] = [
  { key: 'travel', label: 'Travel', needsJob: true, tone: 'travel' },
  { key: 'on_site', label: 'On site', needsJob: true, tone: 'site' },
  { key: 'reporting', label: 'Reporting', needsJob: true, tone: 'report' },
  { key: 'standby', label: 'Standby', needsJob: false, tone: 'standby' },
  { key: 'break', label: 'Break', needsJob: false, tone: 'break' },
  { key: 'admin', label: 'Admin', needsJob: false, tone: 'admin' },
  { key: 'training', label: 'Training', needsJob: false, tone: 'admin' },
];
export const activityLabel = (a: string) => ACTIVITIES.find((x) => x.key === a)?.label ?? a;

export interface TimeEntry {
  id: string; company_id: string; member_id: string; job_id: string | null; activity: Activity;
  started_at: string; ended_at: string | null; notes: string | null; source: 'timer' | 'manual';
  status: TimeStatus; approved_by: string | null; approved_at: string | null; voided_at: string | null;
}

export interface DayRow {
  member_id: string; day: string; day_type: 'weekday' | 'saturday' | 'sunday' | 'holiday';
  worked: number; travel: number; breaks: number; ordinary: number; ot_first: number; ot_after: number;
  saturday_first: number; saturday_after: number; sunday: number; holiday: number;
  open_entries: number; submitted_entries: number; approved_entries: number;
}

export const PAY_COLUMNS: { key: keyof DayRow; label: string }[] = [
  { key: 'ordinary', label: 'Ordinary' }, { key: 'ot_first', label: 'OT first' }, { key: 'ot_after', label: 'OT after' },
  { key: 'saturday_first', label: 'Sat first' }, { key: 'saturday_after', label: 'Sat after' },
  { key: 'sunday', label: 'Sunday' }, { key: 'holiday', label: 'Public hol.' },
];

/** Local YYYY-MM-DD for a Date. */
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function addDays(day: string, n: number) {
  const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return ymd(d);
}

/** Start of the week containing `day`; weekStarts 0 = Sunday … 1 = Monday. */
export function weekStart(day: string, weekStarts = 1) {
  const dow = new Date(`${day}T12:00:00`).getDay();
  return addDays(day, -((dow - weekStarts + 7) % 7));
}

export const weekDays = (start: string) => Array.from({ length: 7 }, (_, i) => addDays(start, i));

/** Hours between two instants (open entries run to `now`). */
export function hours(e: { started_at: string; ended_at: string | null }, now = new Date()) {
  const end = e.ended_at ? new Date(e.ended_at) : now;
  return Math.max(0, (end.getTime() - new Date(e.started_at).getTime()) / 3_600_000);
}

export const fmtHours = (h: number | null | undefined) => (h == null || h === 0 ? '–' : (Math.round(h * 100) / 100).toFixed(2));

/** h:mm:ss for a running timer. */
export function fmtElapsed(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export const fmtClock = (iso: string) => new Date(iso).toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', hour12: false });

/** Entries grouped by the local day they start on, each day sorted by start. */
export function byDay<T extends { started_at: string }>(entries: T[]) {
  const m = new Map<string, T[]>();
  for (const e of [...entries].sort((a, b) => a.started_at.localeCompare(b.started_at))) {
    const k = ymd(new Date(e.started_at));
    m.set(k, [...(m.get(k) ?? []), e]);
  }
  return m;
}

/** Overall status of a set of entries for one person and week. */
export function weekStatus(entries: { status: TimeStatus }[]): TimeStatus | 'empty' | 'mixed' {
  if (entries.length === 0) return 'empty';
  const s = new Set(entries.map((e) => e.status));
  return s.size === 1 ? [...s][0] : 'mixed';
}

/** Local date + HH:MM → ISO instant. End before start rolls to the next day (night shift). */
export function toInstant(day: string, time: string, after?: string) {
  let d = new Date(`${day}T${time}:00`);
  if (after && d <= new Date(after)) d = new Date(d.getTime() + 86_400_000);
  return d.toISOString();
}

export function sumDays(rows: DayRow[]) {
  const t: Record<string, number> = {};
  for (const r of rows) for (const k of ['worked', 'travel', 'breaks', ...PAY_COLUMNS.map((c) => c.key)] as (keyof DayRow)[]) t[k] = (t[k] ?? 0) + Number(r[k] ?? 0);
  return t;
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

/** Payroll export: one line per person per day. */
export function payrollCsv(days: DayRow[], names: Map<string, { name: string; employee_no?: string | null }>) {
  const head = ['Employee', 'Employee no.', 'Date', 'Day type', 'Worked', ...PAY_COLUMNS.map((c) => c.label), 'Travel', 'Unpaid breaks', 'Status'];
  const lines = [...days].sort((a, b) => (names.get(a.member_id)?.name ?? '').localeCompare(names.get(b.member_id)?.name ?? '') || a.day.localeCompare(b.day))
    .map((d) => [names.get(d.member_id)?.name ?? d.member_id, names.get(d.member_id)?.employee_no ?? '', d.day, d.day_type, Number(d.worked),
      ...PAY_COLUMNS.map((c) => Number(d[c.key])), Number(d.travel), Number(d.breaks),
      d.open_entries ? 'Not submitted' : d.submitted_entries ? 'Submitted' : 'Approved']);
  return toCsv([head, ...lines]);
}

/** Hours per job / person / activity (for invoicing and job costing). Breaks excluded. */
export function jobHours(entries: TimeEntry[], now = new Date()) {
  const m = new Map<string, { job_id: string; member_id: string; activity: Activity; hours: number }>();
  for (const e of entries) {
    if (!e.job_id || e.voided_at || e.activity === 'break') continue;
    const k = `${e.job_id}|${e.member_id}|${e.activity}`;
    const cur = m.get(k) ?? { job_id: e.job_id, member_id: e.member_id, activity: e.activity, hours: 0 };
    cur.hours += hours(e, now); m.set(k, cur);
  }
  return [...m.values()];
}
