-- Timesheets (module: timesheets).
--
-- Technicians tap Travel / On site / Reporting / Break against a job; starting
-- one activity stops the running one. Each week is submitted, then approved or
-- returned by a manager. Approved time is split into pay categories (ordinary,
-- overtime, Saturday, Sunday, public holiday) by the company's pay rules, in the
-- company's time zone, for payroll export and (later) invoicing.

alter table public.companies add column if not exists timezone text not null default 'Australia/Perth';

create type public.time_activity as enum ('travel', 'on_site', 'reporting', 'standby', 'admin', 'training', 'break');
create type public.time_status as enum ('open', 'submitted', 'approved');

create table public.time_entries (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id),
  member_id   uuid not null references public.company_members(id),
  job_id      uuid references public.jobs(id),
  activity    public.time_activity not null,
  started_at  timestamptz not null,
  ended_at    timestamptz,
  notes       text,
  source      text not null default 'timer' check (source in ('timer', 'manual')),
  status      public.time_status not null default 'open',
  approved_by uuid references public.company_members(id),
  approved_at timestamptz,
  voided_at   timestamptz, voided_by uuid, void_reason text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (ended_at is null or ended_at > started_at),
  check (activity in ('admin', 'training', 'break') or job_id is not null or activity = 'standby')
);
create index on public.time_entries (member_id, started_at);
create index on public.time_entries (job_id);
create unique index time_entries_one_running on public.time_entries (member_id) where ended_at is null and voided_at is null;

-- Pay rules, one row per company. Defaults are a common award-style pattern;
-- every company sets its own.
create table public.pay_rules (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null unique references public.companies(id),
  ordinary_daily_hours numeric not null default 7.6,
  ot_first_hours      numeric not null default 2,      -- weekday OT hours at the first rate
  ot_first_rate       numeric not null default 1.5,
  ot_after_rate       numeric not null default 2.0,
  saturday_first_hours numeric not null default 2,
  saturday_first_rate numeric not null default 1.5,
  saturday_after_rate numeric not null default 2.0,
  sunday_rate         numeric not null default 2.0,
  holiday_rate        numeric not null default 2.5,
  travel_paid         boolean not null default true,  -- travel counts as worked time
  week_starts         smallint not null default 1 check (week_starts between 0 and 6),   -- 1 = Monday
  updated_at          timestamptz not null default now()
);

create table public.public_holidays (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id),
  day         date not null,
  name        text not null,
  voided_at   timestamptz, voided_by uuid, void_reason text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index public_holidays_once on public.public_holidays (company_id, day) where voided_at is null;

-- Guards -----------------------------------------------------------------------------------------
-- Submitted/approved entries are locked; only the workflow functions change them.
create or replace function ft.guard_time()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('ft.workflow', true), '') = 'on' then return new; end if;
  if tg_op = 'UPDATE' and old.status <> 'open' then
    raise exception 'This time has been submitted — ask your manager to return the week to change it.' using errcode = 'P0001';
  end if;
  if new.status <> 'open' or new.approved_by is not null or new.approved_at is not null then
    raise exception 'Time is submitted and approved only through the timesheet workflow.' using errcode = 'P0001';
  end if;
  if not ft.has_module(new.company_id, 'timesheets') then
    raise exception 'The timesheets module isn''t active.' using errcode = 'P0001';
  end if;
  if new.job_id is not null and not exists (select 1 from public.jobs j where j.id = new.job_id and j.company_id = new.company_id) then
    raise exception 'That job belongs to another company.' using errcode = 'P0001';
  end if;
  -- No overlapping time for the same person.
  if new.voided_at is null and exists (
      select 1 from public.time_entries x
       where x.member_id = new.member_id and x.id <> new.id and x.voided_at is null
         and tstzrange(x.started_at, coalesce(x.ended_at, 'infinity')) && tstzrange(new.started_at, coalesce(new.ended_at, 'infinity'))) then
    raise exception 'That overlaps time you''ve already recorded.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard before insert or update on public.time_entries for each row execute function ft.guard_time();

-- RLS ---------------------------------------------------------------------------------------------
alter table public.time_entries   enable row level security;
alter table public.pay_rules      enable row level security;
alter table public.public_holidays enable row level security;

-- People see their own time; managers/office see everyone's.
create policy time_read on public.time_entries for select to authenticated
  using (member_id = ft.my_member_id(company_id) or ft.has_role(company_id, '{admin,manager,office}'));
create policy time_insert on public.time_entries for insert to authenticated
  with check (member_id = ft.my_member_id(company_id) or ft.has_role(company_id, '{admin,manager}'));
create policy time_update on public.time_entries for update to authenticated
  using (member_id = ft.my_member_id(company_id) or ft.has_role(company_id, '{admin,manager}'))
  with check (member_id = ft.my_member_id(company_id) or ft.has_role(company_id, '{admin,manager}'));

create policy pay_read on public.pay_rules for select to authenticated using (ft.is_member(company_id));
create policy pay_write on public.pay_rules for insert to authenticated with check (ft.has_role(company_id, '{admin,manager}'));
create policy pay_update on public.pay_rules for update to authenticated using (ft.has_role(company_id, '{admin,manager}')) with check (ft.has_role(company_id, '{admin,manager}'));
create policy hol_read on public.public_holidays for select to authenticated using (ft.is_member(company_id));
create policy hol_write on public.public_holidays for insert to authenticated with check (ft.has_role(company_id, '{admin,manager}'));
create policy hol_update on public.public_holidays for update to authenticated using (ft.has_role(company_id, '{admin,manager}')) with check (ft.has_role(company_id, '{admin,manager}'));

do $$
declare t text;
begin
  foreach t in array array['time_entries', 'public_holidays'] loop
    execute format('create trigger touch before update on public.%I for each row execute function ft.touch_updated_at()', t);
    execute format('create trigger stamp_void before update on public.%I for each row execute function ft.stamp_void()', t);
    perform ft.track(format('public.%I', t)::regclass);
  end loop;
end $$;
create trigger touch before update on public.pay_rules for each row execute function ft.touch_updated_at();
create trigger audit after insert or update on public.pay_rules for each row execute function ft.audit_row();

-- Every company gets default pay rules.
insert into public.pay_rules (company_id) select id from public.companies on conflict (company_id) do nothing;
create or replace function ft.default_pay_rules() returns trigger language plpgsql security definer set search_path = '' as $$
begin insert into public.pay_rules (company_id) values (new.id) on conflict (company_id) do nothing; return new; end $$;
create trigger default_pay_rules after insert on public.companies for each row execute function ft.default_pay_rules();

-- Timer ---------------------------------------------------------------------------------------------

-- Start an activity now (stops whatever is running).
create or replace function public.start_activity(p_activity public.time_activity, p_job uuid default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_member uuid; v_company uuid; v_id uuid;
begin
  select m.id, m.company_id into v_member, v_company from public.company_members m
   where m.user_id = auth.uid() and m.active
     and (p_job is null or m.company_id = (select company_id from public.jobs where id = p_job))
   limit 1;
  if v_member is null then raise exception 'Not signed in to a company.'; end if;
  if p_job is not null and not ft.can_edit_job(p_job) then raise exception 'You''re not on that job.'; end if;
  update public.time_entries set ended_at = now() where member_id = v_member and ended_at is null and voided_at is null;
  insert into public.time_entries (company_id, member_id, job_id, activity, started_at, notes, source)
  values (v_company, v_member, p_job, p_activity, now(), nullif(trim(p_notes), ''), 'timer')
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.stop_activity()
returns void language sql security definer set search_path = '' as $$
  update public.time_entries set ended_at = now()
   where member_id in (select id from public.company_members where user_id = auth.uid())
     and ended_at is null and voided_at is null;
$$;

-- Week workflow ----------------------------------------------------------------------------------------

create or replace function ft.week_bounds(p_company uuid, p_week_start date)
returns tstzrange language sql stable security definer set search_path = '' as $$
  select tstzrange((p_week_start::timestamp at time zone c.timezone), ((p_week_start + 7)::timestamp at time zone c.timezone))
    from public.companies c where c.id = p_company;
$$;

create or replace function public.submit_week(p_week_start date)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_member uuid; v_company uuid; n int;
begin
  select m.id, m.company_id into v_member, v_company from public.company_members m where m.user_id = auth.uid() and m.active limit 1;
  if v_member is null then raise exception 'Not signed in to a company.'; end if;
  if exists (select 1 from public.time_entries where member_id = v_member and ended_at is null and voided_at is null
              and started_at <@ ft.week_bounds(v_company, p_week_start)) then
    raise exception 'Stop the running timer before submitting.';
  end if;
  perform set_config('ft.workflow', 'on', true), set_config('ft.change_reason', 'Week submitted', true);
  update public.time_entries set status = 'submitted'
   where member_id = v_member and voided_at is null and status = 'open' and started_at <@ ft.week_bounds(v_company, p_week_start);
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No time to submit for that week.'; end if;
  return n;
end $$;

create or replace function public.review_week(p_member uuid, p_week_start date, p_approve boolean, p_reason text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_company uuid; n int;
begin
  select company_id into v_company from public.company_members where id = p_member;
  if not ft.has_role(v_company, '{admin,manager}') then raise exception 'Managers only.'; end if;
  if p_member = ft.my_member_id(v_company) then raise exception 'Someone else needs to approve your own timesheet.'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'Say what needs changing when returning a timesheet.'; end if;
  perform set_config('ft.workflow', 'on', true),
          set_config('ft.change_reason', case when p_approve then coalesce('Approved: ' || nullif(trim(p_reason), ''), 'Week approved') else 'Returned: ' || trim(p_reason) end, true);
  if p_approve then
    update public.time_entries set status = 'approved', approved_by = ft.my_member_id(v_company), approved_at = now()
     where member_id = p_member and voided_at is null and status = 'submitted' and started_at <@ ft.week_bounds(v_company, p_week_start);
  else
    update public.time_entries set status = 'open'
     where member_id = p_member and voided_at is null and status = 'submitted' and started_at <@ ft.week_bounds(v_company, p_week_start);
  end if;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Nothing submitted for that week.'; end if;
  return n;
end $$;

-- Pay split ----------------------------------------------------------------------------------------------
-- Per person per local day: worked hours (travel included if paid), then split by the pay rules.
-- Entries crossing midnight are split at local midnight. Breaks are unpaid.
create or replace function public.timesheet_days(p_company uuid, p_from date, p_to date, p_member uuid default null)
returns table (member_id uuid, day date, day_type text, worked numeric, travel numeric, breaks numeric,
               ordinary numeric, ot_first numeric, ot_after numeric, saturday_first numeric, saturday_after numeric,
               sunday numeric, holiday numeric, open_entries integer, submitted_entries integer, approved_entries integer)
language plpgsql stable security definer set search_path = '' as $$
declare r public.pay_rules; tz text;
begin
  if not (ft.has_role(p_company, '{admin,manager,office}') or (p_member is not null and p_member = ft.my_member_id(p_company))) then
    raise exception 'Not allowed.';
  end if;
  select * into r from public.pay_rules where company_id = p_company;
  select timezone into tz from public.companies where id = p_company;
  return query
  with e as (
    select t.*, (t.started_at at time zone tz) as ls, (coalesce(t.ended_at, now()) at time zone tz) as le
      from public.time_entries t
     where t.company_id = p_company and t.voided_at is null and (p_member is null or t.member_id = p_member)
       and t.started_at < ((p_to + 1)::timestamp at time zone tz) and coalesce(t.ended_at, now()) > (p_from::timestamp at time zone tz)
  ),
  pieces as (   -- cut at local midnight
    select e.member_id, d::date as day, e.activity, e.status,
           extract(epoch from (least(e.le, d + interval '1 day') - greatest(e.ls, d))) / 3600.0 as hours
      from e, generate_series(date_trunc('day', e.ls), date_trunc('day', e.le - interval '1 microsecond'), interval '1 day') d
  ),
  days as (
    select p.member_id, p.day,
           round(sum(p.hours) filter (where p.activity <> 'break' and (r.travel_paid or p.activity <> 'travel')), 2) as worked,
           round(coalesce(sum(p.hours) filter (where p.activity = 'travel'), 0), 2) as travel,
           round(coalesce(sum(p.hours) filter (where p.activity = 'break'), 0), 2) as breaks,
           count(*) filter (where p.status = 'open')::int as o, count(*) filter (where p.status = 'submitted')::int as s,
           count(*) filter (where p.status = 'approved')::int as a
      from pieces p where p.day between p_from and p_to group by 1, 2
  ),
  typed as (
    select d.*, coalesce(d.worked, 0) as w,
           case when exists (select 1 from public.public_holidays h where h.company_id = p_company and h.day = d.day and h.voided_at is null) then 'holiday'
                when extract(isodow from d.day) = 7 then 'sunday'
                when extract(isodow from d.day) = 6 then 'saturday'
                else 'weekday' end as dt
      from days d
  )
  select t.member_id, t.day, t.dt, t.w, t.travel, t.breaks,
         case when t.dt = 'weekday' then least(t.w, r.ordinary_daily_hours) else 0 end,
         case when t.dt = 'weekday' then least(greatest(t.w - r.ordinary_daily_hours, 0), r.ot_first_hours) else 0 end,
         case when t.dt = 'weekday' then greatest(t.w - r.ordinary_daily_hours - r.ot_first_hours, 0) else 0 end,
         case when t.dt = 'saturday' then least(t.w, r.saturday_first_hours) else 0 end,
         case when t.dt = 'saturday' then greatest(t.w - r.saturday_first_hours, 0) else 0 end,
         case when t.dt = 'sunday' then t.w else 0 end,
         case when t.dt = 'holiday' then t.w else 0 end,
         t.o, t.s, t.a
    from typed t order by t.member_id, t.day;
end $$;

grant execute on function public.start_activity(public.time_activity, uuid, text), public.stop_activity(),
  public.submit_week(date), public.review_week(uuid, date, boolean, text), public.timesheet_days(uuid, date, date, uuid) to authenticated;
