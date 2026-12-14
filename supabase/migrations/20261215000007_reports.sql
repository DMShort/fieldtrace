-- Reports (base module).
--
-- Workflow:  draft ──sign──► submitted ──approve──► approved ──issue──► issued
--              ▲               │ return (reason)                         │
--              └───────────────┘◄──────────── revise (reason) ───────────┘
--
-- • Signing checks the technician is authorised today (qualification, eye
--   test, suspension, VoC where the client/site needs one) and that every
--   piece of equipment used is in service and in calibration.
-- • From signing onward the report and its readings are locked. The only way
--   to change them is "return to draft" (reviewer) or "revise" (after issue),
--   each with a reason that goes in the audit trail.
-- • Issuing freezes an exact copy (snapshot + SHA-256) of what the client gets.
--   Older issued revisions are kept untouched.

create type public.report_status as enum ('draft', 'submitted', 'approved', 'issued');

create table public.reports (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id),
  job_id           uuid not null references public.jobs(id),
  report_number    text not null,
  template         text not null default 'ut_thickness',
  method_code      text not null references public.ndt_methods(code),
  title            text not null,
  status           public.report_status not null default 'draft',
  revision         integer not null default 0,
  content          jsonb not null default '{}'::jsonb,   -- header fields per template
  technician_id    uuid references public.company_members(id),
  technician_signed_at timestamptz,
  reviewer_id      uuid references public.company_members(id),
  reviewed_at      timestamptz,
  review_comment   text,
  issued_at        timestamptz,
  issued_by        uuid references public.company_members(id),
  locked_at        timestamptz,
  voided_at        timestamptz, voided_by uuid, void_reason text,
  created_by       uuid references public.company_members(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (company_id, report_number)
);
create index on public.reports (job_id);
create index on public.reports (company_id, status);

-- One row per reading (thickness point). Each edit is its own audit entry.
create table public.report_readings (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  report_id    uuid not null references public.reports(id),
  seq          integer not null,
  location     text not null,          -- grid ref / point ID / description
  value        numeric(8,2),           -- mm; null = not recorded (give a comment)
  nominal      numeric(8,2),           -- per-row override of the report's nominal
  min_allowed  numeric(8,2),           -- per-row override of the report's minimum
  comment      text,
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.report_readings (report_id, seq);

-- Equipment used. Details are copied in when the technician signs so the
-- report keeps showing what was true on the day even after recalibration.
create table public.report_equipment (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  report_id    uuid not null references public.reports(id),
  equipment_id uuid references public.equipment(id),   -- null = typed in (no equipment module)
  description  text,                                   -- for typed-in items
  snapshot     jsonb,                                  -- set at signing
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.report_equipment (report_id);

-- Exact copies of what was issued to the client.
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
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  voided_at    timestamptz, voided_by uuid, void_reason text,
  unique (report_id, revision)
);

-- Report numbers: <job number>-R01, -R02 …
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
create trigger assign_number before insert on public.reports
  for each row execute function ft.assign_report_number();

-- Locked means locked: only the workflow functions below may touch a locked report.
create or replace function ft.guard_report()
returns trigger language plpgsql as $$
begin
  if old.locked_at is not null and coalesce(current_setting('ft.workflow', true), '') <> 'on'
     and (new.voided_at is not distinct from old.voided_at) then
    raise exception 'Report % is signed and locked. Return it to draft (with a reason) to make changes.', old.report_number
      using errcode = 'P0001';
  end if;
  if coalesce(current_setting('ft.workflow', true), '') <> 'on' and (
       new.status is distinct from old.status or new.revision is distinct from old.revision
    or new.technician_signed_at is distinct from old.technician_signed_at
    or new.reviewed_at is distinct from old.reviewed_at or new.issued_at is distinct from old.issued_at
    or new.locked_at is distinct from old.locked_at) then
    raise exception 'Report status and signatures can only change through sign, review and issue.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard before update on public.reports
  for each row execute function ft.guard_report();

-- Children of a locked report can't be added to or changed.
create or replace function ft.guard_report_child()
returns trigger language plpgsql as $$
declare v_locked timestamptz; v_no text;
begin
  select locked_at, report_number into v_locked, v_no from public.reports where id = new.report_id;
  if v_locked is not null and coalesce(current_setting('ft.workflow', true), '') <> 'on' then
    raise exception 'Report % is signed and locked. Return it to draft (with a reason) to make changes.', v_no
      using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard before insert or update on public.report_readings
  for each row execute function ft.guard_report_child();
create trigger guard before insert or update on public.report_equipment
  for each row execute function ft.guard_report_child();

-- Who may work on a report: managers/reviewers, or the job's team.
create or replace function ft.can_edit_job(p_job uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.jobs j where j.id = p_job and (
           ft.has_role(j.company_id, '{admin,manager,reviewer}')
        or exists (select 1 from public.job_members jm where jm.job_id = j.id and jm.voided_at is null
                     and jm.member_id = ft.my_member_id(j.company_id))));
$$;

-- RLS + tracking ---------------------------------------------------------------------
alter table public.reports          enable row level security;
alter table public.report_readings  enable row level security;
alter table public.report_equipment enable row level security;
alter table public.report_issues    enable row level security;

create policy reports_read on public.reports for select to authenticated using (ft.is_member(company_id));
create policy reports_insert on public.reports for insert to authenticated
  with check (ft.can_edit_job(job_id) and ft.has_module(company_id, 'reports'));
create policy reports_update on public.reports for update to authenticated
  using (ft.can_edit_job(job_id)) with check (ft.can_edit_job(job_id) and ft.has_module(company_id, 'reports'));

do $$
declare t text;
begin
  foreach t in array array['report_readings','report_equipment'] loop
    execute format('create policy %I on public.%I for select to authenticated using (ft.is_member(company_id))', t||'_read', t);
    execute format($p$create policy %I on public.%I for insert to authenticated
      with check (ft.has_module(company_id, 'reports') and ft.can_edit_job((select r.job_id from public.reports r where r.id = report_id)))$p$, t||'_insert', t);
    execute format($p$create policy %I on public.%I for update to authenticated
      using (ft.can_edit_job((select r.job_id from public.reports r where r.id = report_id)))
      with check (ft.has_module(company_id, 'reports') and ft.can_edit_job((select r.job_id from public.reports r where r.id = report_id)))$p$, t||'_update', t);
  end loop;
end $$;
create policy report_issues_read on public.report_issues for select to authenticated using (ft.is_member(company_id));
-- report_issues are written only by ft.issue_report.

do $$
declare t text;
begin
  foreach t in array array['reports','report_readings','report_equipment','report_issues'] loop
    execute format('create trigger touch before update on public.%I for each row execute function ft.touch_updated_at()', t);
    execute format('create trigger stamp_void before update on public.%I for each row execute function ft.stamp_void()', t);
    perform ft.track(format('public.%I', t)::regclass);
  end loop;
end $$;

-- Workflow ------------------------------------------------------------------------------

create or replace function ft.begin_workflow(p_reason text)
returns void language sql as $$
  select set_config('ft.workflow', 'on', true), set_config('ft.change_reason', coalesce(p_reason, ''), true);
$$;

-- Problems that would stop this member signing this report today (empty = OK to sign).
create or replace function public.report_sign_problems(p_report uuid, p_member uuid default null)
returns table (problem text) language plpgsql stable security definer set search_path = '' as $$
declare r record; v_member uuid; v_site uuid; v_n int;
begin
  select * into r from public.reports where id = p_report;
  if r is null or not ft.is_member(r.company_id) then raise exception 'Report not found'; end if;
  v_member := coalesce(p_member, ft.my_member_id(r.company_id));
  select site_id into v_site from public.jobs where id = r.job_id;

  if not exists (select 1 from public.technician_authorisations a
                  where a.member_id = v_member and a.method_code = r.method_code and a.authorised and a.level >= 2) then
    problem := format('Not authorised for %s today (needs a current Level 2+ certificate, a current eye test and no suspension).', r.method_code); return next;
  elsif not ft.can_sign(v_member, r.method_code, v_site) then
    problem := format('This client/site requires a current %s VoC.', r.method_code); return next;
  end if;

  select count(*) into v_n from public.report_readings where report_id = p_report and voided_at is null;
  if v_n = 0 and r.template = 'ut_thickness' then problem := 'No readings recorded.'; return next; end if;
  if exists (select 1 from public.report_readings where report_id = p_report and voided_at is null
              and value is null and coalesce(trim(comment), '') = '') then
    problem := 'Some readings are blank — enter a value or a comment (e.g. "No access").'; return next;
  end if;

  if not exists (select 1 from public.report_equipment where report_id = p_report and voided_at is null) then
    problem := 'No equipment listed.'; return next;
  end if;
  for r in select e.category, e.serial_no, s.usable, s.cal_due_on
             from public.report_equipment re
             join public.equipment e on e.id = re.equipment_id
             join public.equipment_status_now s on s.id = e.id
            where re.report_id = p_report and re.voided_at is null and not coalesce(s.usable, false) loop
    problem := format('%s S/N %s is not usable (out of calibration%s or not in service).', r.category, r.serial_no,
                      case when r.cal_due_on is not null then ', due ' || to_char(r.cal_due_on, 'DD/MM/YYYY') else '' end);
    return next;
  end loop;
end $$;
grant execute on function public.report_sign_problems(uuid, uuid) to authenticated;

create or replace function public.sign_report(p_report uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r record; v_me uuid; v_problems text;
begin
  select * into r from public.reports where id = p_report for update;
  if r is null or not ft.can_edit_job(r.job_id) then raise exception 'Report not found or not yours to sign.'; end if;
  if r.status <> 'draft' then raise exception 'Only a draft can be signed (this one is %).', r.status; end if;
  v_me := ft.my_member_id(r.company_id);
  select string_agg(problem, ' ') into v_problems from public.report_sign_problems(p_report, v_me);
  if v_problems is not null then raise exception 'Cannot sign: %', v_problems using errcode = 'P0001'; end if;

  perform ft.begin_workflow('Signed by technician');
  -- Freeze equipment details as they were on the day.
  update public.report_equipment re
     set snapshot = jsonb_build_object('category', e.category, 'make', e.make, 'model', e.model, 'serial_no', e.serial_no,
                                       'asset_no', e.asset_no, 'cal_due_on', s.cal_due_on, 'calibrated_on', s.calibrated_on)
    from public.equipment e join public.equipment_status_now s on s.id = e.id
   where re.report_id = p_report and re.equipment_id = e.id and re.voided_at is null;
  update public.reports set status = 'submitted', technician_id = v_me, technician_signed_at = now(),
         locked_at = now(), reviewer_id = null, reviewed_at = null, review_comment = null
   where id = p_report;
end $$;

create or replace function public.review_report(p_report uuid, p_approve boolean, p_comment text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r record; v_me uuid; v_site uuid;
begin
  select * into r from public.reports where id = p_report for update;
  if r is null or not ft.is_member(r.company_id) then raise exception 'Report not found'; end if;
  if r.status <> 'submitted' then raise exception 'Only a submitted report can be reviewed.'; end if;
  v_me := ft.my_member_id(r.company_id);
  if not ft.has_role(r.company_id, '{reviewer,admin}') then raise exception 'Only reviewers can review reports.'; end if;
  if v_me = r.technician_id then raise exception 'You can''t review your own report.'; end if;
  select site_id into v_site from public.jobs where id = r.job_id;
  if not exists (select 1 from public.technician_authorisations a
                  where a.member_id = v_me and a.method_code = r.method_code and a.authorised and a.level >= 2) then
    raise exception 'You need a current Level 2 or 3 % qualification to review this report.', r.method_code;
  end if;

  if p_approve then
    perform ft.begin_workflow(coalesce(nullif(trim(p_comment), ''), 'Approved by reviewer'));
    update public.reports set status = 'approved', reviewer_id = v_me, reviewed_at = now(), review_comment = nullif(trim(p_comment), '')
     where id = p_report;
  else
    if coalesce(trim(p_comment), '') = '' then raise exception 'Say what needs fixing when returning a report.'; end if;
    perform ft.begin_workflow('Returned to draft: ' || trim(p_comment));
    update public.reports set status = 'draft', locked_at = null, technician_signed_at = null,
           reviewer_id = v_me, reviewed_at = now(), review_comment = trim(p_comment)
     where id = p_report;
  end if;
end $$;

-- The exact content the client receives. Only the report — no audit data.
create or replace function ft.report_snapshot(p_report uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'report_number', r.report_number, 'revision', r.revision, 'title', r.title, 'template', r.template,
    'method', jsonb_build_object('code', m.code, 'name', m.name),
    'content', r.content,
    'company', jsonb_build_object('name', c.name, 'abn', c.abn, 'address', c.address, 'phone', c.phone, 'email', c.email),
    'client', jsonb_build_object('name', cl.name, 'address', cl.address),
    'site', case when s.id is null then null else jsonb_build_object('name', s.name, 'address', s.address) end,
    'job', jsonb_build_object('job_number', j.job_number, 'client_po', j.client_po, 'title', j.title),
    'technician', jsonb_build_object('name', t.full_name, 'signed_at', r.technician_signed_at,
        'qualification', (select jsonb_build_object('scheme', q.scheme, 'level', q.level, 'cert_number', q.cert_number)
                            from public.qualifications q where q.member_id = t.id and q.method_code = r.method_code and q.voided_at is null
                           order by q.level desc, q.expires_on desc nulls last limit 1)),
    'reviewer', case when rv.id is null then null else jsonb_build_object('name', rv.full_name, 'reviewed_at', r.reviewed_at,
        'qualification', (select jsonb_build_object('scheme', q.scheme, 'level', q.level, 'cert_number', q.cert_number)
                            from public.qualifications q where q.member_id = rv.id and q.method_code = r.method_code and q.voided_at is null
                           order by q.level desc, q.expires_on desc nulls last limit 1)) end,
    'equipment', coalesce((select jsonb_agg(coalesce(re.snapshot, jsonb_build_object('description', re.description)) order by re.created_at)
                             from public.report_equipment re where re.report_id = r.id and re.voided_at is null), '[]'),
    'readings', coalesce((select jsonb_agg(jsonb_build_object('location', rr.location, 'value', rr.value, 'nominal', rr.nominal,
                                                              'min_allowed', rr.min_allowed, 'comment', rr.comment) order by rr.seq)
                            from public.report_readings rr where rr.report_id = r.id and rr.voided_at is null), '[]')
  )
  from public.reports r
  join public.ndt_methods m on m.code = r.method_code
  join public.companies c on c.id = r.company_id
  join public.jobs j on j.id = r.job_id
  join public.clients cl on cl.id = j.client_id
  left join public.sites s on s.id = j.site_id
  left join public.company_members t on t.id = r.technician_id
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
  if r.revision > 0 then   -- why this revision was opened
    select l.reason into v_reason from audit.log l
     where l.table_name = 'reports' and l.record_id = p_report and l.changed_fields @> '{revision}'
     order by l.id desc limit 1;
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
  update public.reports set status = 'draft', revision = r.revision + 1, locked_at = null,
         technician_signed_at = null, reviewer_id = null, reviewed_at = null, review_comment = null,
         issued_at = null, issued_by = null
   where id = p_report;
end $$;

-- Issued snapshot check: re-hash and compare (for audits).
create or replace function public.verify_issue(p_issue uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select encode(sha256(convert_to(i.snapshot::text, 'UTF8')), 'hex') = i.content_hash
    from public.report_issues i where i.id = p_issue and ft.is_member(i.company_id);
$$;

grant execute on function public.sign_report(uuid), public.review_report(uuid, boolean, text),
  public.issue_report(uuid, text), public.revise_report(uuid, text), public.verify_issue(uuid) to authenticated;
