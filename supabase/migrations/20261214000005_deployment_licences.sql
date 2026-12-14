-- Deployment mode and licence keys.
-- Hosted: modules are set by the vendor in company_modules.
-- Self-hosted / local: the company admin applies a signed licence key; the app
-- verifies the signature, then calls public.apply_licence() to switch modules.

create table public.deployment (
  id            boolean primary key default true check (id),   -- single row
  mode          text not null default 'hosted'
                check (mode in ('hosted','self_hosted','local')),
  schema_version text,
  updated_at    timestamptz not null default now()
);
insert into public.deployment (mode) values ('hosted');

alter table public.deployment enable row level security;
create policy deployment_read on public.deployment for select to authenticated using (true);
-- Mode is set by the installer / admin CLI only (no update policy).

create table public.licences (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  licence_id    text not null,
  token         text not null,           -- the signed key exactly as issued
  payload       jsonb not null,          -- decoded contents, for display/reporting
  valid_until   date,
  applied_by    uuid references public.company_members(id),
  applied_at    timestamptz not null default now(),
  voided_at     timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on public.licences (company_id, applied_at desc);

alter table public.licences enable row level security;
create policy licences_read on public.licences for select to authenticated
  using (ft.is_member(company_id));
-- Inserted only through apply_licence (security definer).

create trigger touch before update on public.licences
  for each row execute function ft.touch_updated_at();
select ft.track('public.licences');

-- Apply a licence the app has already verified. Admin only, not in hosted mode.
create or replace function public.apply_licence(p_company uuid, p_token text, p_payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_mode   text;
  v_until  date := nullif(p_payload->>'valid_until','')::date;
  v_mods   text[] := array(select jsonb_array_elements_text(coalesce(p_payload->'modules','[]'::jsonb)));
  v_seats  int := nullif(p_payload->>'seats','')::int;
begin
  select mode into v_mode from public.deployment;
  if v_mode = 'hosted' then
    raise exception 'Licences for hosted accounts are managed by DS Technical.';
  end if;
  if not ft.has_role(p_company, '{admin}') and coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Only a company admin can apply a licence.';
  end if;
  if p_payload->>'deployment' is distinct from v_mode then
    raise exception 'This licence is for a % installation, this one is %.', p_payload->>'deployment', v_mode;
  end if;

  perform ft.set_change_reason('Licence ' || (p_payload->>'licence_id') || ' applied');

  insert into public.licences (company_id, licence_id, token, payload, valid_until, applied_by)
  values (p_company, p_payload->>'licence_id', p_token, p_payload, v_until, ft.my_member_id(p_company));

  -- Base module always; listed modules on; anything not listed switched off.
  insert into public.company_modules (company_id, module_key, active, seats, valid_until)
  select p_company, m.key, (m.is_base or m.key = any(v_mods)), v_seats, v_until
    from public.modules m
  on conflict (company_id, module_key) do update
    set active = excluded.active, seats = excluded.seats, valid_until = excluded.valid_until;
end $$;
grant execute on function public.apply_licence(uuid, text, jsonb) to authenticated;

-- Base module: on by default, but follows its licence row once one exists,
-- so an expired self-hosted/local licence makes everything read-only.
create or replace function ft.has_module(p_company uuid, p_module text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.company_modules cm
                  where cm.company_id = p_company and cm.module_key = p_module)
    then exists (select 1 from public.company_modules cm
                  where cm.company_id = p_company and cm.module_key = p_module and cm.active
                    and (cm.valid_until is null or cm.valid_until >= current_date))
    else exists (select 1 from public.modules mo where mo.key = p_module and mo.is_base)
  end;
$$;
