-- Jobs (the correlation number everything ties to), equipment & consumables,
-- and vendor provisioning of new company accounts.

-- Jobs ------------------------------------------------------------------------------

create table public.job_counters (
  company_id uuid not null references public.companies(id),
  year       int  not null,
  last_no    int  not null default 0,
  primary key (company_id, year)
);
alter table public.job_counters enable row level security;  -- no policies: functions only

create type public.job_status as enum
  ('quoted','scheduled','in_progress','reporting','review','complete','invoiced','cancelled');

create table public.jobs (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  job_number   text not null,
  client_id    uuid not null references public.clients(id),
  site_id      uuid references public.sites(id),
  client_po    text,
  title        text not null,
  scope        text,
  status       public.job_status not null default 'scheduled',
  planned_start date,
  planned_end  date,
  lead_member_id uuid references public.company_members(id),
  locked_at    timestamptz,               -- set when invoiced; later edits need a reason
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_by   uuid references public.company_members(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (company_id, job_number)
);

create table public.job_members (
  job_id     uuid not null references public.jobs(id),
  member_id  uuid not null references public.company_members(id),
  company_id uuid not null references public.companies(id),
  primary key (job_id, member_id)
);

-- Format: {YY} {YYYY} and a run of # for the zero-padded sequence.
create or replace function ft.next_job_number(p_company uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_fmt  text;
  v_year int := extract(year from now() at time zone 'Australia/Perth');
  v_no   int;
  v_hash text;
begin
  select job_number_format into v_fmt from public.companies where id = p_company;
  insert into public.job_counters (company_id, year, last_no) values (p_company, v_year, 1)
  on conflict (company_id, year) do update set last_no = public.job_counters.last_no + 1
  returning last_no into v_no;
  -- Sequence token is {###...}; its width sets the zero padding.
  v_hash := coalesce(substring(v_fmt from '\{#+\}'), '{####}');
  if position(v_hash in v_fmt) = 0 then v_fmt := v_fmt || '-' || v_hash; end if;
  return replace(replace(replace(v_fmt,
           v_hash, lpad(v_no::text, greatest(length(v_hash) - 2, length(v_no::text)), '0')),
           '{YYYY}', v_year::text),
           '{YY}', right(v_year::text, 2));
end $$;

create or replace function ft.assign_job_number()
returns trigger language plpgsql as $$
begin
  if new.job_number is null or new.job_number = '' then
    new.job_number := ft.next_job_number(new.company_id);
  end if;
  return new;
end $$;
create trigger assign_number before insert on public.jobs
  for each row execute function ft.assign_job_number();

-- Equipment & consumables (module: equipment) --------------------------------------

create type public.equipment_status as enum ('in_service','quarantined','out_for_cal','retired');

create table public.equipment (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  category      text not null,      -- flaw detector, thickness gauge, yoke, probe, ref block, light meter...
  make          text,
  model         text,
  serial_no     text not null,
  asset_no      text,
  method_codes  text[] not null default '{}',
  status        public.equipment_status not null default 'in_service',
  notes         text,
  voided_at     timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (company_id, serial_no, category)
);

create table public.calibrations (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  equipment_id  uuid not null references public.equipment(id),
  calibrated_on date not null,
  due_on        date not null,
  provider      text,
  cert_number   text,
  cert_file_path text,
  voided_at     timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on public.calibrations (equipment_id, calibrated_on desc);

create table public.equipment_assignments (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  equipment_id  uuid not null references public.equipment(id),
  member_id     uuid not null references public.company_members(id),
  assigned_from date not null default current_date,
  assigned_to   date,               -- null = still held
  voided_at     timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on public.equipment_assignments (member_id) where assigned_to is null;

create table public.consumables (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  product       text not null,      -- e.g. 'Magnaflux SKL-SP2 penetrant'
  manufacturer  text,
  method_codes  text[] not null default '{}',
  batch_no      text not null,
  expires_on    date,
  cert_file_path text,              -- batch / sulphur-halogen certificate
  voided_at     timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Usable today = in service, cal in date.
create or replace view public.equipment_status_now
with (security_invoker = true) as
select e.*, c.calibrated_on, c.due_on as cal_due_on,
       ft.date_status(c.due_on, 30) as cal_status,
       (e.status = 'in_service' and e.voided_at is null
         and c.due_on is not null and c.due_on >= current_date) as usable,
       a.member_id as held_by
  from public.equipment e
  left join lateral (
    select calibrated_on, due_on from public.calibrations
     where equipment_id = e.id and voided_at is null
     order by calibrated_on desc limit 1) c on true
  left join lateral (
    select member_id from public.equipment_assignments
     where equipment_id = e.id and voided_at is null and assigned_to is null
     order by assigned_from desc limit 1) a on true;

-- RLS + tracking ------------------------------------------------------------------

alter table public.jobs        enable row level security;
alter table public.job_members enable row level security;

create policy jobs_read on public.jobs for select to authenticated using (ft.is_member(company_id));
create policy jobs_write on public.jobs for insert to authenticated
  with check (ft.has_role(company_id, '{admin,manager,office}'));
create policy jobs_update on public.jobs for update to authenticated
  using (ft.has_role(company_id, '{admin,manager,office}'))
  with check (ft.has_role(company_id, '{admin,manager,office}'));
create policy job_members_read on public.job_members for select to authenticated using (ft.is_member(company_id));
create policy job_members_write on public.job_members for insert to authenticated
  with check (ft.has_role(company_id, '{admin,manager,office}'));

do $$
declare t text;
begin
  foreach t in array array['equipment','calibrations','equipment_assignments','consumables'] loop
    execute format('alter table public.%I enable row level security', t);
    -- Read stays available even if the module lapses (history must remain retrievable).
    execute format('create policy %I on public.%I for select to authenticated using (ft.is_member(company_id))', t||'_read', t);
    execute format($p$create policy %I on public.%I for insert to authenticated
                   with check (ft.is_manager(company_id) and ft.has_module(company_id, 'equipment'))$p$, t||'_insert', t);
    execute format($p$create policy %I on public.%I for update to authenticated
                   using (ft.is_manager(company_id) and ft.has_module(company_id, 'equipment'))
                   with check (ft.is_manager(company_id) and ft.has_module(company_id, 'equipment'))$p$, t||'_update', t);
    execute format('create trigger touch before update on public.%I for each row execute function ft.touch_updated_at()', t);
    perform ft.track(format('public.%I', t)::regclass);
  end loop;
  foreach t in array array['jobs'] loop
    execute format('create trigger touch before update on public.%I for each row execute function ft.touch_updated_at()', t);
    perform ft.track(format('public.%I', t)::regclass);
  end loop;
end $$;

-- Vendor provisioning (service role only) ------------------------------------------
-- Called by Dave's admin tool after a purchase is confirmed.

create or replace function ft.provision_company(
  p_name text, p_admin_email text, p_admin_name text,
  p_modules text[] default '{}', p_valid_until date default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_company uuid; m text;
begin
  insert into public.companies (name) values (p_name) returning id into v_company;
  insert into public.company_modules (company_id, module_key, active, valid_until)
    values (v_company, 'reports', true, p_valid_until);
  foreach m in array p_modules loop
    if m <> 'reports' then
      insert into public.company_modules (company_id, module_key, active, valid_until)
      values (v_company, m, true, p_valid_until);
    end if;
  end loop;
  insert into public.company_members (company_id, invite_email, full_name, roles, is_technician)
    values (v_company, lower(p_admin_email), p_admin_name, '{admin}', false);
  return v_company;
end $$;
revoke execute on function ft.provision_company(text, text, text, text[], date) from public, authenticated, anon;
