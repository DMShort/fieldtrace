-- Fieldtrace foundation: companies, licensing, membership, roles, helpers.
-- Every business table carries company_id and is protected by RLS.


create schema if not exists ft;
create schema if not exists audit;

-- ---------------------------------------------------------------------------
-- Modules & companies
-- ---------------------------------------------------------------------------

create table public.modules (
  key          text primary key,
  name         text not null,
  is_base      boolean not null default false,
  depends_on   text[] not null default '{}'
);

insert into public.modules (key, name, is_base, depends_on) values
  ('reports',    'Reporting',                 true,  '{}'),
  ('raw_data',   'Raw data worksheets',       false, '{reports}'),
  ('timesheets', 'Timesheets',                false, '{}'),
  ('commercial', 'Quoting and invoicing',     false, '{}'),
  ('equipment',  'Equipment and consumables', false, '{}');

create table public.companies (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  abn              text,
  address          text,
  phone            text,
  email            text,
  logo_path        text,
  job_number_format text not null default 'FT-{YY}-{####}',
  setup_completed_at timestamptz,
  is_demo          boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table public.company_modules (
  company_id   uuid not null references public.companies(id),
  module_key   text not null references public.modules(key),
  active       boolean not null default true,
  seats        integer,
  valid_until  date,
  updated_at   timestamptz not null default now(),
  primary key (company_id, module_key)
);

-- ---------------------------------------------------------------------------
-- Membership & roles
-- ---------------------------------------------------------------------------

create type public.member_role as enum
  ('admin', 'manager', 'reviewer', 'technician', 'office');

create table public.company_members (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  user_id      uuid references auth.users(id),
  invite_email text not null,
  full_name    text not null,
  roles        public.member_role[] not null default '{technician}',
  is_technician boolean not null default true,
  employee_no  text,
  phone        text,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (company_id, invite_email)
);
create index on public.company_members (user_id);

-- ---------------------------------------------------------------------------
-- Helper functions (security definer so RLS policies can call them cheaply)
-- ---------------------------------------------------------------------------

create or replace function ft.is_member(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_members m
    where m.company_id = p_company and m.user_id = auth.uid() and m.active
  );
$$;

create or replace function ft.has_role(p_company uuid, p_roles public.member_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.company_members m
    where m.company_id = p_company and m.user_id = auth.uid() and m.active
      and m.roles && p_roles
  );
$$;

create or replace function ft.is_manager(p_company uuid)
returns boolean language sql stable as $$
  select ft.has_role(p_company, array['admin','manager']::public.member_role[]);
$$;

-- Module licensed and in date. Base module is always on.
create or replace function ft.has_module(p_company uuid, p_module text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.modules mo where mo.key = p_module and mo.is_base
  ) or exists (
    select 1 from public.company_modules cm
    where cm.company_id = p_company and cm.module_key = p_module and cm.active
      and (cm.valid_until is null or cm.valid_until >= current_date)
  );
$$;

-- The member row for the signed-in user in a company.
create or replace function ft.my_member_id(p_company uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select m.id from public.company_members m
  where m.company_id = p_company and m.user_id = auth.uid() and m.active
  limit 1;
$$;

-- Generic updated_at stamp (server time only).
create or replace function ft.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger touch before update on public.companies
  for each row execute function ft.touch_updated_at();
create trigger touch before update on public.company_modules
  for each row execute function ft.touch_updated_at();
create trigger touch before update on public.company_members
  for each row execute function ft.touch_updated_at();

-- Link an invited member to their auth account on first sign-in.
create or replace function ft.claim_invites()
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.company_members m
     set user_id = auth.uid()
   where m.user_id is null
     and lower(m.invite_email) = lower((select u.email from auth.users u where u.id = auth.uid()));
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function ft.claim_invites() to authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

alter table public.modules         enable row level security;
alter table public.companies       enable row level security;
alter table public.company_modules enable row level security;
alter table public.company_members enable row level security;

create policy modules_read on public.modules for select to authenticated using (true);

create policy companies_read on public.companies for select to authenticated
  using (ft.is_member(id));
create policy companies_admin_update on public.companies for update to authenticated
  using (ft.has_role(id, '{admin}')) with check (ft.has_role(id, '{admin}'));
-- Companies are created only by the vendor (service role) via ft.provision_company.

create policy company_modules_read on public.company_modules for select to authenticated
  using (ft.is_member(company_id));
-- Licences are changed only by the vendor (service role).

create policy members_read on public.company_members for select to authenticated
  using (ft.is_member(company_id));
create policy members_manage on public.company_members for all to authenticated
  using (ft.is_manager(company_id)) with check (ft.is_manager(company_id));

grant usage on schema ft to authenticated;

-- Public RPC wrapper (the API only exposes the public schema).
create or replace function public.claim_invites()
returns integer language sql as $$ select ft.claim_invites(); $$;
grant execute on function public.claim_invites() to authenticated;
