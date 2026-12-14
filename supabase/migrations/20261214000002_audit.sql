-- Append-only, hash-chained audit trail.
-- Every tracked table gets: an audit trigger (logs old/new row, who, when,
-- why) and a no-delete trigger (records are voided, never deleted).

create table audit.log (
  id             bigint generated always as identity primary key,
  company_id     uuid not null,
  table_name     text not null,
  record_id      uuid not null,
  action         text not null check (action in ('INSERT','UPDATE','VOID')),
  changed_fields text[],
  old_row        jsonb,
  new_row        jsonb,
  user_id        uuid,
  reason         text,
  app_version    text,
  at             timestamptz not null default now(),
  prev_hash      text,
  hash           text not null
);
create index on audit.log (company_id, id);
create index on audit.log (table_name, record_id);

-- Nobody writes to the log except the trigger function below.
revoke all on audit.log from public;
alter table audit.log enable row level security;
create policy audit_read on audit.log for select to authenticated
  using (ft.is_member(company_id));
grant usage on schema audit to authenticated;
grant select on audit.log to authenticated;

-- Hard stop: even the table owner path through the API can't rewrite history.
create or replace function audit.block_changes()
returns trigger language plpgsql as $$
begin
  raise exception 'audit.log is append-only';
end $$;
create trigger no_update before update or delete or truncate on audit.log
  for each statement execute function audit.block_changes();

-- Set a reason for the edits in the current transaction:
--   select ft.set_change_reason('Transcription error, reading 14 corrected');
create or replace function ft.set_change_reason(p_reason text)
returns void language sql as $$
  select set_config('ft.change_reason', p_reason, true);
$$;
grant execute on function ft.set_change_reason(text) to authenticated;

create or replace function audit.row_hash(
  p_prev text, p_company uuid, p_table text, p_record uuid, p_action text,
  p_old jsonb, p_new jsonb, p_user uuid, p_reason text, p_at timestamptz)
returns text language sql immutable as $$
  select encode(sha256(convert_to(
    coalesce(p_prev,'') || '|' || p_company || '|' || p_table || '|' || p_record
    || '|' || p_action || '|' || coalesce(p_old::text,'') || '|' || coalesce(p_new::text,'')
    || '|' || coalesce(p_user::text,'') || '|' || coalesce(p_reason,'')
    || '|' || to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
  'UTF8')), 'hex');
$$;

create or replace function ft.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old     jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  v_new     jsonb := to_jsonb(new);
  v_company uuid;
  v_action  text  := tg_op;
  v_fields  text[];
  v_reason  text  := nullif(current_setting('ft.change_reason', true), '');
  v_user    uuid  := auth.uid();
  v_app     text;
  v_prev    text;
  v_at      timestamptz := now();
begin
  v_company := coalesce((v_new->>'company_id')::uuid,
                        case when tg_table_name = 'companies' then (v_new->>'id')::uuid end);

  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into v_fields
      from jsonb_object_keys(v_new) k
     where k <> 'updated_at' and (v_new->k) is distinct from (v_old->k);
    if v_fields is null then
      return new;                      -- nothing really changed
    end if;

    if (v_old->>'voided_at') is null and (v_new->>'voided_at') is not null then
      v_action := 'VOID';
      v_reason := coalesce(v_reason, v_new->>'void_reason');
      if v_reason is null then
        raise exception 'A reason is required to void a record.' using errcode = 'P0001';
      end if;
    end if;

    -- Signed / locked records need a reason for any further change.
    if (v_old ? 'locked_at') and (v_old->>'locked_at') is not null and v_reason is null then
      raise exception 'This record is signed/locked. Give a reason for the change (ft.set_change_reason).'
        using errcode = 'P0001';
    end if;
  end if;

  begin
    v_app := current_setting('request.headers', true)::jsonb->>'x-app-version';
  exception when others then v_app := null;
  end;

  -- Serialise per company so the hash chain has no forks.
  perform pg_advisory_xact_lock(hashtext('ft.audit.' || v_company::text));
  select l.hash into v_prev from audit.log l
   where l.company_id = v_company order by l.id desc limit 1;

  insert into audit.log (company_id, table_name, record_id, action, changed_fields,
                         old_row, new_row, user_id, reason, app_version, at, prev_hash, hash)
  values (v_company, tg_table_name, (v_new->>'id')::uuid, v_action, v_fields,
          v_old, v_new, v_user, v_reason, v_app, v_at, v_prev,
          audit.row_hash(v_prev, v_company, tg_table_name, (v_new->>'id')::uuid, v_action,
                         v_old, v_new, v_user, v_reason, v_at));
  return new;
end $$;

create or replace function ft.no_delete()
returns trigger language plpgsql as $$
begin
  raise exception 'Records cannot be deleted in Fieldtrace. Void it with a reason instead.'
    using errcode = 'P0001';
end $$;

-- Attach audit + no-delete to a table.
create or replace function ft.track(p_table regclass)
returns void language plpgsql as $$
begin
  execute format('create trigger audit after insert or update on %s
                  for each row execute function ft.audit_row()', p_table);
  execute format('create trigger no_delete before delete on %s
                  for each row execute function ft.no_delete()', p_table);
end $$;

-- Re-walk a company's chain. Returns the first broken entry, or nothing.
create or replace function audit.verify_chain(p_company uuid)
returns table (broken_at bigint, expected_hash text, found_hash text)
language plpgsql stable security definer set search_path = '' as $$
declare r record; v_prev text; v_calc text;
begin
  if not ft.is_member(p_company) and auth.role() <> 'service_role' then
    raise exception 'not allowed';
  end if;
  for r in select * from audit.log where company_id = p_company order by id loop
    v_calc := audit.row_hash(v_prev, r.company_id, r.table_name, r.record_id, r.action,
                             r.old_row, r.new_row, r.user_id, r.reason, r.at);
    if r.prev_hash is distinct from v_prev or r.hash <> v_calc then
      broken_at := r.id; expected_hash := v_calc; found_hash := r.hash;
      return next; return;
    end if;
    v_prev := r.hash;
  end loop;
end $$;
grant execute on function audit.verify_chain(uuid) to authenticated;

select ft.track('public.companies');
select ft.track('public.company_members');
