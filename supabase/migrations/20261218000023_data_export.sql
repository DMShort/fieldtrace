-- Data export: an admin downloads everything the company holds (records as CSV + JSON, issued documents, files,
-- the audit trail with its chain check). Each export is recorded, so the audit trail shows who took a copy and when.

create table public.data_exports (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  requested_by  uuid references public.company_members(id),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  tables        integer, rows_exported integer, files integer, bytes bigint,
  audit_chain_ok boolean,
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
alter table public.data_exports enable row level security;
create policy data_exports_read on public.data_exports for select to authenticated using (ft.has_role(company_id, '{admin}'));
create trigger touch before update on public.data_exports for each row execute function ft.touch_updated_at();
select ft.track('public.data_exports'::regclass);

-- Which tables to export: every table that belongs to a company (foreign key to companies), plus the company row.
create or replace function public.start_export()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_co uuid; v_id uuid; v_tables text[];
begin
  select company_id into v_co from public.company_members where user_id = auth.uid() and active and 'admin' = any(roles) limit 1;
  if v_co is null then raise exception 'Only an admin can export the company''s data.'; end if;
  select array_agg(distinct c.conrelid::regclass::text order by c.conrelid::regclass::text) into v_tables
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
   where c.contype = 'f' and c.confrelid = 'public.companies'::regclass and array_length(c.conkey, 1) = 1 and a.attname = 'company_id'
     and c.conrelid::regclass::text like 'public.%';
  perform set_config('ft.change_reason', 'Full data export started', true);
  insert into public.data_exports (company_id, requested_by) values (v_co, ft.my_member_id(v_co)) returning id into v_id;
  return jsonb_build_object('export_id', v_id, 'company_id', v_co,
    'tables', (select jsonb_agg(replace(t, 'public.', '')) from unnest(v_tables) t),
    'audit_chain_ok', not exists (select 1 from audit.verify_chain(v_co)));
end $$;

create or replace function public.finish_export(p_export uuid, p_tables integer, p_rows integer, p_files integer, p_bytes bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare e record;
begin
  select * into e from public.data_exports where id = p_export;
  if e is null or not ft.has_role(e.company_id, '{admin}') then raise exception 'Not allowed.'; end if;
  if e.finished_at is not null then return; end if;
  perform set_config('ft.change_reason', 'Full data export finished', true);
  update public.data_exports set finished_at = now(), tables = p_tables, rows_exported = p_rows, files = p_files, bytes = p_bytes,
         audit_chain_ok = not exists (select 1 from audit.verify_chain(e.company_id))
   where id = p_export;
end $$;

-- The audit trail for the export (admins only; audit.log isn't exposed directly).
create or replace function public.export_audit(p_from bigint default 0, p_limit integer default 5000)
returns table (id bigint, at timestamptz, recorded_at timestamptz, table_name text, record_id uuid, action text, changed_fields text[],
               user_name text, reason text, app_version text, old_row jsonb, new_row jsonb, prev_hash text, hash text)
language plpgsql stable security definer set search_path = '' as $$
declare v_co uuid;
begin
  select company_id into v_co from public.company_members where user_id = auth.uid() and active and 'admin' = any(roles) limit 1;
  if v_co is null then raise exception 'Only an admin can export the audit trail.'; end if;
  return query
  select l.id, l.at, l.recorded_at, l.table_name, l.record_id, l.action, l.changed_fields,
         (select m.full_name from public.company_members m where m.user_id = l.user_id and m.company_id = l.company_id limit 1),
         l.reason, l.app_version, l.old_row, l.new_row, l.prev_hash, l.hash
    from audit.log l where l.company_id = v_co and l.id > p_from order by l.id limit least(p_limit, 5000);
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.start_export()', 'public.finish_export(uuid, integer, integer, integer, bigint)', 'public.export_audit(bigint, integer)'] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke execute on function %s from anon', f); end if;
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
