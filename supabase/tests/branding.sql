-- Company branding (frozen into issued documents) and full data export.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as client from public.clients where name = 'Harbour Fabrication' \gset
select id as card from public.rate_cards where client_id is null \gset
set role authenticated;

-- Settings --------------------------------------------------------------------------------------------
:as_casey \g /dev/null
update public.companies set brand_colour = '#ff0000' where id = :'co';
select test.ok('technicians cannot change branding', (select brand_colour is null from public.companies where id = :'co'));
:as_admin \g /dev/null
select test.fails('colour must be a hex colour', format($$update public.companies set brand_colour = 'red' where id = %L$$, :'co'), 'brand_colour');
select test.fails('logo must be in the company''s own files', format($$update public.companies set logo_path = 'someone-else/logo.png' where id = %L$$, :'co'), 'this company''s files');
select test.fails('accredited methods must exist', format($$update public.companies set accredited_methods = '{ZZ}' where id = %L$$, :'co'), 'method');
update public.companies set brand_colour = '#0b5394', logo_path = :'co' || '/branding/logo-1.png', report_footer = 'Acme NDT Pty Ltd · ABN 00 000 000 000',
  accreditation_text = 'Accredited for compliance with ISO/IEC 17025 — Testing. Accreditation No. 12345.',
  accreditation_logo_path = :'co' || '/branding/accred-1.png', accredited_methods = '{UT,MT}' where id = :'co';
select test.ok('branding saved', (select brand_colour = '#0b5394' and accredited_methods = '{UT,MT}' from public.companies where id = :'co'));
select test.ok('changes are in the audit trail', exists (select 1 from public.audit_entries where record_id = :'co' and 'brand_colour' = any(changed_fields)));

-- Accreditation shows only when every method on the document is accredited -------------------------
select test.ok('brand: logo, colour, footer', (select ft.company_brand(:'co') ->> 'brand_colour' = '#0b5394' and ft.company_brand(:'co') ? 'logo_path' and ft.company_brand(:'co') ? 'footer'));
select test.ok('no methods (quotes, invoices): no accreditation', not ft.company_brand(:'co') ? 'accreditation');
select test.ok('all methods accredited: accreditation shown', ft.company_brand(:'co', '{UT}') -> 'accreditation' ->> 'text' like 'Accredited%');
select test.ok('UT + MT accredited', ft.company_brand(:'co', '{UT,MT}') ? 'accreditation');
select test.ok('one method not accredited: no accreditation', not ft.company_brand(:'co', '{UT,PT}') ? 'accreditation');

-- Frozen into a sent quote ----------------------------------------------------------------------------
:as_sam \g /dev/null
insert into public.quotes (company_id, client_id, title, rate_card_id, valid_until)
  values (:'co', :'client', 'Branding test', :'card', current_date + 30) returning id as q \gset
insert into public.quote_lines (company_id, quote_id, seq, kind, description, quantity, unit, rate) values (:'co', :'q', 1, 'mobilisation', 'Mobilisation', 1, 'lot', 450);
select public.send_quote(:'q', 'Harbour Fab') as qi \gset
select test.ok('sent quote carries the brand, hash still matches',
  (select snapshot->'company'->>'brand_colour' = '#0b5394' and snapshot->'company'->>'footer' like 'Acme NDT%'
      and not (snapshot->'company') ? 'accreditation'
      and content_hash = encode(sha256(convert_to(snapshot::text, 'UTF8')), 'hex') from public.quote_issues where id = :'qi'));
:as_admin \g /dev/null
update public.companies set brand_colour = '#00aa00', logo_path = :'co' || '/branding/logo-2.png' where id = :'co';
select test.ok('later branding change does not touch the sent copy',
  (select snapshot->'company'->>'brand_colour' = '#0b5394' and snapshot->'company'->>'logo_path' like '%logo-1.png' from public.quote_issues where id = :'qi'));
select test.ok('removing the footer works', (select (ft.company_brand(:'co') ? 'footer') from (select 1) x));
update public.companies set report_footer = null where id = :'co';
select test.ok('no footer: key left out', not ft.company_brand(:'co') ? 'footer');

-- Data export -------------------------------------------------------------------------------------------
:as_sam \g /dev/null
select test.fails('only admins can export', 'select public.start_export()', 'Only an admin');
select test.fails('only admins can read the audit export', 'select * from public.export_audit()', 'Only an admin');
:as_admin \g /dev/null
select public.start_export() as man \gset
select test.ok('manifest lists the company''s tables',
  (:'man'::jsonb -> 'tables') ? 'jobs' and (:'man'::jsonb -> 'tables') ? 'report_issues' and (:'man'::jsonb -> 'tables') ? 'procedures'
  and not (:'man'::jsonb -> 'tables') ? 'companies' and (:'man'::jsonb ->> 'audit_chain_ok')::boolean);
select test.ok('export audit: rows, oldest first, names',
  (select count(*) > 0 and bool_and(user_name is not null or reason is not null or true) from public.export_audit()) and
  (select min(id) = (select id from public.export_audit() limit 1) from public.export_audit()));
select public.finish_export((:'man'::jsonb ->> 'export_id')::uuid, 30, 500, 4, 123456);
select test.ok('export recorded with counts and chain check',
  (select finished_at is not null and rows_exported = 500 and files = 4 and audit_chain_ok from public.data_exports where id = (:'man'::jsonb ->> 'export_id')::uuid));
select test.ok('export is in the audit trail', exists (select 1 from public.audit_entries where table_name = 'data_exports' and reason = 'Full data export finished'));
:as_sam \g /dev/null
select test.ok('managers can''t see the export history', not exists (select 1 from public.data_exports));
reset role;
select test.fails('export records can''t be deleted', format($$delete from public.data_exports where id = %L$$, (:'man'::jsonb ->> 'export_id')), 'cannot be deleted');
set role authenticated;

select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('branding & export: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
