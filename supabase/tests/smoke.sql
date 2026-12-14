-- Smoke test: run against a fresh database after the migrations (stubbed auth).
\set ON_ERROR_STOP 1
insert into auth.users values ('00000000-0000-0000-0000-00000000000a','admin@acme.test'),
                              ('00000000-0000-0000-0000-00000000000b','tech@acme.test'),
                              ('00000000-0000-0000-0000-00000000000c','admin@other.test');
select ft.provision_company('Acme NDT','admin@acme.test','Alice Admin','{equipment}') as acme \gset
select ft.provision_company('Other NDT','admin@other.test','Oscar Other','{}') as other \gset

-- Admin signs in and claims invite
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select ft.claim_invites() as claimed;
insert into public.company_members (company_id, invite_email, full_name, roles)
  values (:'acme','tech@acme.test','Tom Tech','{technician}') returning id as tech \gset
insert into public.clients (company_id, name, requires_voc) values (:'acme','Big Refinery', true) returning id as client \gset
insert into public.sites (company_id, client_id, name) values (:'acme',:'client','Unit 3') returning id as site \gset
insert into public.qualifications (company_id, member_id, scheme, method_code, level, expires_on)
  values (:'acme',:'tech','ISO 9712 (AINDT)','UT',2, current_date + 400),
         (:'acme',:'tech','ISO 9712 (AINDT)','MT',2, current_date - 1);
insert into public.eye_tests (company_id, member_id, tested_on, expires_on, near_vision_pass, examiner)
  values (:'acme',:'tech', current_date - 30, current_date + 335, true, 'Dr Eye');
select method_code, qualification_status, eye_test_ok, authorised from public.technician_authorisations order by 1;
select ft.can_sign(:'tech','UT',:'site') as ut_needs_voc_missing;
insert into public.vocs (company_id, member_id, method_code, client_id, assessed_by, assessed_on, expires_on)
  values (:'acme',:'tech','UT',:'client','Client QA', current_date, current_date + 365);
select ft.can_sign(:'tech','UT',:'site') as ut_with_voc, ft.can_sign(:'tech','MT',null) as mt_expired;

-- Manual suspension
insert into public.authorisation_overrides (company_id, member_id, method_code, action, reason)
  values (:'acme',:'tech','UT','suspend','Failed internal audit');
select ft.can_sign(:'tech','UT',:'site') as ut_suspended;

-- Jobs numbering
insert into public.jobs (company_id, client_id, site_id, title) values (:'acme',:'client',:'site','Tank 4 UT') returning job_number;
insert into public.jobs (company_id, client_id, site_id, title) values (:'acme',:'client',:'site','Pipe MT') returning id as job, job_number \gset

-- Lock and reasoned edit
update public.jobs set locked_at = now() where id = :'job';
\set ON_ERROR_STOP 0
update public.jobs set title = 'changed' where id = :'job';
delete from public.jobs where id = :'job';
\set ON_ERROR_STOP 1
begin; select ft.set_change_reason('Client asked for title change'); update public.jobs set title='Pipe MT – rev' where id = :'job'; commit;
update public.jobs set voided_at = now(), void_reason = 'Duplicate' where id = :'job';

-- Equipment module gating: Acme has it
insert into public.equipment (company_id, category, serial_no) values (:'acme','Thickness gauge','TG-1');

-- Other company admin
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false);
select ft.claim_invites();
select count(*) as other_sees_acme_jobs from public.jobs;
\set ON_ERROR_STOP 0
insert into public.equipment (company_id, category, serial_no) values (:'other','Yoke','Y-1');
insert into audit.log (company_id, table_name, record_id, action, hash) values (:'other','x',gen_random_uuid(),'INSERT','x');
\set ON_ERROR_STOP 1

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select table_name, action, changed_fields, reason from audit.log where company_id = :'acme' and table_name='jobs' order by id;
select count(*) as broken from audit.verify_chain(:'acme');
reset role;
-- Simulated tamper by a DB superuser bypassing triggers
alter table audit.log disable trigger no_update;
update audit.log set reason = 'tampered' where id = (select min(id) from audit.log where company_id = :'acme' and reason is not null);
alter table audit.log enable trigger no_update;
select broken_at is not null as tamper_detected from audit.verify_chain(:'acme');

-- Licences (self-hosted): hosted mode refuses, self-hosted applies, modules follow the key
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
\set ON_ERROR_STOP 0
select public.apply_licence(:'acme', 'FT1.x.y', '{"licence_id":"T0","deployment":"hosted","modules":["reports"],"valid_until":"2027-01-01"}');
\set ON_ERROR_STOP 1
reset role;
update public.deployment set mode = 'self_hosted';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select public.apply_licence(:'acme', 'FT1.x.y', '{"licence_id":"T1","deployment":"self_hosted","modules":["reports","timesheets"],"valid_until":"2027-12-31"}');
select ft.has_module(:'acme','equipment') as equipment_after_licence, ft.has_module(:'acme','timesheets') as timesheets_after_licence;
select public.apply_licence(:'acme', 'FT1.x.y', '{"licence_id":"T2","deployment":"self_hosted","modules":["reports"],"valid_until":"2020-01-01"}');
select ft.has_module(:'acme','reports') as reports_when_expired;
select count(*) as equipment_still_readable from public.equipment;
reset role;
