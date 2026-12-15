-- Stage 2: stamps for who voided/created records, audit viewer helpers,
-- job team management, and file storage (Supabase only).

-- Who voided it: filled in by the database, not the app ----------------------------
create or replace function ft.stamp_void()
returns trigger language plpgsql as $$
begin
  if old.voided_at is null and new.voided_at is not null then
    new.voided_at := now();
    new.voided_by := ft.my_member_id(new.company_id);
  elsif old.voided_at is not null and new.voided_at is distinct from old.voided_at then
    raise exception 'A voided record cannot be un-voided.' using errcode = 'P0001';
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
      join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
     where c.table_schema = 'public' and c.column_name = 'voided_at' and tb.table_type = 'BASE TABLE'
       -- Fieldtrace tables only (all carry company_id), in case it shares a database.
       and exists (select 1 from information_schema.columns k
                    where k.table_schema = 'public' and k.table_name = c.table_name and k.column_name = 'company_id')
  loop
    execute format('create trigger stamp_void before update on public.%I
                    for each row execute function ft.stamp_void()', t);
  end loop;
end $$;

-- Who created the job ----------------------------------------------------------------
create or replace function ft.stamp_created_by()
returns trigger language plpgsql as $$
begin
  new.created_by := coalesce(ft.my_member_id(new.company_id), new.created_by);
  return new;
end $$;
create trigger stamp_created_by before insert on public.jobs
  for each row execute function ft.stamp_created_by();

-- Job team: give it an id so it can be audited; removal = void ----------------------
alter table public.job_members add column id uuid not null default gen_random_uuid();
alter table public.job_members add column voided_at timestamptz;
alter table public.job_members add column voided_by uuid;
alter table public.job_members add column void_reason text;
alter table public.job_members add column created_at timestamptz not null default now();
alter table public.job_members add column updated_at timestamptz not null default now();
alter table public.job_members drop constraint job_members_pkey;
alter table public.job_members add primary key (id);
create unique index job_members_active on public.job_members (job_id, member_id) where voided_at is null;
create policy job_members_update on public.job_members for update to authenticated
  using (ft.has_role(company_id, '{admin,manager,office}'))
  with check (ft.has_role(company_id, '{admin,manager,office}'));
create trigger touch before update on public.job_members for each row execute function ft.touch_updated_at();
create trigger stamp_void before update on public.job_members for each row execute function ft.stamp_void();
select ft.track('public.job_members');

-- Technicians can move their own jobs along (status only is enforced in the app;
-- every change is audited).
create policy jobs_team_update on public.jobs for update to authenticated
  using (exists (select 1 from public.job_members jm
                  where jm.job_id = jobs.id and jm.voided_at is null
                    and jm.member_id = ft.my_member_id(jobs.company_id)))
  with check (ft.is_member(company_id));

-- Audit viewer helpers (public wrappers: the API only exposes public) -------------
create or replace view public.audit_entries
with (security_invoker = true) as
select l.id, l.company_id, l.table_name, l.record_id, l.action, l.changed_fields,
       l.old_row, l.new_row, l.reason, l.app_version, l.at,
       l.user_id, m.full_name as user_name
  from audit.log l
  left join public.company_members m on m.user_id = l.user_id and m.company_id = l.company_id;

create or replace function public.verify_audit_chain(p_company uuid)
returns table (ok boolean, entries bigint, broken_at bigint)
language plpgsql stable security definer set search_path = '' as $$
declare v_broken bigint;
begin
  if not ft.has_role(p_company, '{admin,manager,reviewer}') then
    raise exception 'Only admins, managers and reviewers can verify the audit trail.';
  end if;
  select v.broken_at into v_broken from audit.verify_chain(p_company) v limit 1;
  return query select v_broken is null,
                      (select count(*) from audit.log where company_id = p_company),
                      v_broken;
end $$;
grant execute on function public.verify_audit_chain(uuid) to authenticated;

-- Members can see each other's names in the audit viewer; the view uses this.
grant select on public.audit_entries to authenticated;

-- Company setup finished ---------------------------------------------------------------
create or replace function public.complete_setup(p_company uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not ft.has_role(p_company, '{admin}') then raise exception 'Admins only'; end if;
  update public.companies set setup_completed_at = coalesce(setup_completed_at, now()) where id = p_company;
end $$;
grant execute on function public.complete_setup(uuid) to authenticated;

-- File storage (certs, photos, issued reports). Supabase only; the Windows app
-- stores files on disk. Path convention: <company_id>/<area>/<file>.
-- Never errors on paths that aren't a company id (other apps' buckets in a shared project).
create or replace function ft.file_company(p_bucket text, p_name text)
returns uuid language plpgsql immutable as $$
begin
  if p_bucket <> 'company-files' then return null; end if;
  return split_part(p_name, '/', 1)::uuid;
exception when invalid_text_representation then return null;
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage')
     and to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('company-files', 'company-files', false)
      on conflict (id) do nothing;
    execute $p$create policy ft_files_read on storage.objects for select to authenticated
      using (bucket_id = 'company-files' and coalesce(ft.is_member(ft.file_company(bucket_id, name)), false))$p$;
    execute $p$create policy ft_files_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'company-files' and coalesce(ft.is_member(ft.file_company(bucket_id, name)), false))$p$;
    -- No update/delete policies: uploaded evidence is never replaced or removed.
  end if;
end $$;
