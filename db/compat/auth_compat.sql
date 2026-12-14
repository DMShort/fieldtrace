-- Supabase compatibility layer for plain PostgreSQL.
-- Run ONCE before the migrations on any Postgres that isn't Supabase
-- (the Windows app's built-in database, or a bare Postgres server).
-- Supplies what the migrations expect from Supabase: the API roles,
-- auth.users, auth.uid() and auth.role(). Tokens are issued by the
-- Fieldtrace local auth service and checked by PostgREST, which places the
-- claims in request.jwt.claims for these functions to read.

do $$ begin
  create role anon nologin;
exception when duplicate_object then null; end $$;
do $$ begin
  create role authenticated nologin;
exception when duplicate_object then null; end $$;
do $$ begin
  create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;
do $$ begin
  -- PostgREST connects as this role and switches to anon/authenticated per request.
  create role authenticator noinherit login;
exception when duplicate_object then null; end $$;
grant anon, authenticated, service_role to authenticator;

create schema if not exists auth;

create table if not exists auth.users (
  id                 uuid primary key default gen_random_uuid(),
  email              text not null unique,
  encrypted_password text,                    -- Argon2id hash, written by the local auth service
  created_at         timestamptz not null default now(),
  last_sign_in_at    timestamptz,
  disabled           boolean not null default false
);

create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;

create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    auth.jwt()->>'sub'
  )::uuid;
$$;

create or replace function auth.role() returns text language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    auth.jwt()->>'role',
    case when current_user in ('anon','authenticated') then current_user::text else 'service_role' end
  );
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid(), auth.role(), auth.jwt() to anon, authenticated, service_role;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables    to authenticated, service_role;
alter default privileges in schema public grant all on sequences to authenticated, service_role;
alter default privileges in schema public grant execute on functions to authenticated, service_role;
