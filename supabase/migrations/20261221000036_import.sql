-- Onboarding import: bring a company's existing records in from spreadsheets.
--
-- The app reads the file, matches the columns and checks every row first; this
-- function does the import in one go (all rows or none) and checks again.
-- Records that are already there are skipped, never changed. Every record
-- created is in the audit trail with the reason "Imported from <file>".
-- Admins only.

create or replace function public.import_records(p_company uuid, p_kind text, p_rows jsonb, p_source text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x jsonb; n int; v_created int := 0; v_skipped int := 0; v_extra int := 0;
  v_member uuid; v_client uuid; v_site uuid; v_id uuid; v_method text; v_methods text[]; v_roles public.member_role[];
begin
  if not ft.has_role(p_company, '{admin}') then raise exception 'Only an admin can import records.'; end if;
  if p_kind not in ('people', 'qualifications', 'eye_tests', 'vocs', 'clients', 'equipment', 'consumables') then raise exception 'Unknown import type.'; end if;
  if p_kind in ('equipment', 'consumables') and not ft.has_module(p_company, 'equipment') then raise exception 'Equipment isn''t in your licence.'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'Nothing to import.'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'Import up to 2,000 rows at a time.'; end if;
  perform set_config('ft.change_reason', left('Imported from ' || coalesce(nullif(trim(p_source), ''), 'a spreadsheet'), 200), true);

  for x in select * from jsonb_array_elements(p_rows) loop
    n := coalesce((x->>'row')::int, 0);
    begin
      -- people -----------------------------------------------------------------------------------
      if p_kind = 'people' then
        if coalesce(trim(x->>'full_name'), '') = '' then raise exception 'name is missing'; end if;
        if coalesce(x->>'email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'email "%" isn''t valid', x->>'email'; end if;
        if exists (select 1 from public.company_members where company_id = p_company and lower(invite_email) = lower(trim(x->>'email'))) then
          v_skipped := v_skipped + 1; continue;
        end if;
        select coalesce(array_agg(r::public.member_role), '{technician}') into v_roles from jsonb_array_elements_text(coalesce(x->'roles', '[]')) r;
        insert into public.company_members (company_id, invite_email, full_name, roles, is_technician, employee_no, phone)
        values (p_company, lower(trim(x->>'email')), trim(x->>'full_name'), v_roles,
                coalesce((x->>'is_technician')::boolean, 'technician' = any(v_roles)), nullif(trim(x->>'employee_no'), ''), nullif(trim(x->>'phone'), ''));
        v_created := v_created + 1;

      -- clients and sites ------------------------------------------------------------------------
      elsif p_kind = 'clients' then
        if coalesce(trim(x->>'client'), '') = '' then raise exception 'client name is missing'; end if;
        select id into v_client from public.clients where company_id = p_company and voided_at is null and lower(name) = lower(trim(x->>'client')) limit 1;
        if v_client is null then
          insert into public.clients (company_id, name, abn, billing_email, address, requires_voc)
          values (p_company, trim(x->>'client'), nullif(trim(x->>'abn'), ''), nullif(trim(x->>'billing_email'), ''), nullif(trim(x->>'address'), ''),
                  coalesce((x->>'requires_voc')::boolean, false))
          returning id into v_client;
          v_created := v_created + 1;
        else v_skipped := v_skipped + 1; end if;
        if coalesce(trim(x->>'site'), '') <> '' and not exists (select 1 from public.sites where client_id = v_client and voided_at is null and lower(name) = lower(trim(x->>'site'))) then
          insert into public.sites (company_id, client_id, name, address, requires_voc)
          values (p_company, v_client, trim(x->>'site'), nullif(trim(x->>'site_address'), ''), (x->>'site_requires_voc')::boolean);
          v_extra := v_extra + 1;
        end if;

      -- equipment and consumables ----------------------------------------------------------------
      elsif p_kind = 'equipment' then
        if coalesce(trim(x->>'category'), '') = '' then raise exception 'type of equipment is missing'; end if;
        if coalesce(trim(x->>'serial_no'), '') = '' then raise exception 'serial number is missing'; end if;
        select array_agg(upper(m)) into v_methods from jsonb_array_elements_text(coalesce(x->'methods', '[]')) m;
        select string_agg(m, ', ') into v_method from unnest(coalesce(v_methods, '{}')) m where m not in (select code from public.ndt_methods);
        if v_method is not null then raise exception 'unknown method %', v_method; end if;
        if exists (select 1 from public.equipment where company_id = p_company and lower(serial_no) = lower(trim(x->>'serial_no')) and lower(category) = lower(trim(x->>'category'))) then
          v_skipped := v_skipped + 1; continue;
        end if;
        insert into public.equipment (company_id, category, make, model, serial_no, asset_no, method_codes, status, notes)
        values (p_company, trim(x->>'category'), nullif(trim(x->>'make'), ''), nullif(trim(x->>'model'), ''), trim(x->>'serial_no'),
                nullif(trim(x->>'asset_no'), ''), coalesce(v_methods, '{}'), coalesce(nullif(x->>'status', ''), 'in_service')::public.equipment_status, nullif(trim(x->>'notes'), ''))
        returning id into v_id;
        v_created := v_created + 1;
        if nullif(x->>'calibrated_on', '') is not null and nullif(x->>'due_on', '') is not null then
          insert into public.calibrations (company_id, equipment_id, calibrated_on, due_on, provider, cert_number)
          values (p_company, v_id, (x->>'calibrated_on')::date, (x->>'due_on')::date, nullif(trim(x->>'provider'), ''), nullif(trim(x->>'cert_number'), ''));
          v_extra := v_extra + 1;
        end if;

      elsif p_kind = 'consumables' then
        if coalesce(trim(x->>'product'), '') = '' then raise exception 'product is missing'; end if;
        if coalesce(trim(x->>'batch_no'), '') = '' then raise exception 'batch number is missing'; end if;
        select array_agg(upper(m)) into v_methods from jsonb_array_elements_text(coalesce(x->'methods', '[]')) m;
        select string_agg(m, ', ') into v_method from unnest(coalesce(v_methods, '{}')) m where m not in (select code from public.ndt_methods);
        if v_method is not null then raise exception 'unknown method %', v_method; end if;
        if exists (select 1 from public.consumables where company_id = p_company and voided_at is null and lower(product) = lower(trim(x->>'product')) and lower(batch_no) = lower(trim(x->>'batch_no'))) then
          v_skipped := v_skipped + 1; continue;
        end if;
        insert into public.consumables (company_id, product, manufacturer, method_codes, batch_no, expires_on)
        values (p_company, trim(x->>'product'), nullif(trim(x->>'manufacturer'), ''), coalesce(v_methods, '{}'), trim(x->>'batch_no'), nullif(x->>'expires_on', '')::date);
        v_created := v_created + 1;

      -- records about a person: matched by email --------------------------------------------------
      else
        select id into v_member from public.company_members where company_id = p_company and lower(invite_email) = lower(trim(coalesce(x->>'email', '')));
        if v_member is null then raise exception 'no person with email "%" — import people first', x->>'email'; end if;

        if p_kind = 'qualifications' then
          v_method := upper(trim(coalesce(x->>'method', '')));
          if not exists (select 1 from public.ndt_methods where code = v_method) then raise exception 'unknown method "%"', x->>'method'; end if;
          if coalesce((x->>'level')::int, 0) not between 1 and 3 then raise exception 'level must be 1, 2 or 3'; end if;
          if exists (select 1 from public.qualifications where member_id = v_member and voided_at is null and method_code = v_method
                     and level = (x->>'level')::int and coalesce(cert_number, '') = coalesce(trim(x->>'cert_number'), '')) then
            v_skipped := v_skipped + 1; continue;
          end if;
          insert into public.qualifications (company_id, member_id, scheme, method_code, level, sector, cert_number, issued_on, expires_on)
          values (p_company, v_member, coalesce(nullif(trim(x->>'scheme'), ''), 'ISO 9712'), v_method, (x->>'level')::int, nullif(trim(x->>'sector'), ''),
                  nullif(trim(x->>'cert_number'), ''), nullif(x->>'issued_on', '')::date, nullif(x->>'expires_on', '')::date);

        elsif p_kind = 'eye_tests' then
          if nullif(x->>'tested_on', '') is null then raise exception 'test date is missing'; end if;
          if coalesce(trim(x->>'examiner'), '') = '' then raise exception 'examiner is missing'; end if;
          if exists (select 1 from public.eye_tests where member_id = v_member and voided_at is null and tested_on = (x->>'tested_on')::date) then
            v_skipped := v_skipped + 1; continue;
          end if;
          insert into public.eye_tests (company_id, member_id, tested_on, expires_on, near_vision_pass, near_vision_detail, colour_vision_pass, colour_vision_detail, examiner)
          values (p_company, v_member, (x->>'tested_on')::date,
                  coalesce(nullif(x->>'expires_on', '')::date, ((x->>'tested_on')::date + interval '12 months')::date),
                  coalesce((x->>'near_pass')::boolean, true), nullif(trim(x->>'near_detail'), ''),
                  (x->>'colour_pass')::boolean, nullif(trim(x->>'colour_detail'), ''), trim(x->>'examiner'));

        elsif p_kind = 'vocs' then
          v_method := upper(trim(coalesce(x->>'method', '')));
          if not exists (select 1 from public.ndt_methods where code = v_method) then raise exception 'unknown method "%"', x->>'method'; end if;
          if nullif(x->>'assessed_on', '') is null then raise exception 'assessment date is missing'; end if;
          if coalesce(trim(x->>'assessed_by'), '') = '' then raise exception 'assessor is missing'; end if;
          v_client := null; v_site := null;
          if coalesce(trim(x->>'client'), '') <> '' then
            select id into v_client from public.clients where company_id = p_company and voided_at is null and lower(name) = lower(trim(x->>'client')) limit 1;
            if v_client is null then raise exception 'no client called "%" — import clients first', x->>'client'; end if;
            if coalesce(trim(x->>'site'), '') <> '' then
              select id into v_site from public.sites where client_id = v_client and voided_at is null and lower(name) = lower(trim(x->>'site')) limit 1;
              if v_site is null then raise exception 'no site "%" for %', x->>'site', x->>'client'; end if;
            end if;
          end if;
          if exists (select 1 from public.vocs where member_id = v_member and voided_at is null and method_code = v_method
                     and client_id is not distinct from v_client and site_id is not distinct from v_site and assessed_on = (x->>'assessed_on')::date) then
            v_skipped := v_skipped + 1; continue;
          end if;
          insert into public.vocs (company_id, member_id, method_code, client_id, site_id, procedure_ref, assessed_by, assessed_on, expires_on)
          values (p_company, v_member, v_method, v_client, v_site, nullif(trim(x->>'procedure_ref'), ''), trim(x->>'assessed_by'),
                  (x->>'assessed_on')::date, nullif(x->>'expires_on', '')::date);
        end if;
        v_created := v_created + 1;
      end if;
    exception when others then
      raise exception 'Row %: %', n, regexp_replace(sqlerrm, '^Row \d+: ', '');
    end;
  end loop;
  return jsonb_build_object('created', v_created, 'skipped', v_skipped, 'extra', v_extra);
end $$;
revoke all on function public.import_records(uuid, text, jsonb, text) from public, anon;
grant execute on function public.import_records(uuid, text, jsonb, text) to authenticated;
