-- Raw data revisions and edit log.
--
-- • Before a worksheet is submitted for reporting, every change is logged (audit
--   trail) but there are no revision numbers.
-- • Once submitted, the raw data is locked. Reopening it to change anything opens
--   the next raw-data revision (Rev 1, 2, …) with a reason, who and when.
-- • worksheet_log() returns the full edit log for one worksheet — the sheet itself,
--   its rows, equipment and consumables — labelled "Before submission" or "Rev n".
-- (Reports already work the same way: a report revision only starts once it has
--  been issued to the client.)

alter table public.worksheets
  add column revision integer not null default 0,
  add column revision_reason text,
  add column revised_by uuid references public.company_members(id),
  add column revised_at timestamptz;

create or replace function public.reopen_worksheet(p_ws uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare w record; v_report text;
begin
  select * into w from public.worksheets where id = p_ws for update;
  if w is null or not ft.is_member(w.company_id) then raise exception 'Worksheet not found'; end if;
  if w.status <> 'completed' then raise exception 'Only results submitted for reporting can be reopened.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason — it is recorded against the new raw data revision.'; end if;
  if not (w.technician_id = ft.my_member_id(w.company_id) or ft.has_role(w.company_id, '{admin,manager,reviewer}')) then
    raise exception 'Only the technician who submitted it, or a manager/reviewer, can reopen it.';
  end if;
  select r.report_number into v_report from public.report_sections s join public.reports r on r.id = s.report_id
   where s.worksheet_id = p_ws and s.voided_at is null and r.voided_at is null and r.status <> 'draft' limit 1;
  if v_report is not null then
    raise exception 'It''s in report %, which is past draft. Return or revise that report first.', v_report;
  end if;
  perform ft.begin_workflow('Raw data revision ' || (w.revision + 1) || ': ' || trim(p_reason));
  update public.worksheets set status = 'draft', locked_at = null, completed_at = null,
         revision = w.revision + 1, revision_reason = trim(p_reason), revised_by = ft.my_member_id(w.company_id), revised_at = now()
   where id = p_ws;
end $$;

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
         or (l.table_name in ('worksheet_rows', 'worksheet_equipment', 'worksheet_consumables')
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

revoke execute on function public.worksheet_log(uuid) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke execute on function public.worksheet_log(uuid) from anon'; end if;
end $$;
grant execute on function public.reopen_worksheet(uuid, text), public.worksheet_log(uuid) to authenticated;
