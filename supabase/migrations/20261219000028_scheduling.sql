-- Scheduling board: who's on which job and when.
-- • job_bookings: a person on a job for a run of days (day or night shift). Booking someone adds them to the job team.
-- • member_rosters: a swing pattern from a start date, e.g. {5,5,5,5,4,4} = 5 on, 5 off, 5 on, 5 off, 4 on, 4 off, repeating.
--   Days off in the pattern are R&R.
-- • member_leave: annual leave, sick leave, training and other time away.
-- • schedule_board(): the board for a date range, with a list of problems for each booking. Problems are warnings for
--   the manager to decide on, never blocks: double-booked, on leave, rostered off, and qualification / eye test / VoC
--   (where the site requires one) / suspension problems for the job's methods, checked against the booking's dates.
-- Managers, admins and office staff plan. Technicians see their own schedule.
-- • check_booking() runs the same checks for a booking not yet made, against a temporary row in a savepoint that is
--   always rolled back. 'unstaffed' on the board lists jobs planned in the range with nobody booked.
-- • The public demo's Riley booking deliberately shows a warning (no UT ticket).

create table public.job_bookings (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id),
  job_id      uuid not null references public.jobs(id),
  member_id   uuid not null references public.company_members(id),
  starts_on   date not null,
  ends_on     date not null,
  shift       text not null default 'day' check (shift in ('day', 'night')),
  notes       text check (length(notes) <= 500),
  created_by  uuid references public.company_members(id),
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (ends_on >= starts_on and ends_on - starts_on <= 366)
);
create index on public.job_bookings (company_id, starts_on, ends_on);
create index on public.job_bookings (member_id, starts_on);
create index on public.job_bookings (job_id);

create table public.member_rosters (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id),
  member_id   uuid not null references public.company_members(id),
  starts_on   date not null,           -- first day of the first "on" block
  pattern     smallint[] not null check (cardinality(pattern) between 2 and 12 and cardinality(pattern) % 2 = 0 and 0 < all(pattern) and 60 >= all(pattern)),
  label       text check (length(label) <= 60),
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.member_rosters (member_id, starts_on);

create table public.member_leave (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id),
  member_id   uuid not null references public.company_members(id),
  starts_on   date not null,
  ends_on     date not null,
  kind        text not null default 'annual' check (kind in ('annual', 'sick', 'training', 'other')),
  notes       text check (length(notes) <= 300),
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index on public.member_leave (member_id, starts_on);

-- Same company for everything on a row.
create or replace function ft.guard_schedule_row()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.company_members where id = new.member_id and company_id = new.company_id) then
    raise exception 'That person isn''t in this company.' using errcode = 'P0001';
  end if;
  if tg_table_name = 'job_bookings' then
    if not exists (select 1 from public.jobs where id = new.job_id and company_id = new.company_id and voided_at is null) then
      raise exception 'That job isn''t in this company.' using errcode = 'P0001';
    end if;
    if tg_op = 'UPDATE' and (new.job_id <> old.job_id or new.member_id <> old.member_id) then
      raise exception 'Move a booking by removing it and booking again.' using errcode = 'P0001';
    end if;
    if tg_op = 'INSERT' then new.created_by := ft.my_member_id(new.company_id); end if;
  end if;
  return new;
end $$;

-- Booking someone puts them on the job team (so they can see and work the job).
create or replace function ft.booking_joins_team()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.voided_at is null then
    insert into public.job_members (job_id, member_id, company_id)
    select new.job_id, new.member_id, new.company_id
     where not exists (select 1 from public.job_members where job_id = new.job_id and member_id = new.member_id and voided_at is null);
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['job_bookings', 'member_rosters', 'member_leave'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create trigger touch before update on public.%I for each row execute function ft.touch_updated_at()', t);
    execute format('create trigger stamp_void before update on public.%I for each row execute function ft.stamp_void()', t);
    execute format('create trigger guard before insert or update on public.%I for each row execute function ft.guard_schedule_row()', t);
    execute format('create policy %I on public.%I for select to authenticated using (ft.has_role(company_id, ''{admin,manager,office}'') or member_id = ft.my_member_id(company_id))', t || '_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (ft.has_role(company_id, ''{admin,manager,office}''))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (ft.has_role(company_id, ''{admin,manager,office}'')) with check (ft.has_role(company_id, ''{admin,manager,office}''))', t || '_update', t);
    perform ft.track(format('public.%I', t)::regclass);
  end loop;
end $$;
create trigger joins_team after insert on public.job_bookings for each row execute function ft.booking_joins_team();

-- Is the person rostered on that day? null when they have no roster.
create or replace function ft.roster_on(p_member uuid, p_day date)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare r record; v_len int; v_off int; v_i int := 1; v_on boolean := true;
begin
  select * into r from public.member_rosters where member_id = p_member and voided_at is null and starts_on <= p_day
   order by starts_on desc, created_at desc limit 1;
  if r is null then return null; end if;
  select sum(x) into v_len from unnest(r.pattern) x;
  v_off := (p_day - r.starts_on) % v_len;
  loop
    if v_off < r.pattern[v_i] then return v_on; end if;
    v_off := v_off - r.pattern[v_i]; v_i := v_i + 1; v_on := not v_on;
  end loop;
end $$;

-- Problems with one booking, checked against its dates.
create or replace function ft.booking_problems(p_booking uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b record; j record; out jsonb := '[]'; m text; q record; v_n int; e record; v_req boolean;
begin
  select * into b from public.job_bookings where id = p_booking;
  select * into j from public.jobs where id = b.job_id;
  select coalesce(requires_voc, false) into v_req from public.sites where id = j.site_id;
  for e in select o.starts_on, o.ends_on, jj.job_number from public.job_bookings o join public.jobs jj on jj.id = o.job_id
            where o.member_id = b.member_id and o.id <> b.id and o.voided_at is null and o.job_id <> b.job_id
              and o.starts_on <= b.ends_on and o.ends_on >= b.starts_on loop
    out := out || jsonb_build_object('kind', 'clash', 'text', format('Also booked on %s (%s–%s)', e.job_number, to_char(greatest(e.starts_on, b.starts_on), 'DD Mon'), to_char(least(e.ends_on, b.ends_on), 'DD Mon')));
  end loop;
  for e in select * from public.member_leave l where l.member_id = b.member_id and l.voided_at is null and l.starts_on <= b.ends_on and l.ends_on >= b.starts_on loop
    out := out || jsonb_build_object('kind', 'leave', 'text', format('On %s leave %s–%s', e.kind, to_char(e.starts_on, 'DD Mon'), to_char(e.ends_on, 'DD Mon')));
  end loop;
  select count(*) into v_n from generate_series(b.starts_on, b.ends_on, interval '1 day') d where ft.roster_on(b.member_id, d::date) is false;
  if v_n > 0 then out := out || jsonb_build_object('kind', 'roster', 'text', format('Rostered off (R&R) on %s day%s', v_n, case when v_n = 1 then '' else 's' end)); end if;
  for m in select distinct method_code from public.job_pack_items where job_id = b.job_id and voided_at is null order by 1 loop
    select * into q from public.qualifications where member_id = b.member_id and method_code = m and voided_at is null
     order by (expires_on is null or expires_on >= b.ends_on) desc, level desc, expires_on desc nulls first limit 1;
    if q is null then
      out := out || jsonb_build_object('kind', 'qualification', 'text', format('No %s qualification', m));
    elsif q.expires_on < b.starts_on then
      out := out || jsonb_build_object('kind', 'qualification', 'text', format('%s certificate expired %s', m, to_char(q.expires_on, 'DD Mon YYYY')));
    elsif q.expires_on < b.ends_on then
      out := out || jsonb_build_object('kind', 'qualification', 'text', format('%s certificate expires %s, during the booking', m, to_char(q.expires_on, 'DD Mon')));
    end if;
    if v_req and not exists (select 1 from public.vocs v where v.member_id = b.member_id and v.method_code = m and v.voided_at is null
                               and (v.site_id = j.site_id or (v.site_id is null and v.client_id = j.client_id))
                               and (v.expires_on is null or v.expires_on >= b.ends_on)) then
      out := out || jsonb_build_object('kind', 'voc', 'text', format('No current %s VoC for this site', m));
    end if;
    if exists (select 1 from public.authorisation_overrides o where o.member_id = b.member_id and o.voided_at is null and o.action = 'suspend'
                 and (o.method_code is null or o.method_code = m) and o.effective_from <= b.ends_on and (o.effective_to is null or o.effective_to >= b.starts_on)) then
      out := out || jsonb_build_object('kind', 'suspended', 'text', format('Suspended from %s', m));
    end if;
  end loop;
  select * into e from public.eye_tests where member_id = b.member_id and voided_at is null order by tested_on desc limit 1;
  if e is null then
    out := out || jsonb_build_object('kind', 'eye_test', 'text', 'No eye test on record');
  elsif not e.near_vision_pass then
    out := out || jsonb_build_object('kind', 'eye_test', 'text', 'Last eye test not passed');
  elsif e.expires_on < b.ends_on then
    out := out || jsonb_build_object('kind', 'eye_test', 'text', format('Eye test %s %s', case when e.expires_on < b.starts_on then 'expired' else 'expires' end, to_char(e.expires_on, 'DD Mon YYYY')));
  end if;
  return out;
end $$;

create or replace function public.schedule_board(p_company uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_mgr boolean; v_me uuid;
begin
  if not ft.is_member(p_company) then raise exception 'Not allowed.'; end if;
  if p_to < p_from or p_to - p_from > 92 then raise exception 'Show up to 3 months at a time.'; end if;
  v_mgr := ft.has_role(p_company, '{admin,manager,office}');
  v_me := ft.my_member_id(p_company);
  return jsonb_build_object(
    'from', p_from, 'to', p_to, 'planner', v_mgr,
    'people', (select coalesce(jsonb_agg(jsonb_build_object(
        'member_id', m.id, 'name', m.full_name,
        'methods', (select coalesce(jsonb_agg(distinct a.method_code), '[]') from public.technician_authorisations a where a.member_id = m.id and a.authorised),
        'roster', (select label from public.member_rosters r where r.member_id = m.id and r.voided_at is null and r.starts_on <= p_to order by starts_on desc limit 1),
        'off', (select coalesce(jsonb_agg(d::date order by d), '[]') from generate_series(p_from, p_to, interval '1 day') d where ft.roster_on(m.id, d::date) is false),
        'leave', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'starts_on', l.starts_on, 'ends_on', l.ends_on, 'kind', l.kind, 'notes', l.notes) order by l.starts_on), '[]')
                    from public.member_leave l where l.member_id = m.id and l.voided_at is null and l.starts_on <= p_to and l.ends_on >= p_from))
        order by m.full_name), '[]')
      from public.company_members m
     where m.company_id = p_company and m.active and (m.is_technician or exists (select 1 from public.job_bookings b where b.member_id = m.id and b.voided_at is null))
       and (v_mgr or m.id = v_me)),
    'bookings', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'job_id', b.job_id, 'member_id', b.member_id, 'starts_on', b.starts_on, 'ends_on', b.ends_on, 'shift', b.shift, 'notes', b.notes,
        'job_number', j.job_number, 'title', j.title, 'job_status', j.status,
        'client', (select name from public.clients c where c.id = j.client_id), 'site', (select name from public.sites s where s.id = j.site_id),
        'problems', ft.booking_problems(b.id)) order by b.starts_on), '[]')
      from public.job_bookings b join public.jobs j on j.id = b.job_id
     where b.company_id = p_company and b.voided_at is null and b.starts_on <= p_to and b.ends_on >= p_from and (v_mgr or b.member_id = v_me)),
    'unstaffed', case when v_mgr then (select coalesce(jsonb_agg(jsonb_build_object('job_id', j.id, 'job_number', j.job_number, 'title', j.title,
        'planned_start', j.planned_start, 'planned_end', j.planned_end, 'client', (select name from public.clients c where c.id = j.client_id),
        'methods', (select coalesce(jsonb_agg(distinct i.method_code), '[]') from public.job_pack_items i where i.job_id = j.id and i.voided_at is null)) order by j.planned_start), '[]')
      from public.jobs j
     where j.company_id = p_company and j.voided_at is null and j.status in ('quoted', 'scheduled', 'in_progress')
       and j.planned_start is not null and j.planned_start <= p_to and coalesce(j.planned_end, j.planned_start) >= p_from
       and not exists (select 1 from public.job_bookings b where b.job_id = j.id and b.voided_at is null)) else '[]' end);
end $$;

-- Problems for a booking someone is about to make (no row yet): same checks, for the booking form.
create or replace function public.check_booking(p_job uuid, p_member uuid, p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_co uuid; v_id uuid; v jsonb;
begin
  select company_id into v_co from public.jobs where id = p_job;
  if v_co is null or not ft.has_role(v_co, '{admin,manager,office}') then raise exception 'Not allowed.'; end if;
  begin
    perform set_config('ft.change_reason', 'Booking check', true);
    insert into public.job_bookings (company_id, job_id, member_id, starts_on, ends_on) values (v_co, p_job, p_member, p_from, p_to) returning id into v_id;
    v := ft.booking_problems(v_id);
    raise exception using errcode = 'P0099', message = v::text;
  exception when sqlstate 'P0099' then
    return sqlerrm::jsonb;
  end;
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.schedule_board(uuid, date, date)', 'public.check_booking(uuid, uuid, date, date)'] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke execute on function %s from anon', f); end if;
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  revoke execute on function ft.booking_problems(uuid) from public;
  revoke execute on function ft.roster_on(uuid, date) from public;
end $$;

-- Public demo: rosters, bookings (one with a warning to show what's flagged) and some leave.
create or replace function ft.seed_demo_schedule(co uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_tz text; v_today date; v_mon date; casey uuid; jordan uuid; riley uuid; j1 uuid; j2 uuid;
begin
  select coalesce(timezone, 'Australia/Perth') into v_tz from public.companies where id = co;
  v_today := (now() at time zone v_tz)::date;
  v_mon := date_trunc('week', v_today::timestamp)::date;
  select id into casey from public.company_members where company_id = co and invite_email = 'casey@demo.fieldtrace';
  select id into jordan from public.company_members where company_id = co and invite_email = 'tech@demo.fieldtrace';
  select id into riley from public.company_members where company_id = co and full_name = 'Riley Brooks';
  select id into j1 from public.jobs where company_id = co and title like 'Digester 3%';
  select id into j2 from public.jobs where company_id = co and title like 'Crane beam%';
  if casey is null or j1 is null then return co; end if;
  perform ft.begin_workflow('Demo schedule');
  insert into public.member_rosters (company_id, member_id, starts_on, pattern, label) values
    (co, casey, v_mon, '{5,5,5,5,4,4}', '5/5 5/5 4/4');
  if jordan is not null then
    insert into public.member_rosters (company_id, member_id, starts_on, pattern, label) values (co, jordan, v_mon - 3, '{8,6}', '8 on 6 off');
    insert into public.member_leave (company_id, member_id, starts_on, ends_on, kind, notes) values (co, jordan, v_mon + 16, v_mon + 19, 'training', 'PAUT course');
  end if;
  insert into public.job_bookings (company_id, job_id, member_id, starts_on, ends_on, notes) values (co, j1, casey, v_mon, v_mon + 4, 'Site induction Monday 6am');
  if j2 is not null and jordan is not null then
    insert into public.job_bookings (company_id, job_id, member_id, starts_on, ends_on) values (co, j2, jordan, v_mon + 7, v_mon + 11);
  end if;
  if riley is not null then
    insert into public.job_bookings (company_id, job_id, member_id, starts_on, ends_on, notes) values (co, j1, riley, v_mon + 2, v_mon + 4, 'Trainee, assisting');
  end if;
  perform set_config('ft.workflow', '', true);
  return co;
end $$;
revoke execute on function ft.seed_demo_schedule(uuid) from public;

do $$
declare d text;
begin
  d := pg_get_functiondef('ft.reset_demo()'::regprocedure);
  if position('seed_demo_schedule' in d) = 0 then
    d := replace(d, 'v_new := ft.seed_demo_activity(ft.seed_demo_procedures(ft.seed_demo()));', 'v_new := ft.seed_demo_schedule(ft.seed_demo_activity(ft.seed_demo_procedures(ft.seed_demo())));');
    if position('seed_demo_schedule' in d) = 0 then raise exception 'reset_demo has changed; update this migration'; end if;
    execute d;
  end if;
end $$;
