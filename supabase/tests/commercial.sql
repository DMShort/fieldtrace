-- Quotes & invoices: rate card, quote → send (locked, hashed) → revise → accept (job + pack),
-- invoice from approved time (charge bands) + quoted items, issue (numbered, locked), pay, credit note, site changes.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as client from public.clients where name = 'Harbour Fabrication' \gset
select id as casey from public.company_members where invite_email = 'casey@demo.fieldtrace' \gset
select id as card from public.rate_cards where client_id is null \gset
set role authenticated;

:as_casey \g /dev/null
select test.ok('technicians cannot see prices', not exists (select 1 from public.rate_items));
select test.fails('technicians cannot quote', format($$insert into public.quotes (company_id, client_id, title) values (%L, %L, 'x')$$, :'co', :'client'), 'row-level security');

-- Quote -------------------------------------------------------------------------------------------
:as_sam \g /dev/null
insert into public.quotes (company_id, client_id, title, scope, rate_card_id, valid_until)
  values (:'co', :'client', 'Spool S-200 weld NDT', 'UT of 12 butt welds', :'card', current_date + 30) returning id as q, quote_number \gset
select test.ok('quote numbered', :'quote_number' ~ '^Q-\d\d-0001$', :'quote_number');
insert into public.quote_lines (company_id, quote_id, seq, kind, band, description, quantity, unit, rate) values
  (:'co', :'q', 1, 'labour', 'ordinary', 'NDT technician — ordinary time', 16, 'hour', 125),
  (:'co', :'q', 2, 'mobilisation', null, 'Mobilisation', 1, 'lot', 450);
insert into public.quote_lines (company_id, quote_id, seq, kind, description, quantity, unit, rate, method_code, template, pack_scope, standard, acceptance)
  values (:'co', :'q', 3, 'other', 'UT of butt welds W1–W12', 1, 'lot', 1200, 'UT', 'ut_weld', 'Spool S-200 butt welds W1–W12', 'AS 2207', 'AS/NZS 1554.1 SP');
select test.ok('totals with GST', (select subtotal = 3650 and gst = 365 and total = 4015 from public.quote_totals where quote_id = :'q'));
select test.fails('cannot set status directly', format($$update public.quotes set status = 'accepted' where id = %L$$, :'q'), 'only through');
select public.send_quote(:'q', 'Harbour Fab purchasing') as qi0 \gset
select test.ok('sent: locked with a hashed copy',
  (select status = 'sent' and locked_at is not null from public.quotes where id = :'q')
  and (select content_hash = encode(sha256(convert_to(snapshot::text, 'UTF8')), 'hex') and (snapshot->'totals'->>'total')::numeric = 4015 from public.quote_issues where id = :'qi0'));
select test.fails('sent quote lines are locked', format($$update public.quote_lines set rate = 1 where quote_id = %L$$, :'q'), 'Locked');
select test.fails('sent quote is locked', format($$update public.quotes set title = 'x' where id = %L$$, :'q'), 'revision');
select test.fails('revision needs a reason', format($$select public.revise_quote(%L, ' ')$$, :'q'), 'reason');
select public.revise_quote(:'q', 'Client asked for 2 more welds') \g /dev/null
update public.quote_lines set description = 'UT of butt welds W1–W14', rate = 1400 where quote_id = :'q' and seq = 3;
select public.send_quote(:'q', 'Harbour Fab purchasing') \g /dev/null
select test.ok('revision 1 sent; revision 0 kept as sent',
  (select count(*) = 2 from public.quote_issues where quote_id = :'q')
  and (select snapshot->>'revision_reason' = 'Client asked for 2 more welds' from public.quote_issues where quote_id = :'q' and revision = 1)
  and (select (snapshot->'totals'->>'total')::numeric = 4015 from public.quote_issues where id = :'qi0'));
select public.decide_quote(:'q', true, 'Verbal OK from Lee', 'PO-77120') as job \gset
select test.ok('accepting creates the job with the PO and the quoted technique in the pack',
  (select client_po = 'PO-77120' and client_id = :'client' from public.jobs where id = :'job')
  and (select count(*) = 1 from public.job_pack_items where job_id = :'job' and method_code = 'UT' and template = 'ut_weld' and scope = 'Spool S-200 butt welds W1–W12')
  and (select status = 'accepted' and job_id = :'job' from public.quotes where id = :'q'));

-- Approved time on the job -----------------------------------------------------------------------------------
insert into public.job_members (job_id, member_id, company_id) values (:'job', :'casey', :'co');
:as_casey \g /dev/null
insert into public.time_entries (company_id, member_id, job_id, activity, started_at, ended_at, source) values
  (:'co', :'casey', :'job', 'travel',  '2026-12-14 06:00+08', '2026-12-14 07:00+08', 'manual'),
  (:'co', :'casey', :'job', 'on_site', '2026-12-14 07:00+08', '2026-12-14 17:00+08', 'manual'),   -- Mon 10 h: 8 ord + 2 OT
  (:'co', :'casey', :'job', 'on_site', '2026-12-12 08:00+08', '2026-12-12 12:00+08', 'manual');   -- Sat 4 h
select public.submit_week('2026-12-07') \g /dev/null
select public.submit_week('2026-12-14') \g /dev/null
:as_sam \g /dev/null
select public.review_week(:'casey', '2026-12-07', true) \g /dev/null
select public.review_week(:'casey', '2026-12-14', true) \g /dev/null
select test.ok('billable time split into charge bands (travel counts towards the day''s ordinary hours)',
  (select string_agg(activity || ':' || band || '=' || hours, ' ' order by day, activity, band) from public.billable_time(:'job'))
    = 'on_site:weekend=4.00 travel:ordinary=1.00 on_site:ordinary=7.00 on_site:overtime=3.00',
  (select string_agg(activity || ':' || band || '=' || hours, ' ' order by day, activity, band) from public.billable_time(:'job')));

-- Invoice ------------------------------------------------------------------------------------------------------
:as_casey \g /dev/null
select test.fails('technicians cannot invoice', format('select public.create_invoice(%L)', :'job'), 'Not allowed');
:as_sam \g /dev/null
select public.create_invoice(:'job') as inv \gset
select test.ok('draft: quoted fixed items + time at card rates, no number yet',
  (select string_agg(source || ':' || quantity || 'x' || rate, ' ' order by seq) from public.invoice_lines where invoice_id = :'inv')
    = 'quote:1.00x450.00 quote:1.00x1400.00 time:1.00x95.00 time:7.00x125.00 time:3.00x175.00 time:4.00x190.00'
  and (select invoice_number is null and status = 'draft' from public.invoices where id = :'inv'),
  (select string_agg(source || ':' || quantity || 'x' || rate, ' ' order by seq) from public.invoice_lines where invoice_id = :'inv'));
select test.ok('time can''t be billed twice', not exists (select 1 from public.billable_time(:'job')));
select public.create_invoice(:'job') as inv2 \gset
select test.ok('a second invoice doesn''t repeat quoted items or time', not exists (select 1 from public.invoice_lines where invoice_id = :'inv2'));
update public.invoices set voided_at = now(), void_reason = 'Created by mistake' where id = :'inv2';
select public.issue_invoice(:'inv', 'ap@harbourfab.example') as invno \gset
select test.ok('tax invoice numbered at issue, due in 30 days, totals frozen',
  :'invno' ~ '^INV-\d\d-0001$'
  and (select due_date = issue_date + 30 and (snapshot->'totals'->>'subtotal')::numeric = 4105 and (snapshot->'totals'->>'gst')::numeric = 410.5
             and (snapshot->'totals'->>'total')::numeric = 4515.5 and content_hash = encode(sha256(convert_to(snapshot::text, 'UTF8')), 'hex')
         from public.invoices where id = :'inv'), :'invno');
select test.fails('issued invoice is locked', format($$update public.invoice_lines set rate = 1 where invoice_id = %L$$, :'inv'), 'Locked');
select test.fails('issued invoice header is locked', format($$update public.invoices set title = 'x' where id = %L$$, :'inv'), 'credit note');
select public.record_payment(:'inv', current_date, 'EFT 88213') \g /dev/null
select test.ok('payment recorded', (select status = 'paid' and payment_ref = 'EFT 88213' from public.invoices where id = :'inv'));

-- Credit note ---------------------------------------------------------------------------------------------------
select test.fails('credit needs a reason', format($$select public.credit_invoice(%L, '')$$, :'inv'), 'reason');
select public.credit_invoice(:'inv', 'Weekend hours charged in error') as cn \gset
select test.fails('only one credit per invoice', format($$select public.credit_invoice(%L, 'again')$$, :'inv'), 'already exists');
select public.issue_invoice(:'cn', 'ap@harbourfab.example') as cnno \gset
select test.ok('credit note numbered, reverses the total, names the original',
  :'cnno' ~ '^CN-\d\d-0001$'
  and (select (snapshot->'totals'->>'total')::numeric = -4515.5 and snapshot->'credit_for'->>'invoice_number' = :'invno'
             and snapshot->>'credit_reason' = 'Weekend hours charged in error' from public.invoices where id = :'cn'));
select test.ok('original marked credited; its time can be billed again',
  (select status = 'credited' from public.invoices where id = :'inv') and (select count(*) = 4 from public.billable_time(:'job')));
select test.ok('invoice numbers have no gaps', (select count(*) = 1 from public.invoices where kind = 'invoice' and invoice_number is not null));

-- Site changes must be priced -------------------------------------------------------------------------------------
:as_casey \g /dev/null
select public.pack_add_item(:'job', 'MT', 'mt_visible', 'W7 toe crack confirmation', 'UT indication at W7 toe — MT to confirm surface breaking') \g /dev/null
:as_sam \g /dev/null
select public.create_invoice(:'job') as inv3 \gset
select test.ok('site change listed for pricing', exists (select 1 from public.invoice_lines where invoice_id = :'inv3' and source = 'site_change' and description like 'Supplementary MT: W7%' and rate = 0));
select test.fails('unpriced site change blocks issue', format($$select public.issue_invoice(%L, 'x')$$, :'inv3'), 'Price the site changes');
update public.invoice_lines set rate = 380 where invoice_id = :'inv3' and source = 'site_change';
select public.issue_invoice(:'inv3', 'ap@harbourfab.example') as invno3 \gset
select test.ok('priced and issued as the next number', :'invno3' ~ '^INV-\d\d-0002$', :'invno3');
select test.ok('audit chain intact', (select ok from public.verify_audit_chain(:'co')));

reset role;
select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('commercial: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
