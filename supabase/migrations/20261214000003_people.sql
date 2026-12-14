-- Technicians' qualifications, VoCs, eye tests and live authorisations.
-- Status is worked out from dates at query time, so an expiry takes effect
-- the moment it passes — no scheduled job required.

create table public.ndt_methods (
  code  text primary key,
  name  text not null
);
insert into public.ndt_methods (code, name) values
  ('UT','Ultrasonic testing'), ('PAUT','Phased array UT'), ('TOFD','Time of flight diffraction'),
  ('MT','Magnetic particle testing'), ('PT','Penetrant testing'), ('ET','Eddy current testing'),
  ('RT','Radiographic testing'), ('VT','Visual testing'), ('MFL','Magnetic flux leakage'),
  ('LT','Leak testing'), ('IRIS','Internal rotary inspection system'), ('WI','Welding inspection');

-- Clients and sites (base) -----------------------------------------------------

create table public.clients (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  name         text not null,
  abn          text,
  billing_email text,
  address      text,
  requires_voc boolean not null default false,
  notes        text,
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table public.sites (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  client_id    uuid not null references public.clients(id),
  name         text not null,
  address      text,
  requires_voc boolean,            -- null = inherit from client
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Qualifications ----------------------------------------------------------------

create table public.qualifications (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  member_id    uuid not null references public.company_members(id),
  scheme       text not null,            -- ISO 9712 (AINDT), PCN, ASNT, CSWIP...
  method_code  text not null references public.ndt_methods(code),
  level        smallint not null check (level between 1 and 3),
  sector       text,                     -- e.g. 'Welds', 'Castings', 'Multi-sector'
  cert_number  text,
  issued_on    date,
  expires_on   date,
  cert_file_path text,
  verified_by  uuid references public.company_members(id),
  verified_at  timestamptz,
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.qualifications (member_id);

create table public.vocs (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  member_id    uuid not null references public.company_members(id),
  method_code  text not null references public.ndt_methods(code),
  client_id    uuid references public.clients(id),
  site_id      uuid references public.sites(id),
  procedure_ref text,
  assessed_by  text not null,
  assessed_on  date not null,
  expires_on   date,
  evidence_file_path text,
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.vocs (member_id);

create table public.eye_tests (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  member_id     uuid not null references public.company_members(id),
  tested_on     date not null,
  expires_on    date not null,           -- usually tested_on + 12 months
  near_vision_pass  boolean not null,
  near_vision_detail text,               -- e.g. 'Jaeger J1 at 30 cm, one eye'
  colour_vision_pass boolean,
  colour_vision_detail text,
  examiner      text not null,
  cert_file_path text,
  voided_at     timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on public.eye_tests (member_id);

-- Manual suspend / reinstate by a manager, always with a reason.
create table public.authorisation_overrides (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  member_id    uuid not null references public.company_members(id),
  method_code  text references public.ndt_methods(code),  -- null = all methods
  action       text not null check (action in ('suspend','reinstate')),
  reason       text not null,
  effective_from date not null default current_date,
  effective_to date,
  set_by       uuid references public.company_members(id),
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Live status --------------------------------------------------------------------

create or replace function ft.date_status(p_expires date, p_warn_days int default 60)
returns text language sql stable as $$
  select case
    when p_expires is null then 'current'
    when p_expires < current_date then 'expired'
    when p_expires <= current_date + p_warn_days then 'expiring'
    else 'current' end;
$$;

-- What each technician may sign for today, per method.
create or replace view public.technician_authorisations
with (security_invoker = true) as
with best_qual as (
  select distinct on (q.member_id, q.method_code)
         q.company_id, q.member_id, q.method_code, q.level, q.expires_on, q.id as qualification_id
    from public.qualifications q
   where q.voided_at is null
   order by q.member_id, q.method_code,
            (q.expires_on is null or q.expires_on >= current_date) desc, q.level desc, q.expires_on desc nulls first
),
eye as (
  select distinct on (e.member_id) e.member_id, e.expires_on,
         (e.near_vision_pass and e.expires_on >= current_date) as eye_ok
    from public.eye_tests e
   where e.voided_at is null
   order by e.member_id, e.tested_on desc
),
susp as (
  select o.member_id, o.method_code
    from public.authorisation_overrides o
   where o.voided_at is null and o.action = 'suspend'
     and o.effective_from <= current_date
     and (o.effective_to is null or o.effective_to >= current_date)
)
select bq.company_id, bq.member_id, m.full_name, bq.method_code, bq.level,
       bq.qualification_id, bq.expires_on as qualification_expires_on,
       ft.date_status(bq.expires_on) as qualification_status,
       eye.expires_on as eye_test_expires_on,
       coalesce(eye.eye_ok, false) as eye_test_ok,
       exists (select 1 from susp s where s.member_id = bq.member_id
                 and (s.method_code is null or s.method_code = bq.method_code)) as suspended,
       ( (bq.expires_on is null or bq.expires_on >= current_date)
         and coalesce(eye.eye_ok, false)
         and m.active
         and not exists (select 1 from susp s where s.member_id = bq.member_id
                           and (s.method_code is null or s.method_code = bq.method_code))
       ) as authorised
  from best_qual bq
  join public.company_members m on m.id = bq.member_id
  left join eye on eye.member_id = bq.member_id;

-- Check used by reports before sign-off (VoC only when the client/site needs it).
create or replace function ft.can_sign(p_member uuid, p_method text, p_site uuid default null)
returns boolean language sql stable as $$
  select coalesce((select a.authorised and a.level >= 2
                     from public.technician_authorisations a
                    where a.member_id = p_member and a.method_code = p_method), false)
     and (
       not coalesce((select coalesce(s.requires_voc, c.requires_voc)
                       from public.sites s join public.clients c on c.id = s.client_id
                      where s.id = p_site), false)
       or exists (select 1 from public.vocs v
                   join public.sites s on s.id = p_site
                  where v.member_id = p_member and v.method_code = p_method and v.voided_at is null
                    and (v.expires_on is null or v.expires_on >= current_date)
                    and (v.site_id = p_site or (v.site_id is null and v.client_id = s.client_id)))
     );
$$;

-- Everything due in the next N days, for dashboards and reminder emails.
create or replace view public.expiring_items
with (security_invoker = true) as
  select company_id, member_id, 'qualification' as kind, method_code || ' L' || level as label, expires_on
    from public.qualifications where voided_at is null and expires_on is not null
  union all
  select company_id, member_id, 'voc', method_code || coalesce(' – ' || procedure_ref, ''), expires_on
    from public.vocs where voided_at is null and expires_on is not null
  union all
  select company_id, member_id, 'eye_test', 'Eye test', expires_on
    from public.eye_tests where voided_at is null;

-- RLS + tracking -------------------------------------------------------------------

alter table public.ndt_methods enable row level security;
create policy methods_read on public.ndt_methods for select to authenticated using (true);

do $$
declare t text;
begin
  foreach t in array array['clients','sites','qualifications','vocs','eye_tests','authorisation_overrides'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (ft.is_member(company_id))', t||'_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (ft.is_manager(company_id))', t||'_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (ft.is_manager(company_id)) with check (ft.is_manager(company_id))', t||'_update', t);
    execute format('create trigger touch before update on public.%I for each row execute function ft.touch_updated_at()', t);
    perform ft.track(format('public.%I', t)::regclass);
  end loop;
end $$;

-- Office staff can manage clients and sites too.
create policy clients_office on public.clients for all to authenticated
  using (ft.has_role(company_id, '{office}')) with check (ft.has_role(company_id, '{office}'));
create policy sites_office on public.sites for all to authenticated
  using (ft.has_role(company_id, '{office}')) with check (ft.has_role(company_id, '{office}'));
