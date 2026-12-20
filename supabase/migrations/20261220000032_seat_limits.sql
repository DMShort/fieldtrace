-- Seat limits: a licence's seats are the number of active people the company can have (everyone who can sign in,
-- technicians and office alike). Adding or re-activating someone past the limit is refused with a clear message;
-- deactivating someone frees their seat. No limit when the licence has none.
create or replace function ft.company_seats(p_company uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select seats from public.company_modules where company_id = p_company and module_key = 'reports' and active;
$$;

create or replace function ft.guard_seats()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_seats int; v_used int;
begin
  if not new.active or (tg_op = 'UPDATE' and old.active) then return new; end if;
  v_seats := ft.company_seats(new.company_id);
  if v_seats is null then return new; end if;
  select count(*) into v_used from public.company_members where company_id = new.company_id and active and id <> new.id;
  if v_used >= v_seats then
    raise exception 'Your licence covers % people, and all % seats are in use. Deactivate someone who has left, or ask DS Technical to add seats.', v_seats, v_seats
      using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard_seats before insert or update of active on public.company_members for each row execute function ft.guard_seats();

create or replace function public.licence_usage(p_company uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when ft.is_member(p_company) then jsonb_build_object(
    'seats', ft.company_seats(p_company),
    'used', (select count(*) from public.company_members where company_id = p_company and active)) end;
$$;
revoke execute on function public.licence_usage(uuid) from public;
do $$ begin if exists (select 1 from pg_roles where rolname = 'anon') then revoke execute on function public.licence_usage(uuid) from anon; end if; end $$;
grant execute on function public.licence_usage(uuid) to authenticated;
