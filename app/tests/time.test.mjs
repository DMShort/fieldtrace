process.env.TZ = 'Australia/Perth';
const t = await import('../src/timesheets/time.ts');
const eq = (a, b, n) => { const ok = JSON.stringify(a) === JSON.stringify(b); console.log(ok ? 'PASS' : 'FAIL', n, ok ? '' : JSON.stringify(a)); if (!ok) process.exitCode = 1; };
eq(t.weekStart('2026-12-13'), '2026-12-07', 'Sunday belongs to the Monday week');
eq(t.weekStart('2026-12-07'), '2026-12-07', 'Monday is its own week start');
eq(t.weekStart('2026-12-09', 0), '2026-12-06', 'Sunday-start weeks');
eq(t.weekDays('2026-12-28').at(-1), '2027-01-03', 'week across new year');
eq(t.hours({ started_at: '2026-12-07T07:00:00+08:00', ended_at: '2026-12-07T16:30:00+08:00' }), 9.5, 'hours');
eq(t.fmtElapsed(3_723_000), '1:02:03', 'elapsed clock');
eq(t.toInstant('2026-12-08', '22:00'), '2026-12-08T14:00:00.000Z', 'local time → instant');
eq(t.toInstant('2026-12-08', '02:00', '2026-12-08T14:00:00.000Z'), '2026-12-08T18:00:00.000Z', 'end before start rolls to next day');
eq([...t.byDay([{ started_at: '2026-12-08T14:00:00Z' }, { started_at: '2026-12-08T01:00:00Z' }]).keys()], ['2026-12-08'], 'group by local day');
eq(t.weekStatus([{ status: 'submitted' }, { status: 'approved' }]), 'mixed', 'mixed week');
eq(t.toCsv([['a,b', 'say "hi"', 3]]), '"a,b","say ""hi""",3\r\n', 'CSV quoting');
const days = [{ member_id: 'm1', day: '2026-12-07', day_type: 'weekday', worked: 10, travel: 1, breaks: 0.5, ordinary: 7.6, ot_first: 2, ot_after: 0.4, saturday_first: 0, saturday_after: 0, sunday: 0, holiday: 0, open_entries: 0, submitted_entries: 0, approved_entries: 4 }];
eq(t.payrollCsv(days, new Map([['m1', { name: 'Casey Nguyen', employee_no: 'E12' }]])).split('\r\n')[1], 'Casey Nguyen,E12,2026-12-07,weekday,10,7.6,2,0.4,0,0,0,0,1,0.5,Approved', 'payroll line');
eq(t.jobHours([
  { job_id: 'j', member_id: 'm', activity: 'on_site', started_at: '2026-12-07T00:00:00Z', ended_at: '2026-12-07T02:00:00Z' },
  { job_id: 'j', member_id: 'm', activity: 'on_site', started_at: '2026-12-07T03:00:00Z', ended_at: '2026-12-07T04:00:00Z' },
  { job_id: 'j', member_id: 'm', activity: 'break', started_at: '2026-12-07T02:00:00Z', ended_at: '2026-12-07T03:00:00Z' },
  { job_id: 'j', member_id: 'm', activity: 'travel', started_at: '2026-12-07T05:00:00Z', ended_at: '2026-12-07T06:00:00Z', voided_at: 'x' },
]), [{ job_id: 'j', member_id: 'm', activity: 'on_site', hours: 3 }], 'job hours: sums, skips breaks and voided');
