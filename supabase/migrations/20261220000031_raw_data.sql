-- Raw data module: the heavier NATA-lab records behind worksheets.
-- • equipment_verifications: a check of an instrument against a reference standard (pre-use, periodic or after
--   repair): each point records the reference value, what the instrument read and the tolerance; pass/fail is worked
--   out from the points, never typed. The reference standard is itself an item in the equipment register.
-- • uncertainty_budgets: measurement uncertainty for a method/instrument type. Each component has a value, a
--   distribution (normal with its k, rectangular, triangular, U-shaped) and a sensitivity coefficient; the combined
--   standard uncertainty and expanded uncertainty (U = k·uc, default k = 2, ~95 %) are worked out. Budgets are drafts
--   until a Level 3 (or admin) approves them; approved budgets are frozen and revised as new versions.
-- • worksheet_verifications: which verification checks a worksheet relied on (before and/or after the work).
-- • worksheet_cell_history(): every change to every cell of a worksheet's results, for the per-cell history view.
-- All of it needs the raw_data module and is audited like everything else.

create table public.equipment_verifications (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  equipment_id  uuid not null references public.equipment(id),
  reference_id  uuid references public.equipment(id),          -- the step wedge, calibration block, test weight, light meter…
  kind          text not null default 'pre_use' check (kind in ('pre_use', 'periodic', 'after_repair', 'other')),
  checked_at    timestamptz not null default now(),
  checked_by    uuid references public.company_members(id),
  points        jsonb not null default '[]',                    -- [{label, reference, measured, tolerance, unit}]
  passed        boolean not null default false,
  notes         text check (length(notes) <= 1000),
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (jsonb_typeof(points) = 'array'),
  check (reference_id is null or reference_id <> equipment_id)
);
create index on public.equipment_verifications (equipment_id, checked_at desc);

create table public.uncertainty_budgets (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  name          text not null check (length(name) between 2 and 120),
  version       integer not null default 1,
  previous_id   uuid references public.uncertainty_budgets(id),
  method_code   text not null references public.ndt_methods(code),
  applies_to    text check (length(applies_to) <= 200),          -- e.g. "Thickness gauges, 2–50 mm, steel, dual probe"
  quantity      text not null default 'Thickness' check (length(quantity) <= 60),
  unit          text not null default 'mm' check (length(unit) <= 12),
  components    jsonb not null default '[]',                    -- [{source, value, distribution, k?, sensitivity?, note?}]
  coverage_k    numeric(4, 2) not null default 2 check (coverage_k between 1 and 4),
  status        text not null default 'draft' check (status in ('draft', 'approved', 'superseded', 'withdrawn')),
  approved_by   uuid references public.company_members(id),
  approved_at   timestamptz,
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (jsonb_typeof(components) = 'array')
);
create index on public.uncertainty_budgets (company_id, method_code);

create table public.worksheet_verifications (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id),
  worksheet_id    uuid not null references public.worksheets(id),
  verification_id uuid not null references public.equipment_verifications(id),
  stage           text not null default 'before' check (stage in ('before', 'after')),
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index on public.worksheet_verifications (worksheet_id, verification_id, stage) where voided_at is null;

-- Pass/fail from the points (at least one point, every point passing). A point's mode says how it passes:
--   within (default): |read − reference| ≤ tolerance   e.g. step wedge 10.00 mm ± 0.10
--   at_least: read ≥ reference                         e.g. yoke lift ≥ 4.5 kg, white light ≥ 1000 lx
--   at_most:  read ≤ reference                         e.g. UV-A ambient light ≤ 20 lx
create or replace function ft.point_passed(p jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case coalesce(p ->> 'mode', 'within')
    when 'at_least' then (p ->> 'measured')::numeric >= (p ->> 'reference')::numeric
    when 'at_most' then (p ->> 'measured')::numeric <= (p ->> 'reference')::numeric
    else abs((p ->> 'measured')::numeric - (p ->> 'reference')::numeric) <= abs(coalesce((p ->> 'tolerance')::numeric, 0)) end;
$$;
create or replace function ft.verification_passed(p_points jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_array_length(p_points) > 0 and coalesce(bool_and(ft.point_passed(p)), false) from jsonb_array_elements(p_points) p;
$$;

-- Standard uncertainty of one component: value / divisor × sensitivity.
create or replace function ft.component_u(c jsonb)
returns numeric language sql immutable set search_path = '' as $$
  select abs((c ->> 'value')::numeric) / case coalesce(c ->> 'distribution', 'normal')
           when 'normal' then coalesce(nullif((c ->> 'k')::numeric, 0), 2)
           when 'rectangular' then sqrt(3::numeric)
           when 'triangular' then sqrt(6::numeric)
           when 'u_shaped' then sqrt(2::numeric)
           when 'standard' then 1 end
         * abs(coalesce((c ->> 'sensitivity')::numeric, 1));
$$;

create or replace function public.budget_result(p_components jsonb, p_k numeric)
returns jsonb language sql immutable set search_path = '' as $$
  with u as (select ft.component_u(c) as u from jsonb_array_elements(p_components) c)
  select jsonb_build_object('uc', round(sqrt(coalesce(sum(u * u), 0)), 6), 'U', round(p_k * sqrt(coalesce(sum(u * u), 0)), 6), 'k', p_k) from u;
$$;

create or replace function ft.guard_raw_data()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_ok boolean;
begin
  if tg_table_name = 'equipment_verifications' then
    if not exists (select 1 from public.equipment where id = new.equipment_id and company_id = new.company_id) then raise exception 'That equipment isn''t in this company.'; end if;
    if new.reference_id is not null and not exists (select 1 from public.equipment where id = new.reference_id and company_id = new.company_id) then
      raise exception 'That reference standard isn''t in this company.';
    end if;
    if exists (select 1 from jsonb_array_elements(new.points) p where (p ->> 'label') is null or jsonb_typeof(p -> 'reference') <> 'number' or jsonb_typeof(p -> 'measured') <> 'number'
               or coalesce(p ->> 'mode', 'within') not in ('within', 'at_least', 'at_most')
               or (coalesce(p ->> 'mode', 'within') = 'within' and jsonb_typeof(p -> 'tolerance') is distinct from 'number')) then
      raise exception 'Each check point needs a label, a reference value and what the instrument read (and a tolerance, for “within” points).';
    end if;
    new.passed := ft.verification_passed(new.points);
    if tg_op = 'INSERT' then new.checked_by := coalesce(new.checked_by, ft.my_member_id(new.company_id));
    elsif coalesce(current_setting('ft.workflow', true), '') <> 'on' and (new.points is distinct from old.points or new.equipment_id <> old.equipment_id or new.checked_at <> old.checked_at)
          and old.created_at < now() - interval '1 hour' then
      raise exception 'A verification record can only be corrected within an hour of recording it. After that, void it with a reason and record it again.';
    end if;
  elsif tg_table_name = 'uncertainty_budgets' then
    if exists (select 1 from jsonb_array_elements(new.components) c where (c ->> 'source') is null or jsonb_typeof(c -> 'value') <> 'number'
               or coalesce(c ->> 'distribution', 'normal') not in ('normal', 'rectangular', 'triangular', 'u_shaped', 'standard')) then
      raise exception 'Each component needs a source, a value and a distribution.';
    end if;
    if tg_op = 'UPDATE' and old.status <> 'draft' and coalesce(current_setting('ft.workflow', true), '') <> 'on' and new.voided_at is not distinct from old.voided_at then
      raise exception 'An approved budget is frozen. Make a new version to change it.';
    end if;
    if tg_op = 'INSERT' and new.status <> 'draft' and coalesce(current_setting('ft.workflow', true), '') <> 'on' then new.status := 'draft'; end if;
  elsif tg_table_name = 'worksheet_verifications' then
    select true into v_ok from public.worksheets w join public.equipment_verifications v on v.id = new.verification_id and v.company_id = w.company_id
     where w.id = new.worksheet_id and w.company_id = new.company_id;
    if v_ok is null then raise exception 'That check isn''t in this company.'; end if;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['equipment_verifications', 'uncertainty_budgets', 'worksheet_verifications'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create trigger touch before update on public.%I for each row execute function ft.touch_updated_at()', t);
    execute format('create trigger stamp_void before update on public.%I for each row execute function ft.stamp_void()', t);
    execute format('create trigger guard before insert or update on public.%I for each row execute function ft.guard_raw_data()', t);
    execute format('create policy %I on public.%I for select to authenticated using (ft.is_member(company_id) and ft.has_module(company_id, ''raw_data''))', t || '_read', t);
    perform ft.track(format('public.%I', t)::regclass);
  end loop;
end $$;
-- Anyone in the company can record a verification check (technicians do them before work); managers and admins too.
create policy equipment_verifications_insert on public.equipment_verifications for insert to authenticated
  with check (ft.is_member(company_id) and ft.has_module(company_id, 'raw_data'));
create policy equipment_verifications_update on public.equipment_verifications for update to authenticated
  using (ft.has_module(company_id, 'raw_data') and (checked_by = ft.my_member_id(company_id) or ft.has_role(company_id, '{admin,manager}')))
  with check (ft.has_module(company_id, 'raw_data'));
-- Budgets: managers and admins draft them; approval is a separate step.
create policy uncertainty_budgets_insert on public.uncertainty_budgets for insert to authenticated
  with check (ft.has_module(company_id, 'raw_data') and ft.has_role(company_id, '{admin,manager}'));
create policy uncertainty_budgets_update on public.uncertainty_budgets for update to authenticated
  using (ft.has_module(company_id, 'raw_data') and ft.has_role(company_id, '{admin,manager}'))
  with check (ft.has_module(company_id, 'raw_data'));
-- Linking a check to a worksheet: whoever can edit the worksheet's job.
create policy worksheet_verifications_insert on public.worksheet_verifications for insert to authenticated
  with check (ft.has_module(company_id, 'raw_data') and exists (select 1 from public.worksheets w where w.id = worksheet_id and ft.can_edit_job(w.job_id)));
create policy worksheet_verifications_update on public.worksheet_verifications for update to authenticated
  using (ft.has_module(company_id, 'raw_data') and exists (select 1 from public.worksheets w where w.id = worksheet_id and ft.can_edit_job(w.job_id)))
  with check (ft.has_module(company_id, 'raw_data'));

-- Approve a budget: a current Level 3 in the budget's method, or an admin naming the external Level 3.
create or replace function public.approve_budget(p_budget uuid, p_external text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare b record; v_me uuid; v_l3 boolean;
begin
  select * into b from public.uncertainty_budgets where id = p_budget;
  if b is null or not ft.has_module(b.company_id, 'raw_data') then raise exception 'Not allowed.'; end if;
  if b.status <> 'draft' then raise exception 'Only a draft can be approved.'; end if;
  if jsonb_array_length(b.components) = 0 then raise exception 'Add at least one component first.'; end if;
  v_me := ft.my_member_id(b.company_id);
  select exists (select 1 from public.qualifications q where q.member_id = v_me and q.method_code = b.method_code and q.level >= 3 and q.voided_at is null
                  and (q.expires_on is null or q.expires_on >= current_date)) into v_l3;
  if not v_l3 and not (ft.has_role(b.company_id, '{admin}') and nullif(trim(p_external), '') is not null) then
    raise exception 'Approving a budget needs a current Level 3 in %, or an admin recording the external Level 3 who approved it.', b.method_code;
  end if;
  perform ft.begin_workflow(case when v_l3 then 'Uncertainty budget approved' else 'Uncertainty budget approved by external Level 3: ' || trim(p_external) end);
  update public.uncertainty_budgets set status = 'superseded'
   where company_id = b.company_id and status = 'approved' and id in (select x.id from public.uncertainty_budgets x where x.id = b.previous_id);
  update public.uncertainty_budgets set status = 'approved', approved_by = v_me, approved_at = now() where id = p_budget;
  perform set_config('ft.workflow', '', true);
end $$;

-- New version of an approved budget (a draft copy).
create or replace function public.revise_budget(p_budget uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare b record; v_id uuid;
begin
  select * into b from public.uncertainty_budgets where id = p_budget;
  if b is null or not ft.has_role(b.company_id, '{admin,manager}') or not ft.has_module(b.company_id, 'raw_data') then raise exception 'Not allowed.'; end if;
  if b.status <> 'approved' then raise exception 'Only the approved version can be revised.'; end if;
  if exists (select 1 from public.uncertainty_budgets where previous_id = p_budget and status = 'draft' and voided_at is null) then raise exception 'There''s already a draft of the next version.'; end if;
  perform set_config('ft.change_reason', 'New version of uncertainty budget', true);
  insert into public.uncertainty_budgets (company_id, name, version, previous_id, method_code, applies_to, quantity, unit, components, coverage_k)
  values (b.company_id, b.name, b.version + 1, b.id, b.method_code, b.applies_to, b.quantity, b.unit, b.components, b.coverage_k) returning id into v_id;
  return v_id;
end $$;

-- Every change to every results cell of a worksheet (for the per-cell history view).
create or replace function public.worksheet_cell_history(p_ws uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare w record;
begin
  select * into w from public.worksheets where id = p_ws;
  if w is null or not ft.is_member(w.company_id) or not ft.has_module(w.company_id, 'raw_data') then raise exception 'Not allowed.'; end if;
  return (select coalesce(jsonb_agg(x order by x ->> 'at'), '[]') from (
    select jsonb_build_object('row_id', l.record_id, 'seq', coalesce(l.new_row ->> 'seq', l.old_row ->> 'seq'), 'action', l.action,
             'at', l.at, 'recorded_at', l.recorded_at, 'reason', l.reason,
             'by', (select m.full_name from public.company_members m where m.user_id = l.user_id and m.company_id = l.company_id limit 1),
             'changes', (select coalesce(jsonb_object_agg(k, jsonb_build_object('from', l.old_row -> 'data' -> k, 'to', l.new_row -> 'data' -> k)), '{}')
                           from (select jsonb_object_keys(coalesce(l.new_row -> 'data', '{}') || coalesce(l.old_row -> 'data', '{}')) k) ks
                          where (l.old_row -> 'data' -> k) is distinct from (l.new_row -> 'data' -> k))) x
      from audit.log l
     where l.table_name = 'worksheet_rows' and l.company_id = w.company_id
       and coalesce(l.new_row ->> 'worksheet_id', l.old_row ->> 'worksheet_id') = p_ws::text) s);
end $$;

-- Latest verification of each instrument on a worksheet, against the worksheet's date (for the worksheet panel).
create or replace function public.worksheet_verification_status(p_ws uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare w record; v_day date; v_tz text;
begin
  select * into w from public.worksheets where id = p_ws;
  if w is null or not ft.is_member(w.company_id) or not ft.has_module(w.company_id, 'raw_data') then raise exception 'Not allowed.'; end if;
  select coalesce(timezone, 'Australia/Perth') into v_tz from public.companies where id = w.company_id;
  v_day := coalesce((w.content ->> 'test_date')::date, (w.created_at at time zone v_tz)::date);
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'equipment_id', e.id, 'name', concat_ws(' ', e.category, e.make, e.model) || coalesce(' s/n ' || e.serial_no, ''),
      'linked', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'stage', wv.stage, 'passed', v.passed, 'checked_at', v.checked_at)), '[]')
                   from public.worksheet_verifications wv join public.equipment_verifications v on v.id = wv.verification_id
                  where wv.worksheet_id = p_ws and wv.voided_at is null and v.voided_at is null and v.equipment_id = e.id),
      'same_day', (select jsonb_build_object('id', v.id, 'passed', v.passed, 'checked_at', v.checked_at) from public.equipment_verifications v
                    where v.equipment_id = e.id and v.voided_at is null and (v.checked_at at time zone v_tz)::date = v_day order by v.checked_at desc limit 1))
      order by e.category), '[]')
    from public.worksheet_equipment we join public.equipment e on e.id = we.equipment_id
   where we.worksheet_id = p_ws and we.voided_at is null);
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.approve_budget(uuid, text)', 'public.revise_budget(uuid)', 'public.worksheet_cell_history(uuid)', 'public.worksheet_verification_status(uuid)', 'public.budget_result(jsonb, numeric)'] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke execute on function %s from anon', f); end if;
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- Demo: a step wedge in the register, an approved UT thickness budget, and this morning's checks.
create or replace function ft.seed_demo_raw_data(co uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_tz text; v_today date; tg uuid; yoke uuid; lm uuid; wedge uuid; casey uuid; sam uuid;
begin
  select coalesce(timezone, 'Australia/Perth') into v_tz from public.companies where id = co;
  v_today := (now() at time zone v_tz)::date;
  select id into tg from public.equipment where company_id = co and serial_no = 'TG5-40912';
  select id into yoke from public.equipment where company_id = co and serial_no = 'Y7-2231';
  select id into lm from public.equipment where company_id = co and serial_no = 'LM2-7781';
  select id into casey from public.company_members where company_id = co and invite_email = 'casey@demo.fieldtrace';
  select id into sam from public.company_members where company_id = co and invite_email = 'manager@demo.fieldtrace';
  if tg is null then return co; end if;
  perform ft.begin_workflow('Demo raw data');
  insert into public.equipment (company_id, category, make, model, serial_no, method_codes, status)
  values (co, 'Reference block', 'In-house', '5-step wedge 2.5–12.5 mm, carbon steel', 'SW-05', '{UT}', 'in_service') returning id into wedge;
  insert into public.equipment_verifications (company_id, equipment_id, reference_id, kind, checked_at, checked_by, points, notes) values
    (co, tg, wedge, 'pre_use', (v_today - 1 + time '06:40') at time zone v_tz, casey,
     '[{"label":"Step 2.50 mm","reference":2.5,"measured":2.52,"tolerance":0.1,"unit":"mm","mode":"within"},{"label":"Step 12.50 mm","reference":12.5,"measured":12.47,"tolerance":0.1,"unit":"mm","mode":"within"}]', null),
    (co, tg, wedge, 'pre_use', (v_today + time '06:35') at time zone v_tz, casey,
     '[{"label":"Step 2.50 mm","reference":2.5,"measured":2.51,"tolerance":0.1,"unit":"mm","mode":"within"},{"label":"Step 12.50 mm","reference":12.5,"measured":12.52,"tolerance":0.1,"unit":"mm","mode":"within"}]', 'Zeroed on probe disc first');
  if yoke is not null then
    insert into public.equipment_verifications (company_id, equipment_id, kind, checked_at, checked_by, points) values
      (co, yoke, 'pre_use', (v_today + time '06:45') at time zone v_tz, casey, '[{"label":"Lift test (AC)","reference":4.5,"measured":4.5,"unit":"kg","mode":"at_least"}]');
  end if;
  if lm is not null then
    insert into public.equipment_verifications (company_id, equipment_id, kind, checked_at, checked_by, points, notes) values
      (co, lm, 'periodic', (v_today - 30 + time '09:00') at time zone v_tz, sam, '[{"label":"Against reference meter at 1000 lx","reference":1000,"measured":985,"tolerance":50,"unit":"lx","mode":"within"}]', 'Annual cross-check');
  end if;
  insert into public.uncertainty_budgets (company_id, name, method_code, applies_to, quantity, unit, components, coverage_k, status, approved_by, approved_at) values
    (co, 'UT thickness — dual probe gauge', 'UT', 'Dual-probe digital gauges, 2–50 mm, carbon steel, ambient', 'Thickness', 'mm',
     '[{"source":"Gauge resolution (0.01 mm)","value":0.005,"distribution":"rectangular","note":"Half the last digit"},
       {"source":"Step wedge calibration (certificate)","value":0.01,"distribution":"normal","k":2},
       {"source":"Repeatability (10 repeat readings, std dev)","value":0.02,"distribution":"standard"},
       {"source":"Velocity: wedge vs component material","value":0.03,"distribution":"rectangular"},
       {"source":"Temperature difference from calibration","value":0.01,"distribution":"rectangular"},
       {"source":"Surface condition / couplant layer","value":0.02,"distribution":"rectangular"}]', 2, 'approved', sam, now() - interval '20 days');
  perform set_config('ft.workflow', '', true);
  return co;
end $$;
revoke execute on function ft.seed_demo_raw_data(uuid) from public;

do $$
declare d text;
begin
  d := pg_get_functiondef('ft.reset_demo()'::regprocedure);
  if position('seed_demo_raw_data' in d) = 0 then
    d := replace(d, 'v_new := ft.seed_demo_schedule(ft.seed_demo_activity(ft.seed_demo_procedures(ft.seed_demo())));',
                    'v_new := ft.seed_demo_schedule(ft.seed_demo_activity(ft.seed_demo_raw_data(ft.seed_demo_procedures(ft.seed_demo()))));');
    if position('seed_demo_raw_data' in d) = 0 then raise exception 'reset_demo has changed; update this migration'; end if;
    execute d;
  end if;
end $$;
