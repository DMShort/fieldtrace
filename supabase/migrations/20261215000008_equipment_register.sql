-- Equipment & consumables register: status changes with reasons, assignment
-- hand-over, and a status history view. (Tables are in migration 4.)

-- Quarantine / out for calibration / return to service / retire — always with a reason.
create or replace function public.set_equipment_status(p_equipment uuid, p_status public.equipment_status, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare e record;
begin
  select * into e from public.equipment where id = p_equipment;
  if e is null or not ft.is_manager(e.company_id) then raise exception 'Managers only.'; end if;
  if not ft.has_module(e.company_id, 'equipment') then raise exception 'The equipment module isn''t active.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for the status change.'; end if;
  if e.status = p_status then return; end if;
  perform set_config('ft.change_reason', trim(p_reason), true);
  update public.equipment set status = p_status where id = p_equipment;
end $$;

-- Hand equipment to a technician (closes any open assignment first). p_member null = returned to store.
create or replace function public.assign_equipment(p_equipment uuid, p_member uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare e record;
begin
  select * into e from public.equipment where id = p_equipment;
  if e is null or not ft.is_manager(e.company_id) then raise exception 'Managers only.'; end if;
  if not ft.has_module(e.company_id, 'equipment') then raise exception 'The equipment module isn''t active.'; end if;
  if p_member is not null and not exists (select 1 from public.company_members where id = p_member and company_id = e.company_id and active) then
    raise exception 'That person isn''t an active member of this company.';
  end if;
  perform set_config('ft.change_reason', case when p_member is null then 'Returned to store' else 'Assigned' end, true);
  update public.equipment_assignments set assigned_to = current_date
   where equipment_id = p_equipment and assigned_to is null and voided_at is null;
  if p_member is not null then
    insert into public.equipment_assignments (company_id, equipment_id, member_id) values (e.company_id, p_equipment, p_member);
  end if;
end $$;

grant execute on function public.set_equipment_status(uuid, public.equipment_status, text), public.assign_equipment(uuid, uuid) to authenticated;

-- Consumables still within date, per company (for dashboard warnings).
create or replace view public.consumables_status with (security_invoker = true) as
select c.*, ft.date_status(c.expires_on, 30) as expiry_status
  from public.consumables c where c.voided_at is null;
