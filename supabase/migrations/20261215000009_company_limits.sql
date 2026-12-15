-- Company test-condition limits. A company row for the same template + field +
-- condition replaces the default for that company. Every change needs a reason
-- and is audited; anything looser than the default is flagged.

-- Audit company rows (defaults have no company and aren't audited).
create trigger audit after insert or update on public.template_rules
  for each row when (new.company_id is not null) execute function ft.audit_row();
create trigger no_delete before delete on public.template_rules
  for each row execute function ft.no_delete();
create trigger touch before update on public.template_rules for each row execute function ft.touch_updated_at();
create trigger stamp_void before update on public.template_rules for each row execute function ft.stamp_void();

-- One active company row per template/field/condition.
create unique index template_rules_company_once on public.template_rules
  (company_id, template, key, coalesce(when_key, ''), coalesce(when_value, ''))
  where company_id is not null and voided_at is null;

-- The rules in force for a company, with the default alongside and a "looser" flag.
create or replace function public.effective_rules(p_company uuid)
returns table (template text, key text, label text, required boolean, min_value numeric, max_value numeric, unit text,
               when_key text, when_value text, source text, rule_id uuid,
               default_required boolean, default_min numeric, default_max numeric, looser boolean)
language sql stable security definer set search_path = '' as $$
  with d as (select * from public.template_rules where company_id is null and voided_at is null),
       c as (select * from public.template_rules where company_id = p_company and voided_at is null),
       k as (select template, key, when_key, when_value from d union select template, key, when_key, when_value from c)
  select k.template, k.key, coalesce(c.label, d.label), coalesce(c.required, d.required),
         case when c.id is not null then c.min_value else d.min_value end,
         case when c.id is not null then c.max_value else d.max_value end,
         coalesce(c.unit, d.unit), k.when_key, k.when_value,
         case when c.id is not null then 'company' else 'default' end, coalesce(c.id, d.id),
         d.required, d.min_value, d.max_value,
         c.id is not null and d.id is not null and (
              (d.required and not c.required)
           or (d.min_value is not null and (c.min_value is null or c.min_value < d.min_value))
           or (d.max_value is not null and (c.max_value is null or c.max_value > d.max_value)))
    from k
    left join d on d.template = k.template and d.key = k.key and d.when_key is not distinct from k.when_key and d.when_value is not distinct from k.when_value
    left join c on c.template = k.template and c.key = k.key and c.when_key is not distinct from k.when_key and c.when_value is not distinct from k.when_value
   where ft.is_member(p_company)
   order by k.template, k.key, k.when_value nulls first;
$$;

create or replace function public.set_company_rule(p_company uuid, p_template text, p_key text, p_label text,
  p_required boolean, p_min numeric, p_max numeric, p_unit text, p_when_key text, p_when_value text, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not ft.has_role(p_company, '{admin,manager,reviewer}') then raise exception 'Only admins, managers and reviewers can change limits.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason (e.g. the procedure and clause that sets this limit).'; end if;
  if p_min is not null and p_max is not null and p_min > p_max then raise exception 'Minimum is above maximum.'; end if;
  perform set_config('ft.change_reason', trim(p_reason), true);
  update public.template_rules set voided_at = now(), void_reason = 'Replaced: ' || trim(p_reason)
   where company_id = p_company and template = p_template and key = p_key and voided_at is null
     and when_key is not distinct from p_when_key and when_value is not distinct from p_when_value;
  insert into public.template_rules (company_id, template, key, label, required, min_value, max_value, unit, when_key, when_value)
  values (p_company, p_template, p_key, p_label, p_required, p_min, p_max, nullif(trim(p_unit), ''), p_when_key, p_when_value)
  returning id into v_id;
  return v_id;
end $$;

-- Back to the default (company row voided).
create or replace function public.reset_company_rule(p_rule uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  select * into r from public.template_rules where id = p_rule;
  if r is null or r.company_id is null or not ft.has_role(r.company_id, '{admin,manager,reviewer}') then raise exception 'Not found, or not yours to change.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason.'; end if;
  update public.template_rules set voided_at = now(), void_reason = trim(p_reason) where id = p_rule;
end $$;

grant execute on function public.effective_rules(uuid),
  public.set_company_rule(uuid, text, text, text, boolean, numeric, numeric, text, text, text, text),
  public.reset_company_rule(uuid, text) to authenticated;

-- worksheet_problems already prefers a company row over the default for the same
-- field (distinct on key, company first). Make that match the condition too, so a
-- company override of a conditional rule only replaces that condition.
create or replace function public.worksheet_problems(p_ws uuid, p_member uuid default null)
returns table (problem text) language plpgsql stable security definer set search_path = '' as $$
declare w record; v_member uuid; v_site uuid; v_kind text; r record;
begin
  select * into w from public.worksheets where id = p_ws;
  if w is null or not ft.is_member(w.company_id) then raise exception 'Worksheet not found'; end if;
  v_member := coalesce(p_member, ft.my_member_id(w.company_id));
  select site_id into v_site from public.jobs where id = w.job_id;
  v_kind := case when w.template like '%thickness%' then 'thickness' else 'results' end;

  if not exists (select 1 from public.technician_authorisations a
                  where a.member_id = v_member and a.method_code = w.method_code and a.authorised and a.level >= 2) then
    problem := format('Not authorised for %s today (needs a current Level 2+ certificate, a current eye test and no suspension).', w.method_code); return next;
  elsif not ft.can_sign(v_member, w.method_code, v_site) then
    problem := format('This client/site requires a current %s VoC.', w.method_code); return next;
  end if;

  if not exists (select 1 from public.worksheet_rows where worksheet_id = p_ws and voided_at is null) then
    problem := 'No results recorded.'; return next;
  elsif v_kind = 'thickness' and exists (select 1 from public.worksheet_rows where worksheet_id = p_ws and voided_at is null
              and nullif(data->>'value', '') is null and coalesce(trim(data->>'comment'), '') = '') then
    problem := 'Some readings are blank — enter a value or a comment (e.g. "No access").'; return next;
  elsif v_kind = 'results' and exists (select 1 from public.worksheet_rows where worksheet_id = p_ws and voided_at is null
              and coalesce(data->>'result', '') = '') then
    problem := 'Some rows have no result (Accept / Reject / Not tested).'; return next;
  end if;

  for r in select distinct on (t.key, coalesce(t.when_key, ''), coalesce(t.when_value, '')) t.*
             from public.template_rules t
            where t.template = w.template and t.voided_at is null and (t.company_id is null or t.company_id = w.company_id)
              and (t.when_key is null or w.content->>t.when_key = t.when_value)
            order by t.key, coalesce(t.when_key, ''), coalesce(t.when_value, ''), t.company_id nulls last loop
    if r.key = '_consumables' then
      if r.required and not exists (select 1 from public.worksheet_consumables where worksheet_id = p_ws and voided_at is null) then
        problem := format('No consumables listed (%s).', lower(r.label)); return next;
      end if;
      continue;
    end if;
    if coalesce(trim(w.content->>r.key), '') = '' then
      if r.required then problem := format('Record the %s.', lower(r.label)); return next; end if;
      continue;
    end if;
    if r.min_value is not null or r.max_value is not null then
      declare v numeric;
      begin
        v := replace(w.content->>r.key, ',', '.')::numeric;
        if (r.min_value is not null and v < r.min_value) or (r.max_value is not null and v > r.max_value) then
          problem := format('%s is %s %s — must be %s.', r.label, v, coalesce(r.unit, ''),
            case when r.min_value is not null and r.max_value is not null then format('%s–%s %s', r.min_value, r.max_value, coalesce(r.unit, ''))
                 when r.min_value is not null then format('at least %s %s', r.min_value, coalesce(r.unit, ''))
                 else format('no more than %s %s', r.max_value, coalesce(r.unit, '')) end);
          return next;
        end if;
      exception when invalid_text_representation then
        problem := format('%s must be a number.', r.label); return next;
      end;
    end if;
  end loop;

  for r in select coalesce(c.product, wc.description) as name, coalesce(c.batch_no, wc.batch_no) as batch,
                  coalesce(c.expires_on, wc.expires_on) as expires_on
             from public.worksheet_consumables wc left join public.consumables c on c.id = wc.consumable_id
            where wc.worksheet_id = p_ws and wc.voided_at is null loop
    if r.expires_on is not null and r.expires_on < current_date then
      problem := format('%s batch %s expired %s.', r.name, coalesce(r.batch, '?'), to_char(r.expires_on, 'DD/MM/YYYY')); return next;
    end if;
  end loop;

  if not exists (select 1 from public.worksheet_equipment where worksheet_id = p_ws and voided_at is null) then
    problem := 'No equipment listed.'; return next;
  end if;
  for r in select e.category, e.serial_no, s.cal_due_on
             from public.worksheet_equipment we
             join public.equipment e on e.id = we.equipment_id
             join public.equipment_status_now s on s.id = e.id
            where we.worksheet_id = p_ws and we.voided_at is null and not coalesce(s.usable, false) loop
    problem := format('%s S/N %s is not usable (out of calibration%s or not in service).', r.category, r.serial_no,
                      case when r.cal_due_on is not null then ', due ' || to_char(r.cal_due_on, 'DD/MM/YYYY') else '' end);
    return next;
  end loop;
end $$;
