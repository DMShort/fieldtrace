-- Job packs, worksheets (raw data) and reports.
--
--   Quote ─► Job ─► JOB PACK (manager: techniques, standards, procedures, acceptance)
--                     │  technician on site may: change technique · add supplementary ·
--                     │  change scope — always with a reason, flagged for the manager
--                     ▼
--                 WORKSHEETS (one per pack item: results/readings, equipment, technician completes)
--                     ▼
--                 REPORT (one combined job report, or one per technique — pick the worksheets)
--                     draft ─submit─► submitted ─approve─► approved ─issue─► issued ─revise─► draft
--
-- Rules enforced here (not just in the app):
-- • Completing a worksheet checks the technician is authorised today for that
--   method (certificate, eye test, no suspension, VoC where required) and that
--   every piece of equipment is in service and in calibration.
-- • Completed worksheets and submitted reports are locked. Reopening needs a reason.
-- • Issuing freezes an exact copy (snapshot + SHA-256) containing only the report.

-- Technique library: the company's standard set-ups, reused when building packs -----------
create table public.technique_library (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  name         text not null,                     -- e.g. "MT — structural welds, AS/NZS 1554.1 SP"
  method_code  text not null references public.ndt_methods(code),
  template     text not null,                     -- worksheet type (app template key)
  standard     text, procedure text, acceptance text, extent text, notes text,
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Job pack items ----------------------------------------------------------------------------
create type public.pack_item_status as enum ('planned', 'in_progress', 'done', 'not_done', 'replaced');
create type public.pack_change_type as enum ('technique_change', 'supplementary', 'scope_change', 'added');

create table public.job_pack_items (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  job_id        uuid not null references public.jobs(id),
  seq           integer not null,
  method_code   text not null references public.ndt_methods(code),
  template      text not null,
  scope         text not null,                    -- what to test, e.g. "Spool S-101 butt welds W1–W12"
  standard      text, procedure text, acceptance text, extent text, notes text,
  status        public.pack_item_status not null default 'planned',
  -- Changes made in the field
  change_type   public.pack_change_type,
  change_reason text,
  changed_by    uuid references public.company_members(id),
  changed_at    timestamptz,
  related_item_id uuid references public.job_pack_items(id),   -- replaced / supplemented item
  manager_reviewed_at timestamptz,
  manager_reviewed_by uuid references public.company_members(id),
  manager_note  text,
  voided_at     timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on public.job_pack_items (job_id, seq);

-- Worksheets (raw data, one per pack item) ---------------------------------------------------
create type public.worksheet_status as enum ('draft', 'completed');

create table public.worksheets (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  job_id        uuid not null references public.jobs(id),
  pack_item_id  uuid not null references public.job_pack_items(id),
  template      text not null,
  method_code   text not null references public.ndt_methods(code),
  content       jsonb not null default '{}'::jsonb,
  status        public.worksheet_status not null default 'draft',
  technician_id uuid references public.company_members(id),
  completed_at  timestamptz,
  locked_at     timestamptz,
  voided_at     timestamptz, voided_by uuid, void_reason text,
  created_by    uuid references public.company_members(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index worksheets_one_per_item on public.worksheets (pack_item_id) where voided_at is null;

create table public.worksheet_rows (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  worksheet_id uuid not null references public.worksheets(id),
  seq          integer not null,
  data         jsonb not null default '{}'::jsonb,   -- columns depend on the template
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.worksheet_rows (worksheet_id, seq);

create table public.worksheet_equipment (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  worksheet_id uuid not null references public.worksheets(id),
  equipment_id uuid references public.equipment(id),   -- null = typed in
  description  text,
  snapshot     jsonb,                                  -- frozen at completion
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.worksheet_equipment (worksheet_id);

-- Consumables used (penetrant, developer, particles, couplant…). Batch and
-- expiry are frozen at completion; an expired batch blocks completion.
create table public.worksheet_consumables (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  worksheet_id  uuid not null references public.worksheets(id),
  consumable_id uuid references public.consumables(id),   -- null = typed in
  description   text,
  batch_no      text,
  expires_on    date,
  snapshot      jsonb,
  voided_at     timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on public.worksheet_consumables (worksheet_id);

-- Test variables each worksheet type must record, with limits (NATA-style raw data).
-- Defaults below follow common practice (ISO 3059 / ISO 9934 / ISO 3452 / ISO 17637);
-- companies can tighten them to match their own procedures.
-- when_key/when_value make a rule conditional (e.g. UV only for fluorescent particles).
-- key '_consumables' = at least one consumable must be listed.
create table public.template_rules (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid references public.companies(id),     -- null = default for everyone
  template    text not null,
  key         text not null,
  label       text not null,
  required    boolean not null default true,
  min_value   numeric, max_value numeric, unit text,
  when_key    text, when_value text,
  voided_at   timestamptz, voided_by uuid, void_reason text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
insert into public.template_rules (template, key, label, min_value, max_value, unit, when_key, when_value) values
  ('ut_thickness', 'test_date',   'Date of test', null, null, null, null, null),
  ('ut_thickness', 'temperature', 'Surface temperature', -20, 60, '°C', null, null),
  ('ut_thickness', 'couplant',    'Couplant', null, null, null, null, null),
  ('ut_thickness', 'probe',       'Probe', null, null, null, null, null),
  ('ut_thickness', 'cal_block',   'Calibration / reference block', null, null, null, null, null),
  ('ut_thickness', 'cal_check',   'Calibration check before / after', null, null, null, null, null),
  ('mt_results', 'test_date',      'Date of test', null, null, null, null, null),
  ('mt_results', 'magnetisation',  'Magnetisation technique', null, null, null, null, null),
  ('mt_results', 'current',        'Current type', null, null, null, null, null),
  ('mt_results', 'lift_test',      'Yoke lift test', null, null, null, 'magnetisation', 'Yoke'),
  ('mt_results', 'field_check',    'Field indicator / strength check', null, null, null, null, null),
  ('mt_results', 'particles',      'Detection media', null, null, null, null, null),
  ('mt_results', 'surface_temp',   'Surface temperature', -10, 60, '°C', null, null),
  ('mt_results', 'white_light',    'White light at surface', 500, null, 'lx', 'particles', 'Colour contrast (visible)'),
  ('mt_results', 'uv_intensity',   'UV-A at surface', 1000, null, 'µW/cm²', 'particles', 'Fluorescent'),
  ('mt_results', 'ambient_light',  'Ambient visible light', null, 20, 'lx', 'particles', 'Fluorescent'),
  ('mt_results', '_consumables',   'Detection media batch', null, null, null, null, null),
  ('pt_results', 'test_date',      'Date of test', null, null, null, null, null),
  ('pt_results', 'penetrant_type', 'Penetrant system', null, null, null, null, null),
  ('pt_results', 'surface_temp',   'Surface temperature', 10, 50, '°C', null, null),
  ('pt_results', 'dwell_time',     'Penetrant dwell time', 5, 60, 'min', null, null),
  ('pt_results', 'dev_time',       'Development time', 10, 30, 'min', null, null),
  ('pt_results', 'white_light',    'White light at surface', 500, null, 'lx', 'penetrant_type', 'Colour contrast (visible)'),
  ('pt_results', 'uv_intensity',   'UV-A at surface', 1000, null, 'µW/cm²', 'penetrant_type', 'Fluorescent'),
  ('pt_results', 'ambient_light',  'Ambient visible light', null, 20, 'lx', 'penetrant_type', 'Fluorescent'),
  ('pt_results', '_consumables',   'Penetrant, remover and developer batches', null, null, null, null, null),
  ('vt_results', 'test_date',      'Date of test', null, null, null, null, null),
  ('vt_results', 'white_light',    'Light at surface', 350, null, 'lx', null, null),
  ('vt_results', 'access',         'Viewing access (direct / remote)', null, null, null, null, null);

-- Reports ---------------------------------------------------------------------------------------
create type public.report_status as enum ('draft', 'submitted', 'approved', 'issued');

create table public.reports (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies(id),
  job_id         uuid not null references public.jobs(id),
  report_number  text not null,
  title          text not null,
  status         public.report_status not null default 'draft',
  revision       integer not null default 0,
  content        jsonb not null default '{}'::jsonb,   -- summary, limitations, recommendations
  prepared_by    uuid references public.company_members(id),
  submitted_at   timestamptz,
  reviewer_id    uuid references public.company_members(id),
  reviewed_at    timestamptz,
  review_comment text,
  issued_at      timestamptz,
  issued_by      uuid references public.company_members(id),
  locked_at      timestamptz,
  voided_at      timestamptz, voided_by uuid, void_reason text,
  created_by     uuid references public.company_members(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (company_id, report_number)
);
create index on public.reports (job_id);

create table public.report_sections (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  report_id    uuid not null references public.reports(id),
  worksheet_id uuid not null references public.worksheets(id),
  seq          integer not null,
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index report_sections_once on public.report_sections (report_id, worksheet_id) where voided_at is null;

create table public.report_issues (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  report_id    uuid not null references public.reports(id),
  revision     integer not null,
  issued_at    timestamptz not null default now(),
  issued_by    uuid references public.company_members(id),
  issued_to    text,
  snapshot     jsonb not null,
  content_hash text not null,
  revision_reason text,
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (report_id, revision)
);

-- Numbering and stamping ------------------------------------------------------------------------
create or replace function ft.assign_report_number()
returns trigger language plpgsql as $$
declare v_job text; v_n int;
begin
  if new.report_number is null or new.report_number = '' then
    perform pg_advisory_xact_lock(hashtext('ft.report.' || new.job_id::text));
    select job_number into v_job from public.jobs where id = new.job_id;
    select count(*) + 1 into v_n from public.reports where job_id = new.job_id;
    new.report_number := v_job || '-R' || lpad(v_n::text, 2, '0');
  end if;
  new.created_by := coalesce(ft.my_member_id(new.company_id), new.created_by);
  return new;
end $$;
create trigger assign_number before insert on public.reports for each row execute function ft.assign_report_number();

create or replace function ft.next_pack_seq()
returns trigger language plpgsql as $$
begin
  if new.seq is null or new.seq = 0 then
    perform pg_advisory_xact_lock(hashtext('ft.pack.' || new.job_id::text));
    select coalesce(max(seq), 0) + 1 into new.seq from public.job_pack_items where job_id = new.job_id;
  end if;
  return new;
end $$;
create trigger next_seq before insert on public.job_pack_items for each row execute function ft.next_pack_seq();

create or replace function ft.stamp_creator()
returns trigger language plpgsql as $$
begin new.created_by := coalesce(ft.my_member_id(new.company_id), new.created_by); return new; end $$;
create trigger stamp_creator before insert on public.worksheets for each row execute function ft.stamp_creator();

-- Locks ----------------------------------------------------------------------------------------------
-- Locked rows can't be edited except through the workflow functions, and
-- status/signature columns only ever change through those functions.
create or replace function ft.guard_locked()
returns trigger language plpgsql as $$
declare
  v_wf boolean := coalesce(current_setting('ft.workflow', true), '') = 'on';
  v_free text[] := array['title','content','updated_at','voided_at','voided_by','void_reason'];
begin
  if v_wf then return new; end if;
  if old.locked_at is not null and new.voided_at is not distinct from old.voided_at then
    raise exception '% is completed/signed and locked. Reopen it (with a reason) to make changes.',
      coalesce(to_jsonb(old)->>'report_number', 'This worksheet') using errcode = 'P0001';
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'Status and signatures change only through complete, submit, review and issue.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard before update on public.worksheets for each row execute function ft.guard_locked();
create trigger guard before update on public.reports for each row execute function ft.guard_locked();

create or replace function ft.guard_child()
returns trigger language plpgsql as $$
declare v_locked timestamptz;
begin
  if coalesce(current_setting('ft.workflow', true), '') = 'on' then return new; end if;
  if tg_table_name = 'report_sections' then
    select locked_at into v_locked from public.reports where id = new.report_id;
  else
    select locked_at into v_locked from public.worksheets where id = new.worksheet_id;
  end if;
  if v_locked is not null then
    raise exception 'Locked — reopen it (with a reason) to make changes.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard before insert or update on public.worksheet_rows for each row execute function ft.guard_child();
create trigger guard before insert or update on public.worksheet_equipment for each row execute function ft.guard_child();
create trigger guard before insert or update on public.worksheet_consumables for each row execute function ft.guard_child();
create trigger guard before insert or update on public.report_sections for each row execute function ft.guard_child();

-- A worksheet can only go in a report for the same job.
create or replace function ft.check_section()
returns trigger language plpgsql as $$
begin
  if (select job_id from public.worksheets where id = new.worksheet_id) is distinct from (select job_id from public.reports where id = new.report_id) then
    raise exception 'That worksheet belongs to a different job.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger check_section before insert on public.report_sections for each row execute function ft.check_section();

-- Pack item status follows its worksheet.
create or replace function ft.sync_pack_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.job_pack_items set status = case
           when new.voided_at is not null then 'planned'::public.pack_item_status
           when new.status = 'completed' then 'done'::public.pack_item_status
           else 'in_progress'::public.pack_item_status end
   where id = new.pack_item_id and status not in ('replaced', 'not_done');
  return new;
end $$;
create trigger sync_pack after insert or update on public.worksheets for each row execute function ft.sync_pack_status();

-- Permissions -----------------------------------------------------------------------------------------
create or replace function ft.can_edit_job(p_job uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.jobs j where j.id = p_job and (
           ft.has_role(j.company_id, '{admin,manager,reviewer}')
        or exists (select 1 from public.job_members jm where jm.job_id = j.id and jm.voided_at is null
                     and jm.member_id = ft.my_member_id(j.company_id))));
$$;

alter table public.technique_library   enable row level security;
alter table public.job_pack_items      enable row level security;
alter table public.worksheets          enable row level security;
alter table public.worksheet_rows      enable row level security;
alter table public.worksheet_equipment enable row level security;
alter table public.worksheet_consumables enable row level security;
alter table public.template_rules      enable row level security;
alter table public.reports             enable row level security;
alter table public.report_sections     enable row level security;
alter table public.report_issues       enable row level security;

create policy rules_read on public.template_rules for select to authenticated using (company_id is null or ft.is_member(company_id));
create policy rules_write on public.template_rules for insert to authenticated with check (company_id is not null and ft.has_role(company_id, '{admin,manager,reviewer}'));
create policy rules_update on public.template_rules for update to authenticated
  using (company_id is not null and ft.has_role(company_id, '{admin,manager,reviewer}')) with check (company_id is not null and ft.has_role(company_id, '{admin,manager,reviewer}'));
create policy lib_read on public.technique_library for select to authenticated using (ft.is_member(company_id));
create policy lib_write on public.technique_library for insert to authenticated with check (ft.has_role(company_id, '{admin,manager,reviewer}'));
create policy lib_update on public.technique_library for update to authenticated
  using (ft.has_role(company_id, '{admin,manager,reviewer}')) with check (ft.has_role(company_id, '{admin,manager,reviewer}'));

-- Pack: managers/office edit directly; technicians change it only through the pack_* functions (reason required).
create policy pack_read on public.job_pack_items for select to authenticated using (ft.is_member(company_id));
create policy pack_insert on public.job_pack_items for insert to authenticated
  with check (ft.has_role(company_id, '{admin,manager,office}') and ft.has_module(company_id, 'reports'));
create policy pack_update on public.job_pack_items for update to authenticated
  using (ft.has_role(company_id, '{admin,manager,office}')) with check (ft.has_role(company_id, '{admin,manager,office}'));

create policy ws_read on public.worksheets for select to authenticated using (ft.is_member(company_id));
create policy ws_insert on public.worksheets for insert to authenticated
  with check (ft.can_edit_job(job_id) and ft.has_module(company_id, 'reports'));
create policy ws_update on public.worksheets for update to authenticated
  using (ft.can_edit_job(job_id)) with check (ft.can_edit_job(job_id) and ft.has_module(company_id, 'reports'));

do $$
declare t text;
begin
  foreach t in array array['worksheet_rows','worksheet_equipment','worksheet_consumables'] loop
    execute format('create policy %I on public.%I for select to authenticated using (ft.is_member(company_id))', t||'_read', t);
    execute format($p$create policy %I on public.%I for insert to authenticated
      with check (ft.has_module(company_id, 'reports') and ft.can_edit_job((select w.job_id from public.worksheets w where w.id = worksheet_id)))$p$, t||'_insert', t);
    execute format($p$create policy %I on public.%I for update to authenticated
      using (ft.can_edit_job((select w.job_id from public.worksheets w where w.id = worksheet_id)))
      with check (ft.can_edit_job((select w.job_id from public.worksheets w where w.id = worksheet_id)))$p$, t||'_update', t);
  end loop;
end $$;

create policy rep_read on public.reports for select to authenticated using (ft.is_member(company_id));
create policy rep_insert on public.reports for insert to authenticated with check (ft.can_edit_job(job_id) and ft.has_module(company_id, 'reports'));
create policy rep_update on public.reports for update to authenticated using (ft.can_edit_job(job_id)) with check (ft.can_edit_job(job_id));
create policy sec_read on public.report_sections for select to authenticated using (ft.is_member(company_id));
create policy sec_insert on public.report_sections for insert to authenticated
  with check (ft.can_edit_job((select r.job_id from public.reports r where r.id = report_id)));
create policy sec_update on public.report_sections for update to authenticated
  using (ft.can_edit_job((select r.job_id from public.reports r where r.id = report_id)))
  with check (ft.can_edit_job((select r.job_id from public.reports r where r.id = report_id)));
create policy iss_read on public.report_issues for select to authenticated using (ft.is_member(company_id));

do $$
declare t text;
begin
  foreach t in array array['technique_library','job_pack_items','worksheets','worksheet_rows','worksheet_equipment','worksheet_consumables','reports','report_sections','report_issues'] loop
    execute format('create trigger touch before update on public.%I for each row execute function ft.touch_updated_at()', t);
    execute format('create trigger stamp_void before update on public.%I for each row execute function ft.stamp_void()', t);
    perform ft.track(format('public.%I', t)::regclass);
  end loop;
end $$;

create or replace function ft.begin_workflow(p_reason text)
returns void language sql as $$
  select set_config('ft.workflow', 'on', true), set_config('ft.change_reason', coalesce(p_reason, ''), true);
$$;

-- Job pack changes in the field ------------------------------------------------------------------------

create or replace function ft.require_pack_access(p_job uuid, p_reason text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not ft.can_edit_job(p_job) then raise exception 'You''re not on this job.'; end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Say why — the manager uses this to adjust the quote or follow up with the client.';
  end if;
end $$;

-- Wrong technique requested (e.g. MT → PT on stainless). The old line is kept, marked "replaced".
create or replace function public.pack_change_technique(p_item uuid, p_method text, p_template text, p_reason text,
  p_procedure text default null, p_standard text default null, p_acceptance text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare i record; v_new uuid;
begin
  select * into i from public.job_pack_items where id = p_item and voided_at is null;
  if i is null then raise exception 'Pack item not found'; end if;
  perform ft.require_pack_access(i.job_id, p_reason);
  if i.status in ('done', 'replaced') then raise exception 'That item is already % — add a supplementary technique instead.', i.status; end if;
  perform ft.begin_workflow('Technique changed: ' || trim(p_reason));
  update public.worksheets set voided_at = now(), void_reason = 'Technique changed: ' || trim(p_reason)
   where pack_item_id = p_item and voided_at is null;
  update public.job_pack_items set status = 'replaced' where id = p_item;
  insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope, standard, procedure, acceptance, extent,
                                     change_type, change_reason, changed_by, changed_at, related_item_id)
  values (i.company_id, i.job_id, 0, p_method, p_template, i.scope, coalesce(p_standard, i.standard), p_procedure,
          coalesce(p_acceptance, i.acceptance), i.extent,
          'technique_change', trim(p_reason), ft.my_member_id(i.company_id), now(), p_item)
  returning id into v_new;
  return v_new;
end $$;

-- Extra technique: supplementary to confirm findings, or added scope.
create or replace function public.pack_add_item(p_job uuid, p_method text, p_template text, p_scope text, p_reason text,
  p_kind text default 'supplementary', p_related uuid default null,
  p_procedure text default null, p_standard text default null, p_acceptance text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_company uuid; v_new uuid;
begin
  select company_id into v_company from public.jobs where id = p_job;
  perform ft.require_pack_access(p_job, p_reason);
  if p_kind not in ('supplementary', 'added') then raise exception 'Unknown change type'; end if;
  if coalesce(trim(p_scope), '') = '' then raise exception 'Say what is being tested.'; end if;
  perform ft.begin_workflow(case when p_kind = 'supplementary' then 'Supplementary technique: ' else 'Added to scope: ' end || trim(p_reason));
  insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope, standard, procedure, acceptance,
                                     change_type, change_reason, changed_by, changed_at, related_item_id)
  values (v_company, p_job, 0, p_method, p_template, trim(p_scope), p_standard, p_procedure, p_acceptance,
          p_kind::public.pack_change_type, trim(p_reason), ft.my_member_id(v_company), now(), p_related)
  returning id into v_new;
  return v_new;
end $$;

-- Scope changed: different extent, or not done (no access, cancelled…).
create or replace function public.pack_change_scope(p_item uuid, p_reason text, p_extent text default null, p_not_done boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare i record;
begin
  select * into i from public.job_pack_items where id = p_item and voided_at is null;
  if i is null then raise exception 'Pack item not found'; end if;
  perform ft.require_pack_access(i.job_id, p_reason);
  if i.status in ('done', 'replaced') and p_not_done then raise exception 'That item is already %.', i.status; end if;
  perform ft.begin_workflow('Scope change: ' || trim(p_reason));
  update public.job_pack_items
     set extent = coalesce(nullif(trim(p_extent), ''), extent),
         status = case when p_not_done then 'not_done'::public.pack_item_status else status end,
         change_type = coalesce(change_type, 'scope_change'), change_reason = trim(p_reason),
         changed_by = ft.my_member_id(i.company_id), changed_at = now(),
         manager_reviewed_at = null, manager_reviewed_by = null, manager_note = null
   where id = p_item;
end $$;

-- Manager marks a field change as dealt with.
create or replace function public.pack_acknowledge(p_item uuid, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare i record;
begin
  select * into i from public.job_pack_items where id = p_item;
  if i is null or not ft.has_role(i.company_id, '{admin,manager,office}') then raise exception 'Managers only.'; end if;
  perform ft.begin_workflow(coalesce('Change reviewed: ' || nullif(trim(p_note), ''), 'Change reviewed'));
  update public.job_pack_items set manager_reviewed_at = now(), manager_reviewed_by = ft.my_member_id(i.company_id),
         manager_note = nullif(trim(p_note), '') where id = p_item;
end $$;

create or replace view public.pack_changes_to_review with (security_invoker = true) as
select p.id, p.company_id, p.job_id, j.job_number, j.title as job_title, p.method_code, p.scope, p.change_type, p.change_reason,
       p.changed_at, m.full_name as changed_by_name, p.related_item_id, rel.method_code as related_method, p.status
  from public.job_pack_items p
  join public.jobs j on j.id = p.job_id
  left join public.company_members m on m.id = p.changed_by
  left join public.job_pack_items rel on rel.id = p.related_item_id
 where p.change_type is not null and p.manager_reviewed_at is null and p.voided_at is null;

-- Worksheets -----------------------------------------------------------------------------------------

create or replace function public.start_worksheet(p_item uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare i record; v_id uuid;
begin
  select * into i from public.job_pack_items where id = p_item and voided_at is null;
  if i is null or not ft.can_edit_job(i.job_id) then raise exception 'Not found, or you''re not on this job.'; end if;
  if i.status in ('replaced', 'not_done') then raise exception 'This pack item is %.', replace(i.status::text, '_', ' '); end if;
  select id into v_id from public.worksheets where pack_item_id = p_item and voided_at is null;
  if v_id is not null then return v_id; end if;
  insert into public.worksheets (company_id, job_id, pack_item_id, template, method_code, content)
  values (i.company_id, i.job_id, p_item, i.template, i.method_code,
          jsonb_strip_nulls(jsonb_build_object('standard', i.standard, 'procedure', i.procedure,
                                               'acceptance', i.acceptance, 'extent', i.extent,
                                               'test_date', to_char(now() at time zone 'Australia/Perth', 'YYYY-MM-DD'))))
  returning id into v_id;
  return v_id;
end $$;

-- Keep these rules in step with app/src/reports/templates.ts.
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
  elsif not ft.can_sign(v_member, w.method_code, v_site) then
    problem := format('This client/site requires a current %s VoC.', w.method_code); return next;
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

  -- Test variables
  for r in select distinct on (t.key) t.* from public.template_rules t
            where t.template = w.template and t.voided_at is null and (t.company_id is null or t.company_id = w.company_id)
              and (t.when_key is null or w.content->>t.when_key = t.when_value)
            order by t.key, t.company_id nulls last loop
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

  -- Consumables in date
  for r in select coalesce(c.product, wc.description) as name, coalesce(c.batch_no, wc.batch_no) as batch,
                  coalesce(c.expires_on, wc.expires_on) as expires_on
             from public.worksheet_consumables wc left join public.consumables c on c.id = wc.consumable_id
            where wc.worksheet_id = p_ws and wc.voided_at is null loop
    if r.expires_on is not null and r.expires_on < current_date then
      problem := format('%s batch %s expired %s.', r.name, coalesce(r.batch, '?'), to_char(r.expires_on, 'DD/MM/YYYY')); return next;
    end if;
  end loop;

  if not exists (select 1 from public.worksheet_equipment where worksheet_id = p_ws and voided_at is null) then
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

create or replace function public.complete_worksheet(p_ws uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare w record; v_me uuid; v_problems text;
begin
  select * into w from public.worksheets where id = p_ws for update;
  if w is null or not ft.can_edit_job(w.job_id) then raise exception 'Not found, or you''re not on this job.'; end if;
  if w.status <> 'draft' or w.voided_at is not null then raise exception 'Only a draft worksheet can be completed.'; end if;
  v_me := ft.my_member_id(w.company_id);
  select string_agg(problem, ' ') into v_problems from public.worksheet_problems(p_ws, v_me);
  if v_problems is not null then raise exception 'Cannot complete: %', v_problems using errcode = 'P0001'; end if;
  perform ft.begin_workflow('Results completed by technician');
  update public.worksheet_equipment we
     set snapshot = jsonb_build_object('category', e.category, 'make', e.make, 'model', e.model, 'serial_no', e.serial_no,
                                       'asset_no', e.asset_no, 'cal_due_on', s.cal_due_on)
    from public.equipment e join public.equipment_status_now s on s.id = e.id
   where we.worksheet_id = p_ws and we.equipment_id = e.id and we.voided_at is null;
  update public.worksheet_consumables wc
     set snapshot = jsonb_build_object('product', coalesce(c.product, wc.description), 'manufacturer', c.manufacturer,
                                       'batch_no', coalesce(c.batch_no, wc.batch_no), 'expires_on', coalesce(c.expires_on, wc.expires_on))
    from public.worksheet_consumables wc2 left join public.consumables c on c.id = wc2.consumable_id
   where wc.id = wc2.id and wc.worksheet_id = p_ws and wc.voided_at is null;
  update public.worksheets set status = 'completed', technician_id = v_me, completed_at = now(), locked_at = now() where id = p_ws;
end $$;

-- Reopen a completed worksheet — not while it's in a report past draft.
create or replace function public.reopen_worksheet(p_ws uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare w record; v_report text;
begin
  select * into w from public.worksheets where id = p_ws for update;
  if w is null or not ft.is_member(w.company_id) then raise exception 'Worksheet not found'; end if;
  if w.status <> 'completed' then raise exception 'Only a completed worksheet can be reopened.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for reopening.'; end if;
  if not (w.technician_id = ft.my_member_id(w.company_id) or ft.has_role(w.company_id, '{admin,manager,reviewer}')) then
    raise exception 'Only the technician who completed it, or a manager/reviewer, can reopen it.';
  end if;
  select r.report_number into v_report from public.report_sections s join public.reports r on r.id = s.report_id
   where s.worksheet_id = p_ws and s.voided_at is null and r.voided_at is null and r.status <> 'draft' limit 1;
  if v_report is not null then
    raise exception 'It''s in report %, which is past draft. Return or revise that report first.', v_report;
  end if;
  perform ft.begin_workflow('Worksheet reopened: ' || trim(p_reason));
  update public.worksheets set status = 'draft', locked_at = null, completed_at = null where id = p_ws;
end $$;

-- Reports -------------------------------------------------------------------------------------------------

create or replace function public.report_problems(p_report uuid)
returns table (problem text) language plpgsql stable security definer set search_path = '' as $$
declare r record; x record;
begin
  select * into r from public.reports where id = p_report;
  if r is null or not ft.is_member(r.company_id) then raise exception 'Report not found'; end if;
  if not exists (select 1 from public.report_sections where report_id = p_report and voided_at is null) then
    problem := 'Add at least one worksheet.'; return next;
  end if;
  for x in select p.method_code, p.scope from public.report_sections s
             join public.worksheets w on w.id = s.worksheet_id join public.job_pack_items p on p.id = w.pack_item_id
            where s.report_id = p_report and s.voided_at is null and (w.status <> 'completed' or w.voided_at is not null) order by s.seq loop
    problem := format('%s — %s isn''t completed yet.', x.method_code, x.scope); return next;
  end loop;
end $$;

create or replace function public.submit_report(p_report uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r record; v_problems text;
begin
  select * into r from public.reports where id = p_report for update;
  if r is null or not ft.can_edit_job(r.job_id) then raise exception 'Not found, or you''re not on this job.'; end if;
  if r.status <> 'draft' then raise exception 'Only a draft report can be submitted.'; end if;
  select string_agg(problem, ' ') into v_problems from public.report_problems(p_report);
  if v_problems is not null then raise exception 'Cannot submit: %', v_problems using errcode = 'P0001'; end if;
  perform ft.begin_workflow('Report submitted for review');
  update public.reports set status = 'submitted', prepared_by = ft.my_member_id(r.company_id), submitted_at = now(),
         locked_at = now(), reviewer_id = null, reviewed_at = null, review_comment = null where id = p_report;
end $$;

create or replace function public.review_report(p_report uuid, p_approve boolean, p_comment text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r record; v_me uuid; v_missing text;
begin
  select * into r from public.reports where id = p_report for update;
  if r is null or not ft.is_member(r.company_id) then raise exception 'Report not found'; end if;
  if r.status <> 'submitted' then raise exception 'Only a submitted report can be reviewed.'; end if;
  if not ft.has_role(r.company_id, '{reviewer,admin}') then raise exception 'Only reviewers can review reports.'; end if;
  v_me := ft.my_member_id(r.company_id);
  if exists (select 1 from public.report_sections s join public.worksheets w on w.id = s.worksheet_id
              where s.report_id = p_report and s.voided_at is null and w.technician_id = v_me) then
    raise exception 'You did some of the testing in this report, so someone else needs to review it.';
  end if;
  select string_agg(distinct w.method_code, ', ') into v_missing
    from public.report_sections s join public.worksheets w on w.id = s.worksheet_id
   where s.report_id = p_report and s.voided_at is null
     and not exists (select 1 from public.technician_authorisations a
                      where a.member_id = v_me and a.method_code = w.method_code and a.authorised and a.level >= 2);
  if v_missing is not null then
    raise exception 'You need a current Level 2 or 3 qualification in % to review this report.', v_missing;
  end if;
  if p_approve then
    perform ft.begin_workflow(coalesce(nullif(trim(p_comment), ''), 'Approved by reviewer'));
    update public.reports set status = 'approved', reviewer_id = v_me, reviewed_at = now(), review_comment = nullif(trim(p_comment), '')
     where id = p_report;
  else
    if coalesce(trim(p_comment), '') = '' then raise exception 'Say what needs fixing when returning a report.'; end if;
    perform ft.begin_workflow('Returned to draft: ' || trim(p_comment));
    update public.reports set status = 'draft', locked_at = null, submitted_at = null,
           reviewer_id = v_me, reviewed_at = now(), review_comment = trim(p_comment) where id = p_report;
  end if;
end $$;

-- What the client receives: the report only.
create or replace function ft.member_qual(p_member uuid, p_method text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('scheme', q.scheme, 'level', q.level, 'cert_number', q.cert_number)
    from public.qualifications q where q.member_id = p_member and q.method_code = p_method and q.voided_at is null
   order by q.level desc, q.expires_on desc nulls last limit 1;
$$;

create or replace function ft.report_snapshot(p_report uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'report_number', r.report_number, 'revision', r.revision, 'title', r.title, 'content', r.content,
    'company', jsonb_build_object('name', c.name, 'abn', c.abn, 'address', c.address, 'phone', c.phone, 'email', c.email),
    'client', jsonb_build_object('name', cl.name, 'address', cl.address),
    'site', case when s.id is null then null else jsonb_build_object('name', s.name, 'address', s.address) end,
    'job', jsonb_build_object('job_number', j.job_number, 'client_po', j.client_po, 'title', j.title),
    'reviewer', case when rv.id is null then null else jsonb_build_object('name', rv.full_name, 'reviewed_at', r.reviewed_at,
        'qualifications', (select jsonb_agg(q order by q->>'method') from (
             select distinct jsonb_build_object('method', w.method_code) || coalesce(ft.member_qual(rv.id, w.method_code), '{}') as q
               from public.report_sections rs join public.worksheets w on w.id = rs.worksheet_id
              where rs.report_id = r.id and rs.voided_at is null) x)) end,
    'sections', coalesce((
      select jsonb_agg(jsonb_build_object(
          'template', w.template,
          'method', jsonb_build_object('code', m.code, 'name', m.name),
          'scope', p.scope, 'content', w.content,
          'technician', jsonb_build_object('name', t.full_name, 'completed_at', w.completed_at, 'qualification', ft.member_qual(t.id, w.method_code)),
          'equipment', coalesce((select jsonb_agg(coalesce(we.snapshot, jsonb_build_object('description', we.description)) order by we.created_at)
                                   from public.worksheet_equipment we where we.worksheet_id = w.id and we.voided_at is null), '[]'),
          'consumables', coalesce((select jsonb_agg(wc.snapshot order by wc.created_at)
                                   from public.worksheet_consumables wc where wc.worksheet_id = w.id and wc.voided_at is null), '[]'),
          'rows', coalesce((select jsonb_agg(wr.data order by wr.seq) from public.worksheet_rows wr
                             where wr.worksheet_id = w.id and wr.voided_at is null), '[]')
        ) order by rs.seq)
        from public.report_sections rs
        join public.worksheets w on w.id = rs.worksheet_id
        join public.job_pack_items p on p.id = w.pack_item_id
        join public.ndt_methods m on m.code = w.method_code
        left join public.company_members t on t.id = w.technician_id
       where rs.report_id = r.id and rs.voided_at is null), '[]')
  )
  from public.reports r
  join public.companies c on c.id = r.company_id
  join public.jobs j on j.id = r.job_id
  join public.clients cl on cl.id = j.client_id
  left join public.sites s on s.id = j.site_id
  left join public.company_members rv on rv.id = r.reviewer_id
  where r.id = p_report;
$$;

create or replace function public.issue_report(p_report uuid, p_issued_to text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare r record; v_snap jsonb; v_id uuid; v_reason text;
begin
  select * into r from public.reports where id = p_report for update;
  if r is null or not ft.is_member(r.company_id) then raise exception 'Report not found'; end if;
  if r.status <> 'approved' then raise exception 'Only an approved report can be issued.'; end if;
  if not ft.has_role(r.company_id, '{admin,manager,reviewer,office}') then raise exception 'You can''t issue reports.'; end if;
  perform ft.begin_workflow('Issued to ' || coalesce(nullif(trim(p_issued_to), ''), 'client'));
  update public.reports set status = 'issued', issued_at = now(), issued_by = ft.my_member_id(r.company_id) where id = p_report;
  v_snap := ft.report_snapshot(p_report) || jsonb_build_object('issued_at', now());
  if r.revision > 0 then
    select l.reason into v_reason from audit.log l
     where l.table_name = 'reports' and l.record_id = p_report and l.changed_fields @> '{revision}' order by l.id desc limit 1;
  end if;
  insert into public.report_issues (company_id, report_id, revision, issued_by, issued_to, snapshot, content_hash, revision_reason)
  values (r.company_id, p_report, r.revision, ft.my_member_id(r.company_id), nullif(trim(p_issued_to), ''), v_snap,
          encode(sha256(convert_to(v_snap::text, 'UTF8')), 'hex'), v_reason)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.revise_report(p_report uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select * into r from public.reports where id = p_report for update;
  if r is null or not ft.is_member(r.company_id) then raise exception 'Report not found'; end if;
  if r.status <> 'issued' then raise exception 'Only an issued report can be revised.'; end if;
  if not ft.has_role(r.company_id, '{admin,manager,reviewer}') then raise exception 'Only managers and reviewers can open a revision.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for the revision.'; end if;
  perform ft.begin_workflow('Revision ' || (r.revision + 1) || ': ' || trim(p_reason));
  update public.reports set status = 'draft', revision = r.revision + 1, locked_at = null, submitted_at = null,
         reviewer_id = null, reviewed_at = null, review_comment = null, issued_at = null, issued_by = null
   where id = p_report;
end $$;

create or replace function public.verify_issue(p_issue uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select encode(sha256(convert_to(i.snapshot::text, 'UTF8')), 'hex') = i.content_hash
    from public.report_issues i where i.id = p_issue and ft.is_member(i.company_id);
$$;

grant execute on function
  public.pack_change_technique(uuid, text, text, text, text, text, text),
  public.pack_add_item(uuid, text, text, text, text, text, uuid, text, text, text),
  public.pack_change_scope(uuid, text, text, boolean), public.pack_acknowledge(uuid, text),
  public.start_worksheet(uuid), public.worksheet_problems(uuid, uuid), public.complete_worksheet(uuid), public.reopen_worksheet(uuid, text),
  public.report_problems(uuid), public.submit_report(uuid), public.review_report(uuid, boolean, text),
  public.issue_report(uuid, text), public.revise_report(uuid, text), public.verify_issue(uuid)
to authenticated;
