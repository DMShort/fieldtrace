-- Procedures register (document control) and client-specific techniques.
--
--  PROCEDURE  number + revision, method, optional client/site, standard, acceptance, the controlled PDF.
--             draft ─approve (Level 3: in-house with a current L3 in the method, or an external L3 named with
--             their certificate)─► approved ─revise (reason)─► new draft revision ─approve─► old one superseded.
--             Approved revisions are locked. Withdrawn ones can't be used on new work.
--  LIMITS     A procedure can set its own test limits for a results sheet (procedure_rules). On a worksheet the
--             procedure's limit wins, then the company's, then the default.
--  LIBRARY    A library entry can point at a procedure and belong to a client (or site). The job pack picker shows
--             the job's client's entries first. When a new revision is approved, entries move to it.
--  JOB PACK   Items keep the procedure (id + "NUMBER Rev X" text). Superseded / withdrawn / draft revisions can't
--             be added to new work. Work already under way keeps the revision it started with.
--  VoCs       A VoC can name a procedure (procedure_ref = number). Where the client requires VoCs, a VoC that names
--             a procedure only counts for that procedure; a VoC with no procedure covers the method.

create table public.procedures (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id),
  number          text not null check (length(trim(number)) between 1 and 60),
  revision        text not null check (length(trim(revision)) between 1 and 20),
  title           text not null,
  method_code     text not null references public.ndt_methods(code),
  client_id       uuid references public.clients(id),
  site_id         uuid references public.sites(id),
  standard        text, acceptance text, scope text, notes text,
  effective_on    date,
  status          text not null default 'draft' check (status in ('draft', 'approved', 'superseded', 'withdrawn')),
  approved_by     uuid references public.company_members(id),
  approved_external text,                    -- external Level 3: name and certificate number
  approved_at     timestamptz,
  supersedes      uuid references public.procedures(id),
  superseded_by   uuid references public.procedures(id),
  superseded_at   timestamptz,
  revision_reason text,
  withdrawn_reason text, withdrawn_at timestamptz,
  created_by      uuid references public.company_members(id),
  voided_at       timestamptz, voided_by uuid, void_reason text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index procedures_rev_once on public.procedures (company_id, upper(trim(number)), upper(trim(revision))) where voided_at is null;
create unique index procedures_one_current on public.procedures (company_id, upper(trim(number))) where status = 'approved' and voided_at is null;
create index on public.procedures (company_id, method_code);

create table public.procedure_rules (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  procedure_id uuid not null references public.procedures(id),
  template     text not null,
  key          text not null,
  label        text not null,
  required     boolean not null default true,
  min_value    numeric, max_value numeric, unit text,
  when_key     text, when_value text,
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (min_value is null or max_value is null or min_value <= max_value)
);
create unique index procedure_rules_once on public.procedure_rules
  (procedure_id, template, key, coalesce(when_key, ''), coalesce(when_value, '')) where voided_at is null;

alter table public.technique_library
  add column procedure_id uuid references public.procedures(id),
  add column client_id uuid references public.clients(id),
  add column site_id uuid references public.sites(id);
alter table public.job_pack_items add column procedure_id uuid references public.procedures(id);

-- Guards ------------------------------------------------------------------------------------------------
create or replace function ft.guard_procedure()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('ft.workflow', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'A new procedure starts as a draft — approve it when it''s ready.' using errcode = 'P0001'; end if;
    new.created_by := coalesce(ft.my_member_id(new.company_id), new.created_by);
    new.approved_by := null; new.approved_at := null; new.approved_external := null;
    new.superseded_by := null; new.superseded_at := null;
  else
    if old.status <> 'draft' and (to_jsonb(new) - array['updated_at', 'voided_at', 'voided_by', 'void_reason'])
                                 is distinct from (to_jsonb(old) - array['updated_at', 'voided_at', 'voided_by', 'void_reason']) then
      raise exception 'Procedure % Rev % is %. It can''t be edited — make a new revision.', old.number, old.revision, old.status using errcode = 'P0001';
    end if;
    if old.status <> 'draft' and new.voided_at is not null and old.voided_at is null then
      raise exception 'Only a draft can be deleted. Withdraw an approved procedure instead.' using errcode = 'P0001';
    end if;
    if (new.status, new.approved_by, new.approved_at, new.approved_external, new.superseded_by, new.supersedes)
       is distinct from (old.status, old.approved_by, old.approved_at, old.approved_external, old.superseded_by, old.supersedes) then
      raise exception 'Approval and revisions go through Approve / Revise / Withdraw.' using errcode = 'P0001';
    end if;
  end if;
  if new.site_id is not null and new.client_id is not null
     and not exists (select 1 from public.sites where id = new.site_id and client_id = new.client_id) then
    raise exception 'That site belongs to a different client.' using errcode = 'P0001';
  end if;
  if (new.client_id is not null and not exists (select 1 from public.clients where id = new.client_id and company_id = new.company_id))
     or (new.site_id is not null and not exists (select 1 from public.sites where id = new.site_id and company_id = new.company_id)) then
    raise exception 'Wrong company.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard before insert or update on public.procedures for each row execute function ft.guard_procedure();

create or replace function ft.guard_procedure_rule()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p record;
begin
  if coalesce(current_setting('ft.workflow', true), '') = 'on' then return new; end if;
  select * into p from public.procedures where id = new.procedure_id;
  if p.company_id is distinct from new.company_id then raise exception 'Wrong company.' using errcode = 'P0001'; end if;
  if p.status <> 'draft' then
    raise exception 'Limits are part of Procedure % Rev % (%). Make a new revision to change them.', p.number, p.revision, p.status using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard before insert or update on public.procedure_rules for each row execute function ft.guard_procedure_rule();

-- Library entries and pack items: only current (approved) revisions; the text follows the register.
create or replace function ft.guard_procedure_link()
returns trigger language plpgsql security definer set search_path = '' as $$
declare p record;
begin
  if new.procedure_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.procedure_id is not distinct from old.procedure_id then return new; end if;
  select * into p from public.procedures where id = new.procedure_id and voided_at is null;
  if p is null or p.company_id <> new.company_id then raise exception 'Procedure not found.' using errcode = 'P0001'; end if;
  if p.status <> 'approved' and coalesce(current_setting('ft.workflow', true), '') <> 'on' then
    raise exception 'Procedure % Rev % is % — use the current approved revision.', p.number, p.revision,
      case p.status when 'draft' then 'still a draft' else p.status end using errcode = 'P0001';
  end if;
  if p.method_code <> new.method_code then
    raise exception 'Procedure % is for %, not %.', p.number, p.method_code, new.method_code using errcode = 'P0001';
  end if;
  new.procedure := p.number || ' Rev ' || p.revision;
  if tg_table_name = 'technique_library' then
    if p.client_id is not null and new.client_id is distinct from p.client_id then new.client_id := p.client_id; end if;
    if p.site_id is not null and new.site_id is distinct from p.site_id then new.site_id := p.site_id; end if;
  end if;
  return new;
end $$;
create trigger procedure_link before insert or update on public.technique_library for each row execute function ft.guard_procedure_link();
create trigger procedure_link before insert or update on public.job_pack_items for each row execute function ft.guard_procedure_link();

-- RLS, audit ---------------------------------------------------------------------------------------------------
alter table public.procedures enable row level security;
create policy procedures_read on public.procedures for select to authenticated using (ft.is_member(company_id));
create policy procedures_insert on public.procedures for insert to authenticated with check (ft.has_role(company_id, '{admin,manager,reviewer}'));
create policy procedures_update on public.procedures for update to authenticated
  using (ft.has_role(company_id, '{admin,manager,reviewer}')) with check (ft.has_role(company_id, '{admin,manager,reviewer}'));
alter table public.procedure_rules enable row level security;
create policy procedure_rules_read on public.procedure_rules for select to authenticated using (ft.is_member(company_id));
create policy procedure_rules_insert on public.procedure_rules for insert to authenticated with check (ft.has_role(company_id, '{admin,manager,reviewer}'));
create policy procedure_rules_update on public.procedure_rules for update to authenticated
  using (ft.has_role(company_id, '{admin,manager,reviewer}')) with check (ft.has_role(company_id, '{admin,manager,reviewer}'));
do $$
declare t text;
begin
  foreach t in array array['procedures', 'procedure_rules'] loop
    execute format('create trigger touch before update on public.%I for each row execute function ft.touch_updated_at()', t);
    execute format('create trigger stamp_void before update on public.%I for each row execute function ft.stamp_void()', t);
    perform ft.track(format('public.%I', t)::regclass);
  end loop;
end $$;

-- The controlled copy (PDF) is attached to the procedure; it's frozen once approved.
alter table public.attachments drop constraint attachments_record_table_check,
  add constraint attachments_record_table_check check (record_table in ('qualifications', 'vocs', 'eye_tests', 'calibrations', 'consumables', 'equipment', 'procedures'));

create or replace function ft.guard_attachment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_locked timestamptz; v_company uuid;
begin
  if tg_op = 'INSERT' then
    new.uploaded_by := ft.my_member_id(new.company_id);
  elsif (new.path, new.sha256, new.size_bytes, new.mime, new.worksheet_id, new.record_table, new.record_id)
        is distinct from (old.path, old.sha256, old.size_bytes, old.mime, old.worksheet_id, old.record_table, old.record_id) then
    raise exception 'An uploaded file can''t be changed — remove it (with a reason) and upload again.' using errcode = 'P0001';
  end if;
  if new.worksheet_id is not null then
    select company_id, locked_at into v_company, v_locked from public.worksheets where id = new.worksheet_id;
    if new.row_id is not null and not exists (select 1 from public.worksheet_rows where id = new.row_id and worksheet_id = new.worksheet_id) then
      raise exception 'That row belongs to different results.' using errcode = 'P0001';
    end if;
    if v_locked is not null and coalesce(current_setting('ft.workflow', true), '') <> 'on' then
      raise exception 'These results are submitted for reporting and locked. Open a raw data revision to change photos.' using errcode = 'P0001';
    end if;
  else
    execute format('select company_id from public.%I where id = $1', new.record_table) into v_company using new.record_id;
    if new.record_table = 'procedures' and coalesce(current_setting('ft.workflow', true), '') <> 'on'
       and (select status from public.procedures where id = new.record_id) <> 'draft' then
      raise exception 'The controlled copy of an approved procedure can''t be changed — make a new revision.' using errcode = 'P0001';
    end if;
  end if;
  if v_company is distinct from new.company_id then
    raise exception 'That record belongs to another company.' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- Workflow ----------------------------------------------------------------------------------------------------
create or replace function ft.is_level3(p_member uuid, p_method text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.qualifications q
                  where q.member_id = p_member and q.method_code = p_method and q.level >= 3 and q.voided_at is null
                    and (q.expires_on is null or q.expires_on >= current_date));
$$;

create or replace function public.approve_procedure(p_proc uuid, p_external text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare p record; v_me uuid; v_old uuid; v_l3 boolean;
begin
  select * into p from public.procedures where id = p_proc and voided_at is null for update;
  if p is null or not ft.has_role(p.company_id, '{admin,manager,reviewer}') then raise exception 'Not allowed.'; end if;
  if p.status <> 'draft' then raise exception 'Only a draft can be approved.'; end if;
  v_me := ft.my_member_id(p.company_id);
  v_l3 := ft.is_level3(v_me, p.method_code);
  if not v_l3 and coalesce(trim(p_external), '') = '' then
    raise exception 'Approval needs a Level 3 in %. You don''t hold a current % Level 3 — enter the external Level 3''s name and certificate number.', p.method_code, p.method_code;
  end if;
  perform ft.begin_workflow(format('Procedure %s Rev %s approved%s', p.number, p.revision,
          case when v_l3 then '' else ' — Level 3: ' || trim(p_external) end));
  select id into v_old from public.procedures
   where company_id = p.company_id and upper(trim(number)) = upper(trim(p.number)) and status = 'approved' and voided_at is null;
  if v_old is not null then
    update public.procedures set status = 'superseded', superseded_by = p_proc, superseded_at = now() where id = v_old;
    -- Library entries move to the new revision.
    update public.technique_library set procedure_id = p_proc where procedure_id = v_old and voided_at is null;
  end if;
  update public.procedures set status = 'approved', approved_by = v_me, approved_at = now(),
         approved_external = case when v_l3 then null else trim(p_external) end,
         supersedes = coalesce(supersedes, v_old), effective_on = coalesce(effective_on, current_date)
   where id = p_proc;
end $$;

create or replace function public.revise_procedure(p_proc uuid, p_revision text, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare p record; v_new uuid;
begin
  select * into p from public.procedures where id = p_proc and voided_at is null;
  if p is null or not ft.has_role(p.company_id, '{admin,manager,reviewer}') then raise exception 'Not allowed.'; end if;
  if p.status <> 'approved' then raise exception 'Revise the current approved revision.'; end if;
  if coalesce(trim(p_revision), '') = '' or coalesce(trim(p_reason), '') = '' then raise exception 'Give the new revision and the reason for it.'; end if;
  if exists (select 1 from public.procedures where company_id = p.company_id and upper(trim(number)) = upper(trim(p.number)) and status = 'draft' and voided_at is null) then
    raise exception 'There''s already a draft revision of %.', p.number;
  end if;
  perform set_config('ft.change_reason', format('Procedure %s Rev %s drafted: %s', p.number, trim(p_revision), trim(p_reason)), true);
  insert into public.procedures (company_id, number, revision, title, method_code, client_id, site_id, standard, acceptance, scope, notes, revision_reason, supersedes)
  values (p.company_id, p.number, trim(p_revision), p.title, p.method_code, p.client_id, p.site_id, p.standard, p.acceptance, p.scope, p.notes, trim(p_reason), p_proc)
  returning id into v_new;
  insert into public.procedure_rules (company_id, procedure_id, template, key, label, required, min_value, max_value, unit, when_key, when_value)
  select company_id, v_new, template, key, label, required, min_value, max_value, unit, when_key, when_value
    from public.procedure_rules where procedure_id = p_proc and voided_at is null;
  return v_new;
end $$;

create or replace function public.withdraw_procedure(p_proc uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare p record;
begin
  select * into p from public.procedures where id = p_proc and voided_at is null;
  if p is null or not ft.has_role(p.company_id, '{admin,manager,reviewer}') then raise exception 'Not allowed.'; end if;
  if p.status <> 'approved' then raise exception 'Only an approved procedure can be withdrawn.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason.'; end if;
  perform ft.begin_workflow(format('Procedure %s Rev %s withdrawn: %s', p.number, p.revision, trim(p_reason)));
  update public.procedures set status = 'withdrawn', withdrawn_reason = trim(p_reason), withdrawn_at = now() where id = p_proc;
end $$;

-- Limits for one worksheet: the procedure's, then the company's, then the default.
create or replace function ft.ws_rules(p_ws uuid)
returns table (template text, key text, label text, required boolean, min_value numeric, max_value numeric, unit text,
               when_key text, when_value text, source text)
language sql stable security definer set search_path = '' as $$
  with w as (select w.company_id, w.template, i.procedure_id from public.worksheets w join public.job_pack_items i on i.id = w.pack_item_id where w.id = p_ws),
  r as (
    select pr.template, pr.key, pr.label, pr.required, pr.min_value, pr.max_value, pr.unit, pr.when_key, pr.when_value, 'procedure' as source, 0 as pri
      from public.procedure_rules pr, w where pr.procedure_id = w.procedure_id and pr.template = w.template and pr.voided_at is null
    union all
    select t.template, t.key, t.label, t.required, t.min_value, t.max_value, t.unit, t.when_key, t.when_value,
           case when t.company_id is null then 'default' else 'company' end, case when t.company_id is null then 2 else 1 end
      from public.template_rules t, w where t.template = w.template and t.voided_at is null and (t.company_id is null or t.company_id = w.company_id))
  select distinct on (r.key, coalesce(r.when_key, ''), coalesce(r.when_value, ''))
         r.template, r.key, r.label, r.required, r.min_value, r.max_value, r.unit, r.when_key, r.when_value, r.source
    from r order by r.key, coalesce(r.when_key, ''), coalesce(r.when_value, ''), r.pri;
$$;
create or replace function public.worksheet_rules(p_ws uuid)
returns table (template text, key text, label text, required boolean, min_value numeric, max_value numeric, unit text,
               when_key text, when_value text, source text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.worksheets w where w.id = p_ws and ft.is_member(w.company_id)) then raise exception 'Worksheet not found'; end if;
  return query select * from ft.ws_rules(p_ws);
end $$;

-- VoC check that knows the job's procedure.
create or replace function ft.item_procedure_number(p_item uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(p.number, nullif(trim(regexp_replace(i.procedure, '\s+Rev\.?\s*\S+\s*$', '', 'i')), ''))
    from public.job_pack_items i left join public.procedures p on p.id = i.procedure_id where i.id = p_item;
$$;

create or replace function ft.can_sign_item(p_member uuid, p_method text, p_site uuid, p_item uuid)
returns boolean language sql stable security definer set search_path = '' as $$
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
                    and (v.site_id = p_site or (v.site_id is null and v.client_id = s.client_id))
                    and (coalesce(trim(v.procedure_ref), '') = '' or ft.item_procedure_number(p_item) is null
                         or upper(trim(v.procedure_ref)) = upper(ft.item_procedure_number(p_item))))
     );
$$;

create or replace function public.worksheet_problems(p_ws uuid, p_member uuid default null)
returns table (problem text) language plpgsql stable security definer set search_path = '' as $$
declare w record; v_member uuid; v_site uuid; v_kind text; r record;
begin
  select * into w from public.worksheets where id = p_ws;
  if w is null or not ft.is_member(w.company_id) then raise exception 'Worksheet not found'; end if;
  v_member := coalesce(p_member, ft.my_member_id(w.company_id));
  select site_id into v_site from public.jobs where id = w.job_id;
  v_kind := case when w.template like '%thickness%' then 'thickness' else 'results' end;

  if not exists (select 1 from public.technician_authorisations a
                  where a.member_id = v_member and a.method_code = w.method_code and a.authorised and a.level >= 2) then
    problem := format('Not authorised for %s today (needs a current Level 2+ certificate, a current eye test and no suspension).', w.method_code); return next;
  elsif not ft.can_sign_item(v_member, w.method_code, v_site, w.pack_item_id) then
    problem := format('This client/site requires a current %s VoC%s.', w.method_code,
                      coalesce(' for procedure ' || ft.item_procedure_number(w.pack_item_id), '')); return next;
  end if;

  if not exists (select 1 from public.worksheet_rows where worksheet_id = p_ws and voided_at is null) then
    problem := 'No results recorded.'; return next;
  elsif v_kind = 'thickness' and exists (select 1 from public.worksheet_rows where worksheet_id = p_ws and voided_at is null
              and nullif(data->>'value', '') is null and coalesce(trim(data->>'comment'), '') = '') then
    problem := 'Some readings are blank — enter a value or a comment (e.g. "No access").'; return next;
  elsif v_kind = 'results' and exists (select 1 from public.worksheet_rows where worksheet_id = p_ws and voided_at is null
              and coalesce(data->>'result', '') = '') then
    problem := 'Some rows have no result (Accept / Reject / Not tested).'; return next;
  end if;

  for r in select t.* from ft.ws_rules(p_ws) t
            where t.when_key is null or w.content->>t.when_key = t.when_value loop
    if r.key = '_consumables' then
      if r.required and not exists (select 1 from public.worksheet_consumables where worksheet_id = p_ws and voided_at is null) then
        problem := format('No consumables listed (%s).', lower(r.label)); return next;
      end if;
      continue;
    end if;
    if coalesce(trim(w.content->>r.key), '') = '' then
      if r.required then problem := format('Record the %s.', lower(r.label)); return next; end if;
      continue;
    end if;
    if r.min_value is not null or r.max_value is not null then
      declare v numeric;
      begin
        v := replace(w.content->>r.key, ',', '.')::numeric;
        if (r.min_value is not null and v < r.min_value) or (r.max_value is not null and v > r.max_value) then
          problem := format('%s is %s %s — must be %s.', r.label, v, coalesce(r.unit, ''),
            case when r.min_value is not null and r.max_value is not null then format('%s–%s %s', r.min_value, r.max_value, coalesce(r.unit, ''))
                 when r.min_value is not null then format('at least %s %s', r.min_value, coalesce(r.unit, ''))
                 else format('no more than %s %s', r.max_value, coalesce(r.unit, '')) end);
          return next;
        end if;
      exception when invalid_text_representation then
        problem := format('%s must be a number.', r.label); return next;
      end;
    end if;
  end loop;

  for r in select coalesce(c.product, wc.description) as name, coalesce(c.batch_no, wc.batch_no) as batch,
                  coalesce(c.expires_on, wc.expires_on) as expires_on
             from public.worksheet_consumables wc left join public.consumables c on c.id = wc.consumable_id
            where wc.worksheet_id = p_ws and wc.voided_at is null loop
    if r.expires_on is not null and r.expires_on < current_date then
      problem := format('%s batch %s expired %s.', r.name, coalesce(r.batch, '?'), to_char(r.expires_on, 'DD/MM/YYYY')); return next;
    end if;
  end loop;

  -- Equipment is required unless the sheet's rules say otherwise (e.g. QA document review).
  if coalesce((select t.required from ft.ws_rules(p_ws) t where t.key = '_equipment' limit 1), true)
     and not exists (select 1 from public.worksheet_equipment where worksheet_id = p_ws and voided_at is null) then
    problem := 'No equipment listed.'; return next;
  end if;
  for r in select e.category, e.serial_no, s.cal_due_on
             from public.worksheet_equipment we
             join public.equipment e on e.id = we.equipment_id
             join public.equipment_status_now s on s.id = e.id
            where we.worksheet_id = p_ws and we.voided_at is null and not coalesce(s.usable, false) loop
    problem := format('%s S/N %s is not usable (out of calibration%s or not in service).', r.category, r.serial_no,
                      case when r.cal_due_on is not null then ', due ' || to_char(r.cal_due_on, 'DD/MM/YYYY') else '' end);
    return next;
  end loop;
end $$;

-- Demo: a client procedure with stricter limits, a revised company procedure, library entries per client.
create or replace function ft.seed_demo_procedures(co uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare mgr uuid; c1 uuid; c2 uuid; p_wa uuid; p_ut2 uuid; p_ut3 uuid; p_mt uuid; p_hf uuid; n int := 0;
begin
  perform set_config('ft.workflow', 'on', true);
  perform set_config('ft.change_reason', 'Demo seed: procedures register', true);
  select id into mgr from public.company_members where company_id = co and invite_email = 'manager@demo.fieldtrace';
  select id into c1 from public.clients where company_id = co and name = 'Westbay Alumina';
  select id into c2 from public.clients where company_id = co and name = 'Harbour Fabrication';

  insert into public.procedures (company_id, number, revision, title, method_code, standard, acceptance, status, approved_by, approved_at, effective_on, superseded_at)
  values (co, 'CN-UT-002', '2', 'Ultrasonic thickness testing', 'UT', 'AS 3788', 'Client minimum allowable thickness', 'superseded', mgr, now() - interval '400 days', current_date - 400, now() - interval '120 days')
  returning id into p_ut2;
  insert into public.procedures (company_id, number, revision, title, method_code, standard, acceptance, status, approved_by, approved_at, effective_on, supersedes, revision_reason)
  values (co, 'CN-UT-002', '3', 'Ultrasonic thickness testing', 'UT', 'AS 3788', 'Client minimum allowable thickness', 'approved', mgr, now() - interval '120 days', current_date - 120, p_ut2,
          'Added dual-element probe verification on step wedge')
  returning id into p_ut3;
  update public.procedures set superseded_by = p_ut3 where id = p_ut2;
  insert into public.procedures (company_id, number, revision, title, method_code, client_id, standard, acceptance, status, approved_by, approved_at, effective_on, notes)
  values (co, 'WA-UT-004', '2', 'Westbay Alumina — UT thickness of pressure equipment', 'UT', c1, 'AS 3788', 'Westbay minimum allowable per TML register', 'approved', mgr,
          now() - interval '200 days', current_date - 200, 'Client procedure. Technicians need a Westbay VoC to WA-UT-004.')
  returning id into p_wa;
  insert into public.procedure_rules (company_id, procedure_id, template, key, label, required, min_value, max_value, unit) values
    (co, p_wa, 'ut_thickness', 'temperature', 'Surface temperature', true, -10, 50, '°C');
  insert into public.procedures (company_id, number, revision, title, method_code, standard, acceptance, status, approved_by, approved_at, effective_on)
  values (co, 'CN-MT-001', '5', 'Magnetic particle testing — visible', 'MT', 'AS 1171', 'Per job (AS/NZS 1554.1 or AS 4037)', 'approved', mgr, now() - interval '300 days', current_date - 300)
  returning id into p_mt;
  insert into public.procedures (company_id, number, revision, title, method_code, client_id, standard, acceptance, status, approved_by, approved_at, effective_on)
  values (co, 'HF-MT-01', '1', 'Harbour Fabrication — MT of structural welds', 'MT', c2, 'AS 1171', 'AS/NZS 1554.1 Table 7.4 (SP)', 'approved', mgr, now() - interval '90 days', current_date - 90)
  returning id into p_hf;
  insert into public.procedure_rules (company_id, procedure_id, template, key, label, required, min_value, max_value, unit) values
    (co, p_hf, 'mt_visible', 'white_light', 'White light at the surface', true, 1000, null, 'lx');

  update public.technique_library set procedure_id = p_ut3 where company_id = co and name = 'UT thickness survey — pressure equipment';
  update public.technique_library set procedure_id = p_mt where company_id = co and procedure = 'CN-MT-001 Rev 5';
  insert into public.technique_library (company_id, name, method_code, template, standard, acceptance, extent, procedure_id, client_id) values
    (co, 'UT thickness — Westbay (WA-UT-004)', 'UT', 'ut_thickness', 'AS 3788', 'Westbay minimum allowable per TML register', 'As per TML list', p_wa, c1),
    (co, 'MT — Harbour Fab structural (HF-MT-01)', 'MT', 'mt_visible', 'AS/NZS 1554.1', 'AS/NZS 1554.1 Table 7.4 (SP)', '100% of welds listed', p_hf, c2);

  -- The Westbay digester job uses the client's procedure (the demo VoCs are to WA-UT-004).
  update public.job_pack_items i set procedure_id = p_wa, acceptance = 'Min allowable 10.5 mm (Westbay TML)'
    from public.jobs j where j.id = i.job_id and j.company_id = co and j.title like 'Digester 3%';
  perform set_config('ft.workflow', '', true);
  return co;
end $$;
revoke execute on function ft.seed_demo_procedures(uuid) from public;

create or replace function ft.reset_demo()
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_old uuid[]; t record; pass int := 0; left_ int; v_new uuid;
begin
  select array_agg(id) into v_old from public.companies where is_demo;
  if v_old is not null then
    perform set_config('ft.purge', 'demo', true);
    perform set_config('ft.workflow', 'on', true);
    loop
      pass := pass + 1; left_ := 0;
      for t in select distinct c.conrelid::regclass as tbl, a.attname as col
                 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
                where c.contype = 'f' and c.confrelid = 'public.companies'::regclass and array_length(c.conkey, 1) = 1 loop
        begin
          execute format('delete from %s where %I = any($1)', t.tbl, t.col) using v_old;
        exception when foreign_key_violation then left_ := left_ + 1;
        end;
      end loop;
      exit when left_ = 0;
      if pass > 25 then raise exception 'Demo reset could not untangle the demo records.'; end if;
    end loop;
    delete from public.companies where id = any(v_old);
    perform set_config('ft.purge', '', true);
    perform set_config('ft.workflow', '', true);
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'instance_id')
     and to_regprocedure('extensions.crypt(text,text)') is not null then
    execute $q$update auth.users set encrypted_password = extensions.crypt('fieldtrace', extensions.gen_salt('bf'))
                where email like '%@demo.fieldtrace'$q$;
  end if;
  v_new := ft.seed_demo_procedures(ft.seed_demo());
  update public.companies set public_demo = true where id = v_new;
  return v_new;
end $$;
revoke execute on function ft.reset_demo() from public;

do $$
declare f text;
begin
  foreach f in array array['public.approve_procedure(uuid, text)', 'public.revise_procedure(uuid, text, text)',
    'public.withdraw_procedure(uuid, text)', 'public.worksheet_rules(uuid)'] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke execute on function %s from anon', f); end if;
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
