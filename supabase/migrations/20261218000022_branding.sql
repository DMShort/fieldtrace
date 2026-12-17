-- Company branding on client documents.
--
--  logo_path (existing column), brand_colour, report_footer; accreditation statement + mark, shown only on
--  reports whose methods are all inside the accredited scope (accredited_methods).
--  The branding is frozen into each issued report, sent quote and issued invoice when it's issued, so a copy always
--  shows the logo and wording it went out with. A later logo change never alters documents already issued.

alter table public.companies
  add column brand_colour text check (brand_colour ~ '^#[0-9a-fA-F]{6}$'),
  add column report_footer text check (length(report_footer) <= 600),
  add column accreditation_text text check (length(accreditation_text) <= 400),
  add column accreditation_logo_path text,
  add column accredited_methods text[] not null default '{}';

-- Logos live under the company's own folder in company-files.
create or replace function ft.guard_company_branding()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.logo_path is distinct from old.logo_path and new.logo_path is not null and split_part(new.logo_path, '/', 1) <> new.id::text then
    raise exception 'The logo must be uploaded to this company''s files.' using errcode = 'P0001';
  end if;
  if new.accreditation_logo_path is distinct from old.accreditation_logo_path and new.accreditation_logo_path is not null
     and split_part(new.accreditation_logo_path, '/', 1) <> new.id::text then
    raise exception 'The accreditation mark must be uploaded to this company''s files.' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(new.accredited_methods) m where m not in (select code from public.ndt_methods)) then
    raise exception 'Unknown method in the accredited scope.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard_branding before update on public.companies for each row execute function ft.guard_company_branding();

-- What goes on a document. Accreditation only when every method on it is inside the accredited scope.
create or replace function ft.company_brand(p_company uuid, p_methods text[] default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'logo_path', c.logo_path,
    'brand_colour', c.brand_colour,
    'footer', c.report_footer,
    'accreditation', case when p_methods is not null and cardinality(p_methods) > 0 and nullif(trim(c.accreditation_text), '') is not null
                               and p_methods <@ c.accredited_methods
                          then jsonb_strip_nulls(jsonb_build_object('text', c.accreditation_text, 'logo_path', c.accreditation_logo_path)) end))
    from public.companies c where c.id = p_company;
$$;

-- Freeze it into the issued copy (and keep the fingerprint right).
create or replace function ft.brand_snapshot()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_methods text[];
begin
  if new.snapshot is null then return new; end if;
  if tg_op = 'UPDATE' and new.snapshot is not distinct from old.snapshot then return new; end if;
  if tg_table_name = 'report_issues' then
    select array_agg(distinct x->'method'->>'code') into v_methods from jsonb_array_elements(new.snapshot->'sections') x;
  end if;
  new.snapshot := jsonb_set(new.snapshot, '{company}', coalesce(new.snapshot->'company', '{}') || ft.company_brand(new.company_id, v_methods));
  new.content_hash := encode(sha256(convert_to(new.snapshot::text, 'UTF8')), 'hex');
  return new;
end $$;
create trigger brand before insert on public.report_issues for each row execute function ft.brand_snapshot();
create trigger brand before insert on public.quote_issues for each row execute function ft.brand_snapshot();
create trigger brand before update of snapshot on public.invoices for each row execute function ft.brand_snapshot();
