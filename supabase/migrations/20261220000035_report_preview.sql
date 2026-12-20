-- Preview a report before it's issued: exactly what the client copy will show
-- (same snapshot and branding as issuing), but nothing is frozen or recorded,
-- and the copy is marked as a preview.

create or replace function public.preview_report(p_report uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r record; v_snap jsonb; v_methods text[];
begin
  select * into r from public.reports where id = p_report and voided_at is null;
  if r is null or not ft.is_member(r.company_id) then raise exception 'Report not found.'; end if;
  v_snap := ft.report_snapshot(p_report);
  select array_agg(distinct x->'method'->>'code') into v_methods from jsonb_array_elements(v_snap->'sections') x;
  v_snap := jsonb_set(v_snap, '{company}', coalesce(v_snap->'company', '{}') || ft.company_brand(r.company_id, v_methods));
  return v_snap || jsonb_build_object('preview', true, 'issued_at', null);
end $$;
revoke all on function public.preview_report(uuid) from public, anon;
grant execute on function public.preview_report(uuid) to authenticated;
