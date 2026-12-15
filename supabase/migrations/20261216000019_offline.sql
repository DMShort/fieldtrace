-- Offline field mode.
-- Changes made with no signal are sent later. The audit trail keeps both times:
--   at           — when the server received it (in the hash chain, as before)
--   recorded_at  — when the technician actually made it on the device (from the x-ft-recorded-at header;
--                  ignored if in the future or more than 60 days old). Null for changes made online.

alter table audit.log add column recorded_at timestamptz;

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
  v_rec     timestamptz;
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
  -- Made on a device with no signal and synced later: keep when it was actually done.
  begin
    v_rec := (current_setting('request.headers', true)::jsonb->>'x-ft-recorded-at')::timestamptz;
    if v_rec > now() + interval '5 minutes' or v_rec < now() - interval '60 days' then v_rec := null; end if;
  exception when others then v_rec := null;
  end;

  -- Serialise per company so the hash chain has no forks.
  perform pg_advisory_xact_lock(hashtext('ft.audit.' || v_company::text));
  select l.hash into v_prev from audit.log l
   where l.company_id = v_company order by l.id desc limit 1;

  insert into audit.log (company_id, table_name, record_id, action, changed_fields,
                         old_row, new_row, user_id, reason, app_version, at, recorded_at, prev_hash, hash)
  values (v_company, tg_table_name, (v_new->>'id')::uuid, v_action, v_fields,
          v_old, v_new, v_user, v_reason, v_app, v_at, v_rec, v_prev,
          audit.row_hash(v_prev, v_company, tg_table_name, (v_new->>'id')::uuid, v_action,
                         v_old, v_new, v_user, v_reason, v_at));
  return new;
end $$;

create or replace view public.audit_entries with (security_invoker = true) as
select l.id, l.company_id, l.table_name, l.record_id, l.action, l.changed_fields, l.old_row, l.new_row, l.reason,
       l.app_version, l.at, l.user_id, m.full_name as user_name, l.recorded_at
  from audit.log l
  left join public.company_members m on m.user_id = l.user_id and m.company_id = l.company_id;
