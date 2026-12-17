-- Manager dashboard: one call that sums up work, reporting, hours and money for admins, managers and office staff.
-- Money figures only for people who can see prices, and only with the commercial module.

create or replace function public.manager_dashboard(p_company uuid, p_report_days integer default 5)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz text; v_today date; v_week_start timestamptz; v_month_start date; v_out jsonb; v_money jsonb := null;
begin
  if not ft.has_role(p_company, '{admin,manager,office}') then raise exception 'The manager dashboard is for admins, managers and office staff.'; end if;
  select coalesce(timezone, 'Australia/Perth') into v_tz from public.companies where id = p_company;
  v_today := (now() at time zone v_tz)::date;
  v_week_start := (date_trunc('week', now() at time zone v_tz)) at time zone v_tz;   -- Monday 00:00 local
  v_month_start := date_trunc('month', v_today)::date;

  with ws as (   -- completed fieldwork and whether it has reached an issued report
    select w.id, w.job_id, w.completed_at,
           (select min(r.issued_at) from public.report_sections s join public.reports r on r.id = s.report_id
             where s.worksheet_id = w.id and r.voided_at is null and r.issued_at is not null) as issued_at
      from public.worksheets w
     where w.company_id = p_company and w.voided_at is null and w.status = 'completed'),
  unreported as (
    select ws.*, j.job_number, j.title from ws join public.jobs j on j.id = ws.job_id where ws.issued_at is null and j.voided_at is null and j.status <> 'cancelled'),
  rep as (select * from public.reports where company_id = p_company and voided_at is null),
  te as (
    select t.*, extract(epoch from (coalesce(t.ended_at, now()) - greatest(t.started_at, v_week_start))) / 3600.0 as hrs
      from public.time_entries t
     where t.company_id = p_company and t.voided_at is null and t.activity <> 'break'
       and coalesce(t.ended_at, now()) > v_week_start)
  select jsonb_build_object(
    'today', v_today, 'week_start', (v_week_start at time zone v_tz)::date, 'report_days', p_report_days,
    'jobs', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from public.jobs where company_id = p_company and voided_at is null group by status) x),
    'reporting', jsonb_build_object(
      'unreported', (select count(*) from unreported),
      'unreported_overdue', (select count(*) from unreported where completed_at < now() - make_interval(days => p_report_days)),
      'unreported_list', (select coalesce(jsonb_agg(jsonb_build_object('job_id', job_id, 'job_number', job_number, 'title', title, 'worksheets', n, 'oldest', oldest) order by oldest), '[]')
                            from (select job_id, job_number, title, count(*) n, min(completed_at) oldest from unreported group by 1, 2, 3 order by min(completed_at) limit 8) u),
      'draft', (select count(*) from rep where status = 'draft'),
      'awaiting_review', (select count(*) from rep where status = 'submitted'),
      'oldest_review', (select min(submitted_at) from rep where status = 'submitted'),
      'approved_not_issued', (select count(*) from rep where status = 'approved'),
      'issued_30d', (select count(*) from public.report_issues i where i.company_id = p_company and i.voided_at is null and i.revision = 0 and i.issued_at > now() - interval '30 days'),
      'turnaround_days', (select round(avg(extract(epoch from (issued_at - completed_at)) / 86400.0)::numeric, 1) from ws where issued_at > now() - interval '90 days')),
    'hours', jsonb_build_object(
      'total', (select round(coalesce(sum(hrs), 0)::numeric, 1) from te),
      'running', (select count(*) from te where ended_at is null),
      'to_approve', (select count(*) from public.time_entries where company_id = p_company and voided_at is null and status = 'submitted'),
      'people', (select coalesce(jsonb_agg(p order by p->>'name'), '[]') from (
          select jsonb_build_object('member_id', m.id, 'name', m.full_name,
                   'total', round(sum(te.hrs)::numeric, 1),
                   'on_site', round(coalesce(sum(te.hrs) filter (where te.activity = 'on_site'), 0)::numeric, 1),
                   'travel', round(coalesce(sum(te.hrs) filter (where te.activity = 'travel'), 0)::numeric, 1),
                   'reporting', round(coalesce(sum(te.hrs) filter (where te.activity = 'reporting'), 0)::numeric, 1),
                   'running', bool_or(te.ended_at is null),
                   'unapproved', count(*) filter (where te.status <> 'approved')) p
            from te join public.company_members m on m.id = te.member_id group by m.id, m.full_name) x)),
    'people', jsonb_build_object(
      'expired', (select count(*) from (select distinct on (member_id, kind, label) e.* from public.expiring_items e join public.company_members m on m.id = e.member_id and m.active
                   where e.company_id = p_company order by member_id, kind, label, expires_on desc) l where expires_on < v_today),
      'due_30d', (select count(*) from (select distinct on (member_id, kind, label) e.* from public.expiring_items e join public.company_members m on m.id = e.member_id and m.active
                   where e.company_id = p_company order by member_id, kind, label, expires_on desc) l where expires_on between v_today and v_today + 30))
  ) into v_out;

  if ft.has_module(p_company, 'commercial') and ft.can_see_prices(p_company) then
    with inv as (
      select i.*, t.total from public.invoices i join public.invoice_totals t on t.invoice_id = i.id
       where i.company_id = p_company and i.voided_at is null and i.kind = 'invoice')
    select jsonb_build_object(
      'owing', (select coalesce(sum(total), 0) from inv where status = 'issued'),
      'owing_count', (select count(*) from inv where status = 'issued'),
      'overdue', (select coalesce(sum(total), 0) from inv where status = 'issued' and due_date < v_today),
      'overdue_count', (select count(*) from inv where status = 'issued' and due_date < v_today),
      'overdue_list', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'number', invoice_number, 'client', (select name from public.clients c where c.id = client_id),
                          'total', total, 'due_date', due_date, 'days', v_today - due_date) order by due_date), '[]')
                         from (select * from inv where status = 'issued' and due_date < v_today order by due_date limit 6) o),
      'paid_month', (select coalesce(sum(total), 0) from inv where status = 'paid' and paid_on >= v_month_start),
      'invoiced_month', (select coalesce(sum(total), 0) from inv where status in ('issued', 'paid') and issue_date >= v_month_start),
      'drafts', (select count(*) from inv where status = 'draft'),
      'quotes_open', (select count(*) from public.quotes q where q.company_id = p_company and q.voided_at is null and q.status = 'sent'),
      'quotes_open_value', (select coalesce(sum(t.total), 0) from public.quotes q join public.quote_totals t on t.quote_id = q.id where q.company_id = p_company and q.voided_at is null and q.status = 'sent'),
      'won_30d', (select coalesce(sum(t.total), 0) from public.quotes q join public.quote_totals t on t.quote_id = q.id where q.company_id = p_company and q.voided_at is null and q.status = 'accepted' and q.decided_at > now() - interval '30 days'),
      'unbilled_hours', (select round(coalesce(sum(extract(epoch from (t.ended_at - t.started_at)) / 3600.0), 0)::numeric, 1)
                           from public.time_entries t join public.jobs j on j.id = t.job_id
                          where t.company_id = p_company and t.voided_at is null and t.status = 'approved' and t.activity <> 'break' and t.ended_at is not null
                            and j.status not in ('invoiced', 'cancelled')
                            and not exists (select 1 from public.invoice_time it join public.invoices i on i.id = it.invoice_id
                                             where it.time_entry_id = t.id and it.voided_at is null and i.voided_at is null)))
      into v_money;
  end if;
  return v_out || jsonb_build_object('money', v_money);
end $$;

revoke execute on function public.manager_dashboard(uuid, integer) from public;
do $$ begin if exists (select 1 from pg_roles where rolname = 'anon') then revoke execute on function public.manager_dashboard(uuid, integer) from anon; end if; end $$;
grant execute on function public.manager_dashboard(uuid, integer) to authenticated;

-- Public demo: a realistic working week so the overview has something to show (this week's time up to yesterday,
-- earlier days approved, yesterday submitted; a running timer for today if it's a weekday after 7am).
create or replace function ft.seed_demo_activity(co uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_tz text; v_today date; d date; job uuid; m record; manager uuid;
begin
  select coalesce(timezone, 'Australia/Perth') into v_tz from public.companies where id = co;
  v_today := (now() at time zone v_tz)::date;
  select id into job from public.jobs where company_id = co and title like 'Digester 3%' limit 1;
  select id into manager from public.company_members where company_id = co and invite_email = 'manager@demo.fieldtrace';
  if job is null then return co; end if;
  perform ft.begin_workflow('Demo timesheets');
  for m in select id, invite_email from public.company_members where company_id = co and invite_email in ('casey@demo.fieldtrace', 'tech@demo.fieldtrace') loop
    for d in select g::date from generate_series(date_trunc('week', v_today::timestamp), v_today - 1, interval '1 day') g where extract(isodow from g) < 6 loop
      insert into public.time_entries (company_id, member_id, job_id, activity, started_at, ended_at, source, status, approved_by, approved_at)
      values (co, m.id, job, 'travel', (d + time '05:30') at time zone v_tz, (d + time '06:15') at time zone v_tz, 'timer',
              case when d < v_today - 1 then 'approved' else 'submitted' end::public.time_status,
              case when d < v_today - 1 then manager end, case when d < v_today - 1 then now() end),
             (co, m.id, job, 'on_site', (d + time '06:15') at time zone v_tz, (d + time '16:45') at time zone v_tz, 'timer',
              case when d < v_today - 1 then 'approved' else 'submitted' end::public.time_status,
              case when d < v_today - 1 then manager end, case when d < v_today - 1 then now() end);
    end loop;
    if extract(isodow from v_today) < 6 and (now() at time zone v_tz)::time > time '07:00' and m.invite_email = 'casey@demo.fieldtrace' then
      insert into public.time_entries (company_id, member_id, job_id, activity, started_at, source, status)
      values (co, m.id, job, 'on_site', (v_today + time '06:30') at time zone v_tz, 'timer', 'open');
    end if;
  end loop;
  perform set_config('ft.workflow', '', true);
  return co;
end $$;
revoke execute on function ft.seed_demo_activity(uuid) from public;

do $$
declare d text;
begin
  d := pg_get_functiondef('ft.reset_demo()'::regprocedure);
  if position('seed_demo_activity' in d) = 0 then
    d := replace(d, 'v_new := ft.seed_demo_procedures(ft.seed_demo());', 'v_new := ft.seed_demo_activity(ft.seed_demo_procedures(ft.seed_demo()));');
    if position('seed_demo_activity' in d) = 0 then raise exception 'reset_demo has changed; update this migration'; end if;
    execute d;
  end if;
end $$;
