-- Getting started: what a new company has set up so far, for the checklist on the dashboard and at the end of setup.
create or replace function public.getting_started(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not ft.has_role(p_company, '{admin,manager,office}') then raise exception 'Not allowed.'; end if;
  return (select jsonb_build_object(
    'details', c.abn is not null and c.address is not null,
    'branding', c.logo_path is not null,
    'people', (select count(*) from public.company_members m where m.company_id = p_company and m.active and m.is_technician),
    'people_ready', (select count(*) from public.technician_authorisations a where a.company_id = p_company and a.authorised),
    'clients', (select count(*) from public.clients x where x.company_id = p_company and x.voided_at is null),
    'sites', (select count(*) from public.sites x where x.company_id = p_company and x.voided_at is null),
    'rates', (select count(*) from public.rate_items r where r.company_id = p_company and r.voided_at is null),
    'equipment', (select count(*) from public.equipment e where e.company_id = p_company and e.voided_at is null),
    'procedures', (select count(*) from public.procedures x where x.company_id = p_company and x.voided_at is null and x.status = 'approved'),
    'jobs', (select count(*) from public.jobs j where j.company_id = p_company and j.voided_at is null),
    'issued', (select count(*) from public.report_issues i where i.company_id = p_company and i.voided_at is null),
    'setup_done', c.setup_completed_at is not null)
    from public.companies c where c.id = p_company);
end $$;
revoke execute on function public.getting_started(uuid) from public;
do $$ begin if exists (select 1 from pg_roles where rolname = 'anon') then revoke execute on function public.getting_started(uuid) from anon; end if; end $$;
grant execute on function public.getting_started(uuid) to authenticated;
