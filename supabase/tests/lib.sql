-- Shared test helpers. \i from each test file.
create schema if not exists test;
create table if not exists test.results (n serial, name text, ok boolean, detail text);
grant usage on schema test to authenticated;
grant all on test.results to authenticated;
grant usage on sequence test.results_n_seq to authenticated;
create or replace function test.ok(p_name text, p_cond boolean, p_detail text default null) returns void
language sql as $$ insert into test.results (name, ok, detail) values (p_name, coalesce(p_cond, false), p_detail) $$;
create or replace function test.fails(p_name text, p_sql text, p_like text) returns void
language plpgsql as $$
begin
  execute p_sql;
  perform test.ok(p_name, false, 'no error raised');
exception when others then
  perform test.ok(p_name, sqlerrm ilike '%' || p_like || '%', sqlerrm);
end $$;
create or replace function test.has_problem(p_ws uuid, p_like text) returns boolean
language sql as $$ select exists (select 1 from public.worksheet_problems(p_ws) where problem ilike '%' || p_like || '%') $$;
grant execute on all functions in schema test to authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@demo.fieldtrace'),
  ('00000000-0000-0000-0000-0000000000a2', 'manager@demo.fieldtrace'),
  ('00000000-0000-0000-0000-0000000000a3', 'tech@demo.fieldtrace'),
  ('00000000-0000-0000-0000-0000000000a4', 'casey@demo.fieldtrace');
update public.company_members m set user_id = u.id from auth.users u where u.email = m.invite_email;

\set as_admin   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}'', false)'
\set as_sam     'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}'', false)'
\set as_jordan  'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}'', false)'
\set as_casey   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-0000-0000-0000000000a4","role":"authenticated"}'', false)'
