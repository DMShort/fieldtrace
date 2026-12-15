-- Report permissions: who may write, review and issue reports.
--
-- • Per person: Write reports / Review reports / Issue reports. Roles set sensible
--   defaults for new people; managers change them on the People page, always with a
--   reason (audited). Nobody changes their own.
-- • Reviewing is authorised per method (e.g. UT, MT, PT). The reviewer must also
--   hold a current certificate in that method at the company's minimum review level
--   (default Level 2; a company can require Level 3), with a current eye test, and
--   must not have done any of the testing in the report.
-- • A report can be submitted to a named reviewer; it then waits in their queue.
-- • Anyone who can write reports on the job can open a revision of an issued report,
--   with a reason. The next issued copy says which revision it supersedes and why.

alter table public.companies add column review_min_level smallint not null default 2 check (review_min_level between 1 and 3);

alter table public.company_members
  add column can_write_reports  boolean not null default true,
  add column can_review_reports boolean not null default false,
  add column can_issue_reports  boolean not null default false;

alter table public.reports
  add column assigned_reviewer_id uuid references public.company_members(id),
  add column revision_reason text,
  add column revised_by uuid references public.company_members(id),
  add column revised_at timestamptz;

-- Existing people keep what their roles let them do today.
select set_config('ft.change_reason', 'Report permissions introduced (from roles)', true);
update public.company_members set
  can_write_reports  = is_technician or roles && '{admin,manager,reviewer}',
  can_review_reports = roles && '{admin,reviewer}',
  can_issue_reports  = roles && '{admin,manager,reviewer,office}';
select set_config('ft.change_reason', '', true);

-- New people: defaults from their roles.
create or replace function ft.default_report_permissions()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.can_write_reports  := new.is_technician or new.roles && '{admin,manager,reviewer}'::public.member_role[];
  new.can_review_reports := new.roles && '{reviewer}'::public.member_role[];
  new.can_issue_reports  := new.roles && '{admin,manager,reviewer,office}'::public.member_role[];
  return new;
end $$;
create trigger default_report_permissions before insert on public.company_members
  for each row execute function ft.default_report_permissions();

-- Permissions and the company's review level change only through the functions below.
create or replace function ft.guard_report_permissions()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('ft.workflow', true), '') = 'on' then return new; end if;
  if tg_table_name = 'company_members' then
    if (new.can_write_reports, new.can_review_reports, new.can_issue_reports)
         is distinct from (old.can_write_reports, old.can_review_reports, old.can_issue_reports) then
      raise exception 'Change report permissions on the People page (a reason is recorded).' using errcode = 'P0001';
    end if;
  elsif new.review_min_level is distinct from old.review_min_level then
    raise exception 'Change the review level on the People page (a reason is recorded).' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard_report_permissions before update on public.company_members
  for each row execute function ft.guard_report_permissions();
create trigger guard_report_permissions before update on public.companies
  for each row execute function ft.guard_report_permissions();

-- Methods each reviewer may review ------------------------------------------------------------
create table public.review_authorisations (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  member_id    uuid not null references public.company_members(id),
  method_code  text not null references public.ndt_methods(code),
  reason       text not null,
  granted_by   uuid references public.company_members(id),
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index review_authorisations_once on public.review_authorisations (member_id, method_code) where voided_at is null;
alter table public.review_authorisations enable row level security;
create policy rauth_read on public.review_authorisations for select to authenticated using (ft.is_member(company_id));
-- Inserted only through grant_review_method; managers may void (remove) with a reason.
create policy rauth_update on public.review_authorisations for update to authenticated
  using (ft.has_role(company_id, '{admin,manager}') and member_id <> ft.my_member_id(company_id))
  with check (ft.has_role(company_id, '{admin,manager}'));
create trigger touch before update on public.review_authorisations for each row execute function ft.touch_updated_at();
create trigger stamp_void before update on public.review_authorisations for each row execute function ft.stamp_void();
select ft.track('public.review_authorisations');

-- Existing reviewers: authorised for each method they're currently qualified in at Level 2+.
insert into public.review_authorisations (company_id, member_id, method_code, reason)
select distinct a.company_id, a.member_id, a.method_code, 'Report permissions introduced (current qualification)'
  from public.technician_authorisations a
  join public.company_members m on m.id = a.member_id
 where m.can_review_reports and a.authorised and a.level >= 2;

-- Checks ---------------------------------------------------------------------------------------------
create or replace function ft.can_write_reports(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.company_members m
                  where m.company_id = p_company and m.user_id = auth.uid() and m.active and m.can_write_reports);
$$;

-- Why a member can't review a method today (null = they can).
create or replace function ft.review_blocker(p_member uuid, p_method text)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when not coalesce(m.can_review_reports, false) or not m.active then 'Only authorised reviewers can review reports.'
    when not exists (select 1 from public.review_authorisations ra
                      where ra.member_id = p_member and ra.method_code = p_method and ra.voided_at is null)
      then format('Not authorised to review %s reports.', p_method)
    when not exists (select 1 from public.technician_authorisations a
                      where a.member_id = p_member and a.method_code = p_method and a.authorised and a.level >= c.review_min_level)
      then format('Needs a current Level %s+ qualification in %s (and a current eye test) to review it.', c.review_min_level, p_method)
  end
  from public.company_members m join public.companies c on c.id = m.company_id
  where m.id = p_member;
$$;

-- Who may review this report: authorised for every method in it, and did none of the testing.
create or replace function public.eligible_reviewers(p_report uuid)
returns table (member_id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.full_name
    from public.reports r
    join public.company_members m on m.company_id = r.company_id and m.active and m.can_review_reports
   where r.id = p_report and ft.is_member(r.company_id)
     and not exists (select 1 from public.report_sections s join public.worksheets w on w.id = s.worksheet_id
                      where s.report_id = r.id and s.voided_at is null
                        and (w.technician_id = m.id or ft.review_blocker(m.id, w.method_code) is not null))
   order by m.full_name;
$$;

-- Reports waiting for the signed-in person to review.
create or replace function public.review_queue(p_company uuid)
returns table (report_id uuid, report_number text, title text, job_number text, submitted_at timestamptz,
               prepared_by text, assigned boolean)
language sql stable security definer set search_path = '' as $$
  select r.id, r.report_number, r.title, j.job_number, r.submitted_at, pm.full_name, r.assigned_reviewer_id is not null
    from public.reports r
    join public.jobs j on j.id = r.job_id
    left join public.company_members pm on pm.id = r.prepared_by
   where r.company_id = p_company and r.status = 'submitted' and r.voided_at is null and ft.is_member(p_company)
     and (r.assigned_reviewer_id = ft.my_member_id(p_company)
          or (r.assigned_reviewer_id is null
              and exists (select 1 from public.eligible_reviewers(r.id) e where e.member_id = ft.my_member_id(p_company))))
   order by r.submitted_at;
$$;

-- Permission changes -------------------------------------------------------------------------------
create or replace function public.set_report_permissions(p_member uuid, p_write boolean, p_review boolean, p_issue boolean, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  select * into m from public.company_members where id = p_member;
  if m is null or not ft.has_role(m.company_id, '{admin,manager}') then raise exception 'Managers only.'; end if;
  if p_member = ft.my_member_id(m.company_id) then raise exception 'Someone else needs to change your own report permissions.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason (e.g. "Passed Level 3 — approved as reviewer by QA manager").'; end if;
  perform set_config('ft.workflow', 'on', true), set_config('ft.change_reason', 'Report permissions: ' || trim(p_reason), true);
  update public.company_members set can_write_reports = p_write, can_review_reports = p_review, can_issue_reports = p_issue
   where id = p_member;
end $$;

create or replace function public.grant_review_method(p_member uuid, p_method text, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare m record; v_id uuid;
begin
  select * into m from public.company_members where id = p_member;
  if m is null or not ft.has_role(m.company_id, '{admin,manager}') then raise exception 'Managers only.'; end if;
  if p_member = ft.my_member_id(m.company_id) then raise exception 'Someone else needs to change your own review authorisations.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason.'; end if;
  if exists (select 1 from public.review_authorisations where member_id = p_member and method_code = p_method and voided_at is null) then
    raise exception 'Already authorised to review %.', p_method;
  end if;
  perform set_config('ft.change_reason', trim(p_reason), true);
  insert into public.review_authorisations (company_id, member_id, method_code, reason, granted_by)
  values (m.company_id, p_member, p_method, trim(p_reason), ft.my_member_id(m.company_id)) returning id into v_id;
  return v_id;
end $$;

create or replace function public.set_review_min_level(p_company uuid, p_level smallint, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not ft.has_role(p_company, '{admin,manager}') then raise exception 'Managers only.'; end if;
  if p_level not between 1 and 3 then raise exception 'Level 1, 2 or 3.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason (e.g. the procedure that sets it).'; end if;
  perform set_config('ft.workflow', 'on', true), set_config('ft.change_reason', 'Review level: ' || trim(p_reason), true);
  update public.companies set review_min_level = p_level where id = p_company;
end $$;

-- Reports: assigned reviewer, revision details ---------------------------------------------------------

-- Writing needs the Write permission.
-- (alter, not drop + create: nothing is removed)
alter policy rep_insert on public.reports
  with check (ft.can_edit_job(job_id) and ft.can_write_reports(company_id) and ft.has_module(company_id, 'reports'));
alter policy rep_update on public.reports
  using (ft.can_edit_job(job_id) and ft.can_write_reports(company_id))
  with check (ft.can_edit_job(job_id) and ft.can_write_reports(company_id));
alter policy sec_insert on public.report_sections
  with check (ft.can_write_reports(company_id) and ft.can_edit_job((select r.job_id from public.reports r where r.id = report_id)));
alter policy sec_update on public.report_sections
  using (ft.can_write_reports(company_id) and ft.can_edit_job((select r.job_id from public.reports r where r.id = report_id)))
  with check (ft.can_write_reports(company_id) and ft.can_edit_job((select r.job_id from public.reports r where r.id = report_id)));

-- The old one-argument version is renamed out of the way and closed off (kept, not dropped).
alter function public.submit_report(uuid) rename to submit_report_v1;
revoke execute on function public.submit_report_v1(uuid) from public, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke execute on function public.submit_report_v1(uuid) from anon'; end if;
end $$;
create or replace function public.submit_report(p_report uuid, p_reviewer uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r record; v_problems text;
begin
  select * into r from public.reports where id = p_report for update;
  if r is null or not ft.can_edit_job(r.job_id) then raise exception 'Not found, or you''re not on this job.'; end if;
  if not ft.can_write_reports(r.company_id) then raise exception 'You don''t have permission to write reports.'; end if;
  if r.status <> 'draft' then raise exception 'Only a draft report can be submitted.'; end if;
  select string_agg(problem, ' ') into v_problems from public.report_problems(p_report);
  if v_problems is not null then raise exception 'Cannot submit: %', v_problems using errcode = 'P0001'; end if;
  if p_reviewer is not null and not exists (select 1 from public.eligible_reviewers(p_report) e where e.member_id = p_reviewer) then
    raise exception 'That person isn''t authorised to review this report.';
  end if;
  perform ft.begin_workflow('Report submitted for review' ||
    coalesce(' to ' || (select full_name from public.company_members where id = p_reviewer), ''));
  update public.reports set status = 'submitted', prepared_by = ft.my_member_id(r.company_id), submitted_at = now(),
         locked_at = now(), reviewer_id = null, reviewed_at = null, review_comment = null, assigned_reviewer_id = p_reviewer
   where id = p_report;
end $$;

-- Hand a submitted report to another reviewer (managers, or the assigned reviewer passing it on).
create or replace function public.assign_reviewer(p_report uuid, p_reviewer uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select * into r from public.reports where id = p_report for update;
  if r is null or not ft.is_member(r.company_id) then raise exception 'Report not found'; end if;
  if r.status <> 'submitted' then raise exception 'Only a submitted report can be reassigned.'; end if;
  if not (ft.has_role(r.company_id, '{admin,manager}') or r.assigned_reviewer_id = ft.my_member_id(r.company_id)) then
    raise exception 'Managers, or the assigned reviewer, can reassign it.';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason.'; end if;
  if p_reviewer is not null and not exists (select 1 from public.eligible_reviewers(p_report) e where e.member_id = p_reviewer) then
    raise exception 'That person isn''t authorised to review this report.';
  end if;
  perform ft.begin_workflow('Reviewer changed: ' || trim(p_reason));
  update public.reports set assigned_reviewer_id = p_reviewer where id = p_report;
end $$;

create or replace function public.review_report(p_report uuid, p_approve boolean, p_comment text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r record; v_me uuid; v_block text;
begin
  select * into r from public.reports where id = p_report for update;
  if r is null or not ft.is_member(r.company_id) then raise exception 'Report not found'; end if;
  if r.status <> 'submitted' then raise exception 'Only a submitted report can be reviewed.'; end if;
  v_me := ft.my_member_id(r.company_id);
  if not coalesce((select can_review_reports from public.company_members where id = v_me), false) then
    raise exception 'Only authorised reviewers can review reports.';
  end if;
  if r.assigned_reviewer_id is not null and r.assigned_reviewer_id <> v_me then
    raise exception 'This report is assigned to % for review.', (select full_name from public.company_members where id = r.assigned_reviewer_id);
  end if;
  if exists (select 1 from public.report_sections s join public.worksheets w on w.id = s.worksheet_id
              where s.report_id = p_report and s.voided_at is null and w.technician_id = v_me) then
    raise exception 'You did some of the testing in this report, so someone else needs to review it.';
  end if;
  select string_agg(distinct b, ' ') into v_block
    from (select ft.review_blocker(v_me, w.method_code) as b
            from public.report_sections s join public.worksheets w on w.id = s.worksheet_id
           where s.report_id = p_report and s.voided_at is null) x where b is not null;
  if v_block is not null then raise exception 'You can''t review this report: %', v_block; end if;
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

-- What the client receives, now including what a revision supersedes and why.
create or replace function ft.report_snapshot(p_report uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'report_number', r.report_number, 'revision', r.revision, 'title', r.title, 'content', r.content,
    'supersedes', case when r.revision > 0 then (
        select jsonb_build_object('revision', pi.revision, 'issued_at', pi.issued_at, 'reason', r.revision_reason,
                                  'revised_by', (select full_name from public.company_members where id = r.revised_by), 'revised_at', r.revised_at)
          from public.report_issues pi where pi.report_id = r.id and pi.revision < r.revision and pi.voided_at is null
         order by pi.revision desc limit 1) end,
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
declare r record; v_snap jsonb; v_id uuid;
begin
  select * into r from public.reports where id = p_report for update;
  if r is null or not ft.is_member(r.company_id) then raise exception 'Report not found'; end if;
  if r.status <> 'approved' then raise exception 'Only an approved report can be issued.'; end if;
  if not coalesce((select can_issue_reports from public.company_members where id = ft.my_member_id(r.company_id)), false) then
    raise exception 'You don''t have permission to issue reports.';
  end if;
  perform ft.begin_workflow('Issued to ' || coalesce(nullif(trim(p_issued_to), ''), 'client'));
  update public.reports set status = 'issued', issued_at = now(), issued_by = ft.my_member_id(r.company_id) where id = p_report;
  v_snap := ft.report_snapshot(p_report) || jsonb_build_object('issued_at', now());
  insert into public.report_issues (company_id, report_id, revision, issued_by, issued_to, snapshot, content_hash, revision_reason)
  values (r.company_id, p_report, r.revision, ft.my_member_id(r.company_id), nullif(trim(p_issued_to), ''), v_snap,
          encode(sha256(convert_to(v_snap::text, 'UTF8')), 'hex'), case when r.revision > 0 then r.revision_reason end)
  returning id into v_id;
  return v_id;
end $$;

-- Technicians (anyone who can write reports on the job) can open a revision, with a reason.
create or replace function public.revise_report(p_report uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select * into r from public.reports where id = p_report for update;
  if r is null or not ft.is_member(r.company_id) then raise exception 'Report not found'; end if;
  if r.status <> 'issued' then raise exception 'Only an issued report can be revised.'; end if;
  if not (ft.has_role(r.company_id, '{admin,manager,reviewer}')
          or (ft.can_write_reports(r.company_id) and ft.can_edit_job(r.job_id))) then
    raise exception 'You need permission to write reports on this job to revise it.';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for the revision — it is printed on the new revision.'; end if;
  perform ft.begin_workflow('Revision ' || (r.revision + 1) || ': ' || trim(p_reason));
  update public.reports set status = 'draft', revision = r.revision + 1, locked_at = null, submitted_at = null,
         reviewer_id = null, reviewed_at = null, review_comment = null, issued_at = null, issued_by = null,
         assigned_reviewer_id = null, revision_reason = trim(p_reason), revised_by = ft.my_member_id(r.company_id), revised_at = now()
   where id = p_report;
end $$;

grant execute on function public.eligible_reviewers(uuid), public.review_queue(uuid),
  public.set_report_permissions(uuid, boolean, boolean, boolean, text), public.grant_review_method(uuid, text, text),
  public.set_review_min_level(uuid, smallint, text), public.submit_report(uuid, uuid), public.assign_reviewer(uuid, uuid, text),
  public.review_report(uuid, boolean, text), public.issue_report(uuid, text), public.revise_report(uuid, text) to authenticated;
do $$
declare f text;
begin
  foreach f in array array['public.eligible_reviewers(uuid)', 'public.review_queue(uuid)',
    'public.set_report_permissions(uuid, boolean, boolean, boolean, text)', 'public.grant_review_method(uuid, text, text)',
    'public.set_review_min_level(uuid, smallint, text)', 'public.submit_report(uuid, uuid)', 'public.assign_reviewer(uuid, uuid, text)'] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke execute on function %s from anon', f); end if;
  end loop;
end $$;
