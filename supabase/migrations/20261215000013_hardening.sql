-- Hardening from the Supabase security advisor:
-- • Fieldtrace API functions are for signed-in users only (each also checks the
--   caller's company and role inside), so signed-out callers get no access at all.
-- • Every Fieldtrace helper runs with a fixed, empty search_path.

do $$
declare f record;
begin
  -- Public API functions: authenticated only.
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = any (array[
       'apply_licence','assign_equipment','claim_invites','complete_setup','complete_worksheet','effective_rules',
       'issue_report','pack_acknowledge','pack_add_item','pack_change_scope','pack_change_technique','reopen_worksheet',
       'report_problems','reset_company_rule','review_report','review_week','revise_report','set_company_rule',
       'set_equipment_status','start_activity','start_worksheet','stop_activity','submit_report','submit_week',
       'timesheet_days','verify_audit_chain','verify_issue','worksheet_problems'])
  loop
    execute format('revoke execute on function %s from public', f.sig);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke execute on function %s from anon', f.sig);
    end if;
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;

  -- Fixed search_path everywhere (all object references are schema-qualified).
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where (n.nspname in ('ft', 'audit')
            or (n.nspname = 'public' and p.proname in ('claim_invites')))
       and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
  loop
    execute format('alter function %s set search_path = %L', f.sig, '');
  end loop;
end $$;
