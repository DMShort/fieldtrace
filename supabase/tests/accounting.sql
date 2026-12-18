-- Accounting export: issued invoices/credit notes listed as issued, exports recorded, "not yet exported" works.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as job from public.jobs where title like 'Digester 3%' \gset
set role authenticated;

:as_sam \g /dev/null
select public.create_invoice(:'job') as inv \gset
insert into public.invoice_lines (company_id, invoice_id, seq, source, description, quantity, unit, rate, gst) values
  (:'co', :'inv', 101, 'manual', 'UT technician, ordinary time', 10, 'hours', 125.50, true),
  (:'co', :'inv', 102, 'manual', 'Accommodation (GST-free, on-charged)', 1, 'night', 180, false);
select public.issue_invoice(:'inv', 'ap@westbay.example') as invno \gset
select public.create_invoice(:'job') as draft \gset
insert into public.invoice_lines (company_id, invoice_id, seq, source, description, quantity, unit, rate, gst) values (:'co', :'draft', 1, 'manual', 'Draft only', 1, 'lot', 100, true);

:as_casey \g /dev/null
select test.fails('technicians can''t export invoices', format('select public.accounting_invoices(%L, current_date - 30, current_date)', :'co'), 'access to quotes and invoices');
:as_sam \g /dev/null
select public.accounting_invoices(:'co', current_date - 30, current_date) as list \gset
select test.ok('issued invoice listed as issued; drafts left out',
  jsonb_array_length(:'list'::jsonb) = 1 and (:'list'::jsonb -> 0 ->> 'invoice_number') = :'invno'
  and jsonb_array_length(:'list'::jsonb -> 0 -> 'snapshot' -> 'lines') = 2 and (:'list'::jsonb -> 0 -> 'snapshot' -> 'totals' ->> 'total')::numeric > 0);
select test.fails('only issued invoices can be recorded', format('select public.record_accounting_export(%L, ''xero'', current_date, current_date, array[%L]::uuid[], 0)', :'co', :'draft'), 'issued invoices');
select public.record_accounting_export(:'co', 'xero', current_date - 30, current_date, array[:'inv']::uuid[], 1559.05) as ex \gset
select test.ok('export recorded and audited', exists (select 1 from public.audit_entries where record_id = :'ex' and reason = 'Exported 1 invoice to Xero'));
select test.ok('not-yet-exported list is now empty', jsonb_array_length(public.accounting_invoices(:'co', current_date - 30, current_date, true)) = 0);
select test.ok('full list shows when it was exported', (public.accounting_invoices(:'co', current_date - 30, current_date, false) -> 0 ->> 'exported') is not null);

-- Credit note comes through as its own document
select public.credit_invoice(:'inv', 'Accommodation charged twice') as cn \gset
select public.issue_invoice(:'cn', 'ap@westbay.example') \g /dev/null
select public.accounting_invoices(:'co', current_date - 30, current_date, true) as l2 \gset
select test.ok('credit note listed with negative quantities', jsonb_array_length(:'l2'::jsonb) = 1 and :'l2'::jsonb -> 0 ->> 'kind' = 'credit'
  and (:'l2'::jsonb -> 0 -> 'snapshot' -> 'lines' -> 0 ->> 'quantity')::numeric < 0);

-- Settings
update public.companies set acct_format = 'myob', acct_sales_account = '4-1100' where id = :'co';
select test.ok('managers can''t change company settings', (select acct_format = 'xero' from public.companies where id = :'co'));
:as_admin \g /dev/null
update public.companies set acct_format = 'myob', acct_sales_account = '4-1100' where id = :'co';
select test.ok('admin sets MYOB and the account code', (select acct_format = 'myob' and acct_sales_account = '4-1100' from public.companies where id = :'co'));
select test.fails('unknown format refused', format($$update public.companies set acct_format = 'quickbooks' where id = %L$$, :'co'), 'check');

select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('accounting: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
