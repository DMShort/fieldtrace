-- Sending issued documents to clients by private link.
\set ON_ERROR_STOP 1
\pset tuples_only on
\pset format unaligned
\i supabase/tests/lib.sql
select id as co from public.companies where is_demo \gset
select id as job from public.jobs where title like 'Digester 3%' \gset
set role authenticated;

-- An issued report with a logo on it
:as_casey \g /dev/null
select public.start_worksheet((select id from public.job_pack_items where job_id = :'job' order by seq limit 1)) as ws \gset
update public.worksheets set content = content || '{"temperature":"24","couplant":"Gel","probe":"5 MHz dual","cal_block":"Step wedge","cal_check":"OK / OK"}' where id = :'ws';
insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (:'co', :'ws', 1, '{"location":"A1","value":"12.1"}');
insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) select :'co', :'ws', id from public.equipment where serial_no = 'TG5-40912';
select public.complete_worksheet(:'ws') \g /dev/null
insert into public.reports (company_id, job_id, title) values (:'co', :'job', 'Shared') returning id as rep \gset
insert into public.report_sections (company_id, report_id, worksheet_id, seq) values (:'co', :'rep', :'ws', 1);
select public.submit_report(:'rep') \g /dev/null
:as_admin \g /dev/null
update public.companies set logo_path = :'co' || '/branding/logo-x.png' where id = :'co';
:as_sam \g /dev/null
select public.review_report(:'rep', true) \g /dev/null
select public.issue_report(:'rep', 'Westbay QA') as iss \gset

:as_casey \g /dev/null
select test.fails('technicians can''t send reports', format($$select public.create_document_link('report', %L)$$, :'iss'), 'permission to issue reports');
:as_sam \g /dev/null
select test.fails('link length limited', format($$select public.create_document_link('report', %L, 365)$$, :'iss'), '1 to 90 days');
select test.fails('drafts can''t be sent', format($$select public.create_document_link('report', %L)$$, :'rep'), 'Only issued');
select public.create_document_link('report', :'iss', 30) as link \gset
select (:'link'::jsonb ->> 'token') as token, (:'link'::jsonb ->> 'link_id') as lid \gset
select test.ok('random token; only its hash is stored',
  :'token' ~ '^[0-9a-f]{64}$' and (select token_hash <> :'token' and token_hash = encode(sha256(convert_to(:'token', 'UTF8')), 'hex') from public.document_links where id = :'lid')
  and not exists (select 1 from audit.log where new_row::text like '%' || :'token' || '%'));
select test.ok('label and expiry', :'link'::jsonb ->> 'label' like 'FT-%Rev 0' and (:'link'::jsonb ->> 'expires_at')::timestamptz between now() + interval '29 days' and now() + interval '31 days');

-- The client opens it (no sign-in)
reset role;
grant usage on schema test to anon; grant all on all tables in schema test to anon; grant all on all sequences in schema test to anon; grant execute on all functions in schema test to anon;
set role anon; select set_config('request.jwt.claims', '{"role":"anon"}', false) \g /dev/null
select public.open_shared_document(:'token') as doc \gset
select test.ok('client sees the issued copy, verified', (:'doc'::jsonb ->> 'verified')::boolean and :'doc'::jsonb ->> 'kind' = 'report' and (:'doc'::jsonb -> 'snapshot' ->> 'title') = 'Shared' and :'doc'::jsonb -> 'newer_revision' = 'null');
select test.fails('anon can''t create links', format($$select public.create_document_link('report', %L)$$, :'iss'), 'permission denied');
select test.fails('anon can''t read the links table', 'select * from public.document_links', 'permission denied');
select test.fails('wrong token', $$select public.open_shared_document(repeat('a', 64))$$, 'isn''t valid');
select test.fails('junk token', $$select public.open_shared_document('x'' or 1=1 --')$$, 'isn''t valid');
select test.ok('files on the document can be fetched', public.shared_document_file_ok(:'token', :'co' || '/branding/logo-x.png'));
select test.ok('other files can''t', not public.shared_document_file_ok(:'token', :'co' || '/branding/other.png') and not public.shared_document_file_ok(:'token', :'co' || '/../x'));
reset role; set role authenticated;
:as_sam \g /dev/null
select public.open_shared_document(:'token') \g /dev/null
select test.ok('openings counted and in the audit trail',
  (select views = 2 and first_viewed_at is not null from public.document_links where id = :'lid')
  and (select count(*) = 2 from public.audit_entries where record_id = :'lid' and reason = 'Opened by recipient'));

-- Email record
select test.fails('bad email address refused', format($$select public.record_document_send(%L, '{not-an-email}', '{}', 's', null, 'sent', null, null)$$, :'lid'), 'email addresses');
select public.record_document_send(:'lid', '{qa@westbay.example}', '{}', 'Report from Coastline', 'Hi', 'sent', 'dev', null) \g /dev/null
select public.record_document_send(:'lid', '{priya@westbay.example}', '{}', 'Report', null, 'drafted', 'mail-app', null) \g /dev/null
select test.ok('email written in the mail app is recorded as drafted', exists (select 1 from public.audit_entries where reason = 'Email drafted in mail app to priya@westbay.example'));
select test.fails('unknown status refused', format($$select public.record_document_send(%L, '{a@b.co}', '{}', 's', null, 'delivered', null, null)$$, :'lid'), 'status_check');
select test.ok('send recorded and visible to the sender', (select count(*) = 1 from public.document_sends where link_id = :'lid' and to_emails = '{qa@westbay.example}') and (select count(*) = 2 from public.document_sends where link_id = :'lid'));
:as_casey \g /dev/null
select test.ok('technicians don''t see sharing history', not exists (select 1 from public.document_links) and not exists (select 1 from public.document_sends));

-- Newer revision, withdraw, expiry
:as_sam \g /dev/null
select public.revise_report(:'rep', 'Client asked for extra location') \g /dev/null
select public.submit_report(:'rep') \g /dev/null
select public.review_report(:'rep', true) \g /dev/null
select public.issue_report(:'rep', 'Westbay QA') \g /dev/null
select test.ok('old link says a newer revision exists', (public.open_shared_document(:'token') ->> 'newer_revision')::int = 1);
select test.fails('withdrawing needs a reason', format($$select public.revoke_document_link(%L, ' ')$$, :'lid'), 'reason');
select public.revoke_document_link(:'lid', 'Superseded by Rev 1') \g /dev/null
select test.fails('withdrawn link no longer opens', format($$select public.open_shared_document(%L)$$, :'token'), 'withdrawn');
select test.fails('withdrawn link files blocked', format($$select public.shared_document_file_ok(%L, %L)$$, :'token', :'co' || '/branding/logo-x.png'), 'withdrawn');
select public.create_document_link('report', (select id from public.report_issues where report_id = :'rep' and revision = 1), 1) ->> 'token' as t2 \gset
reset role;
select set_config('ft.workflow', 'on', false), set_config('ft.change_reason', 'Test: expire', false) \g /dev/null
update public.document_links set expires_at = now() - interval '1 minute' where token_hash = encode(sha256(convert_to(:'t2', 'UTF8')), 'hex');
select set_config('ft.workflow', '', false) \g /dev/null
set role authenticated;
select test.fails('expired link no longer opens', format($$select public.open_shared_document(%L)$$, :'t2'), 'expired');
delete from public.document_links where id = :'lid';
select test.ok('links can''t be deleted', exists (select 1 from public.document_links where id = :'lid'));

-- Company switches client links off
select public.create_document_link('report', (select id from public.report_issues where report_id = :'rep' and revision = 1), 30) ->> 'token' as t3 \gset
select test.ok('new link works while links are on', (public.open_shared_document(:'t3') ->> 'kind') = 'report');
:as_sam \g /dev/null
update public.companies set client_links = false where id = :'co';
select test.ok('only admins can turn client links off', (select client_links from public.companies where id = :'co'));
:as_admin \g /dev/null
update public.companies set client_links = false where id = :'co';
select test.ok('admin turns client links off (audited)', exists (select 1 from public.audit_entries where record_id = :'co' and 'client_links' = any(changed_fields)));
:as_sam \g /dev/null
select test.fails('no new links while off', format($$select public.create_document_link('report', %L)$$, (select id from public.report_issues where report_id = :'rep' and revision = 1)), 'turned off');
select test.fails('existing links stop working', format($$select public.open_shared_document(%L)$$, :'t3'), 'withdrawn');
select test.fails('and their files', format($$select public.shared_document_file_ok(%L, %L)$$, :'t3', :'co' || '/branding/logo-x.png'), 'withdrawn');
:as_admin \g /dev/null
update public.companies set client_links = true where id = :'co';
:as_sam \g /dev/null
select test.ok('turned back on: unexpired links work again', (public.open_shared_document(:'t3') ->> 'kind') = 'report');

select format('%s  %s%s', case when ok then 'PASS' else 'FAIL' end, name, case when not ok then '  → ' || coalesce(detail, '') else '' end) from test.results order by n;
select format('sharing: %s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) from test.results;
