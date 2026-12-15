-- Photos and attachments.
--
-- • Results photos: attached to a worksheet (optionally a specific row), with a caption and
--   whether it goes in the report. Once the results are submitted for reporting they're
--   locked like everything else; changes need a raw data revision and show in the edit log.
-- • Scans: certificates, VoC evidence, eye tests, calibration certificates, consumable
--   batch certificates and equipment documents, attached to that record.
-- • Files live in the private "company-files" bucket under <company id>/…; uploads are never
--   replaced or deleted (no update/delete storage policies). Each row keeps the SHA-256 of
--   the file as uploaded. Removing an attachment voids the row with a reason.

create table public.attachments (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  worksheet_id  uuid references public.worksheets(id),
  row_id        uuid references public.worksheet_rows(id),
  record_table  text check (record_table in ('qualifications', 'vocs', 'eye_tests', 'calibrations', 'consumables', 'equipment')),
  record_id     uuid,
  path          text not null unique,
  file_name     text not null,
  mime          text not null,
  size_bytes    integer not null check (size_bytes > 0),
  sha256        text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  caption       text,
  in_report     boolean not null default true,
  uploaded_by   uuid references public.company_members(id),
  voided_at     timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check ((worksheet_id is not null and record_table is null and record_id is null)
      or (worksheet_id is null and row_id is null and record_table is not null and record_id is not null)),
  check (split_part(path, '/', 1) = company_id::text)
);
create index on public.attachments (worksheet_id) where worksheet_id is not null;
create index on public.attachments (record_table, record_id) where record_table is not null;

-- Who uploaded it; the attached record must belong to the same company; locked results stay locked.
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
  end if;
  if v_company is distinct from new.company_id then
    raise exception 'That record belongs to another company.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard before insert or update on public.attachments for each row execute function ft.guard_attachment();

alter table public.attachments enable row level security;
create policy att_read on public.attachments for select to authenticated using (ft.is_member(company_id));
create policy att_insert on public.attachments for insert to authenticated with check (
  ft.is_member(company_id) and (
    (worksheet_id is not null and ft.can_edit_job((select w.job_id from public.worksheets w where w.id = worksheet_id)))
    or (record_table is not null and ft.is_manager(company_id))));
create policy att_update on public.attachments for update to authenticated
  using (ft.is_member(company_id) and (
    (worksheet_id is not null and ft.can_edit_job((select w.job_id from public.worksheets w where w.id = worksheet_id)))
    or (record_table is not null and ft.is_manager(company_id))))
  with check (ft.is_member(company_id));
create trigger touch before update on public.attachments for each row execute function ft.touch_updated_at();
create trigger stamp_void before update on public.attachments for each row execute function ft.stamp_void();
select ft.track('public.attachments');

-- Edit log includes photos.
create or replace function public.worksheet_log(p_ws uuid)
returns table (id bigint, at timestamptz, user_name text, table_name text, action text, changed_fields text[],
               old_row jsonb, new_row jsonb, reason text, phase text)
language plpgsql stable security definer set search_path = '' as $$
declare v_company uuid;
begin
  select company_id into v_company from public.worksheets where public.worksheets.id = p_ws;
  if v_company is null or not ft.is_member(v_company) then raise exception 'Worksheet not found'; end if;
  return query
  with ent as (
    select l.* from audit.log l
     where l.company_id = v_company
       and ((l.table_name = 'worksheets' and l.record_id = p_ws)
         or (l.table_name in ('worksheet_rows', 'worksheet_equipment', 'worksheet_consumables', 'attachments')
             and l.new_row->>'worksheet_id' = p_ws::text))
  ),
  sheet as (select ent.id, ent.new_row from ent where ent.table_name = 'worksheets')
  select e.id, e.at, m.full_name, e.table_name, e.action, e.changed_fields, e.old_row, e.new_row, e.reason,
         case when not exists (select 1 from sheet s where s.id < e.id and s.new_row->>'status' = 'completed')
              then 'Before submission'
              else 'Rev ' || coalesce((select s.new_row->>'revision' from sheet s where s.id <= e.id order by s.id desc limit 1), '0') end
    from ent e
    left join public.company_members m on m.user_id = e.user_id and m.company_id = e.company_id
   order by e.id;
end $$;

-- Report snapshot: photos chosen for the report go in each technique section.
create or replace function ft.section_photos(p_ws uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('path', a.path, 'caption', a.caption, 'sha256', a.sha256, 'mime', a.mime,
                                               'row', r.seq, 'item', coalesce(r.data->>'item', r.data->>'location'))
                            order by r.seq nulls first, a.created_at), '[]'::jsonb)
    from public.attachments a left join public.worksheet_rows r on r.id = a.row_id
   where a.worksheet_id = p_ws and a.voided_at is null and a.in_report and a.mime like 'image/%';
$$;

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
                             where wr.worksheet_id = w.id and wr.voided_at is null), '[]'),
          'photos', ft.section_photos(w.id)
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

-- Storage (Supabase only): 25 MB cap and common types on the company bucket.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    update storage.buckets set file_size_limit = 26214400,
           allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']
     where id = 'company-files';
  end if;
end $$;
