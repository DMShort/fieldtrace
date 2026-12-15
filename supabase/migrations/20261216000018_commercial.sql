-- Quotes & invoices (module: commercial).
--
--   RATE CARD (company default, or per client) ─► QUOTE (lines, GST) ─send─► locked copy (+ SHA-256)
--        │                                         └─revise (reason)─► Rev n
--        └──────────────► accept ─► JOB + job pack from the quoted techniques
--   JOB ─► INVOICE (draft): quoted fixed lines + approved time on the job (charge bands) + site changes to price
--        ─issue─► tax invoice number (no gaps), locked copy (+ SHA-256) ─► paid · or credited (credit note)
--
-- Prices are visible to admins, managers and office staff only. Issued documents are never edited.

alter table public.companies
  add column quote_terms text,
  add column invoice_terms_days integer not null default 30 check (invoice_terms_days between 0 and 120),
  add column payment_details text,
  add column charge_ordinary_hours numeric not null default 8 check (charge_ordinary_hours between 0 and 24);

create or replace function ft.can_commercial(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select ft.has_role(p_company, '{admin,manager,office}') and ft.has_module(p_company, 'commercial');
$$;
create or replace function ft.can_see_prices(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select ft.has_role(p_company, '{admin,manager,office}');
$$;

-- Numbers -----------------------------------------------------------------------------------------
create table public.doc_counters (
  company_id uuid not null references public.companies(id),
  kind       text not null check (kind in ('quote', 'invoice', 'credit')),
  year       integer not null,
  last_no    integer not null default 0,
  primary key (company_id, kind, year)
);
alter table public.doc_counters enable row level security;   -- functions only

create or replace function ft.next_doc_number(p_company uuid, p_kind text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_year int := extract(year from now() at time zone coalesce((select timezone from public.companies where id = p_company), 'Australia/Perth'));
        v_no int;
begin
  insert into public.doc_counters (company_id, kind, year, last_no) values (p_company, p_kind, v_year, 1)
  on conflict (company_id, kind, year) do update set last_no = public.doc_counters.last_no + 1
  returning last_no into v_no;
  return case p_kind when 'quote' then 'Q' when 'invoice' then 'INV' else 'CN' end
         || '-' || right(v_year::text, 2) || '-' || lpad(v_no::text, 4, '0');
end $$;

-- Rate cards ------------------------------------------------------------------------------------------
create table public.rate_cards (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id),
  client_id   uuid references public.clients(id),          -- null = company default
  name        text not null,
  valid_from  date,
  valid_to    date,
  notes       text,
  voided_at   timestamptz, voided_by uuid, void_reason text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index rate_cards_one_default on public.rate_cards (company_id) where client_id is null and voided_at is null;

create table public.rate_items (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  rate_card_id uuid not null references public.rate_cards(id),
  kind         text not null check (kind in ('labour', 'travel', 'equipment', 'consumable', 'mobilisation', 'report', 'other')),
  band         text check (band in ('ordinary', 'overtime', 'weekend', 'holiday')),   -- labour only
  method_code  text references public.ndt_methods(code),                            -- optional: labour for one technique
  description  text not null,
  unit         text not null check (unit in ('hour', 'day', 'shift', 'each', 'km', 'lot', 'week')),
  rate         numeric(12, 2) not null check (rate >= 0),
  gst          boolean not null default true,
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check ((kind = 'labour') = (band is not null))
);
create index on public.rate_items (rate_card_id);

-- Quotes ----------------------------------------------------------------------------------------------------
create type public.quote_status as enum ('draft', 'sent', 'accepted', 'declined');

create table public.quotes (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies(id),
  quote_number   text not null,
  revision       integer not null default 0,
  client_id      uuid not null references public.clients(id),
  site_id        uuid references public.sites(id),
  contact        text,
  title          text not null,
  scope          text,
  rate_card_id   uuid references public.rate_cards(id),
  valid_until    date,
  terms          text,
  status         public.quote_status not null default 'draft',
  sent_at        timestamptz, sent_to text,
  decided_at     timestamptz, decision_note text, client_po text,
  job_id         uuid references public.jobs(id),
  revision_reason text,
  locked_at      timestamptz,
  voided_at      timestamptz, voided_by uuid, void_reason text,
  created_by     uuid references public.company_members(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (company_id, quote_number)
);

create table public.quote_lines (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  quote_id     uuid not null references public.quotes(id),
  seq          integer not null,
  kind         text not null default 'other' check (kind in ('labour', 'travel', 'equipment', 'consumable', 'mobilisation', 'report', 'other')),
  band         text check (band in ('ordinary', 'overtime', 'weekend', 'holiday')),
  description  text not null,
  quantity     numeric(12, 2) not null default 1 check (quantity >= 0),
  unit         text not null default 'each',
  rate         numeric(12, 2) not null default 0 check (rate >= 0),
  gst          boolean not null default true,
  -- A line can carry the technique to test, which becomes a job pack item when the quote is accepted.
  method_code  text references public.ndt_methods(code),
  template     text,
  pack_scope   text,
  standard     text, procedure text, acceptance text,
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.quote_lines (quote_id, seq);

create table public.quote_issues (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  quote_id     uuid not null references public.quotes(id),
  revision     integer not null,
  sent_at      timestamptz not null default now(),
  sent_to      text,
  snapshot     jsonb not null,
  content_hash text not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  voided_at    timestamptz, voided_by uuid, void_reason text,
  unique (quote_id, revision)
);

-- Invoices ---------------------------------------------------------------------------------------------------
create type public.invoice_status as enum ('draft', 'issued', 'paid', 'credited');

create table public.invoices (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies(id),
  kind           text not null default 'invoice' check (kind in ('invoice', 'credit')),
  invoice_number text,                                   -- given at issue (no gaps)
  job_id         uuid references public.jobs(id),
  quote_id       uuid references public.quotes(id),
  client_id      uuid not null references public.clients(id),
  client_po      text,
  title          text not null,
  notes          text,
  status         public.invoice_status not null default 'draft',
  issue_date     date,
  due_date       date,
  issued_at      timestamptz, issued_to text,
  paid_at        timestamptz, paid_on date, payment_ref text,
  credit_for     uuid references public.invoices(id),
  credit_reason  text,
  snapshot       jsonb,
  content_hash   text,
  locked_at      timestamptz,
  voided_at      timestamptz, voided_by uuid, void_reason text,
  created_by     uuid references public.company_members(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index invoices_number on public.invoices (company_id, invoice_number) where invoice_number is not null;
create index on public.invoices (job_id);

create table public.invoice_lines (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  invoice_id   uuid not null references public.invoices(id),
  seq          integer not null,
  source       text not null default 'manual' check (source in ('manual', 'quote', 'time', 'site_change', 'credit')),
  description  text not null,
  quantity     numeric(12, 2) not null default 1,
  unit         text not null default 'each',
  rate         numeric(12, 2) not null default 0,
  gst          boolean not null default true,
  voided_at    timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.invoice_lines (invoice_id, seq);

-- Which approved time each invoice bills, so nothing is billed twice.
create table public.invoice_time (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  invoice_id    uuid not null references public.invoices(id),
  time_entry_id uuid not null references public.time_entries(id),
  voided_at     timestamptz, voided_by uuid, void_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index invoice_time_once on public.invoice_time (time_entry_id) where voided_at is null;

-- Totals ---------------------------------------------------------------------------------------------------
create or replace function ft.doc_totals(p_lines jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('subtotal', s, 'gst', g, 'total', s + g)
    from (select coalesce(sum(round((l->>'quantity')::numeric * (l->>'rate')::numeric, 2)), 0) as s,
                 round(coalesce(sum(round((l->>'quantity')::numeric * (l->>'rate')::numeric, 2)) filter (where (l->>'gst')::boolean), 0) * 0.10, 2) as g
            from jsonb_array_elements(p_lines) l) x;
$$;

create or replace view public.invoice_totals with (security_invoker = true) as
select i.id as invoice_id, i.company_id,
       coalesce(sum(round(l.quantity * l.rate, 2)), 0) as subtotal,
       round(coalesce(sum(round(l.quantity * l.rate, 2)) filter (where l.gst), 0) * 0.10, 2) as gst,
       coalesce(sum(round(l.quantity * l.rate, 2)), 0) + round(coalesce(sum(round(l.quantity * l.rate, 2)) filter (where l.gst), 0) * 0.10, 2) as total
  from public.invoices i left join public.invoice_lines l on l.invoice_id = i.id and l.voided_at is null
 group by i.id, i.company_id;
create view public.quote_totals with (security_invoker = true) as
select q.id as quote_id, q.company_id,
       coalesce(sum(round(l.quantity * l.rate, 2)), 0) as subtotal,
       round(coalesce(sum(round(l.quantity * l.rate, 2)) filter (where l.gst), 0) * 0.10, 2) as gst,
       coalesce(sum(round(l.quantity * l.rate, 2)), 0) + round(coalesce(sum(round(l.quantity * l.rate, 2)) filter (where l.gst), 0) * 0.10, 2) as total
  from public.quotes q left join public.quote_lines l on l.quote_id = q.id and l.voided_at is null
 group by q.id, q.company_id;

-- Guards ------------------------------------------------------------------------------------------------------
create or replace function ft.guard_commercial()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('ft.workflow', true), '') = 'on' then return new; end if;
  if tg_op = 'UPDATE' and old.locked_at is not null then
    raise exception 'This has been sent or issued and is locked. %', case when tg_table_name = 'quotes'
      then 'Open a revision (with a reason) to change it.' else 'Issue a credit note to correct it.' end using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' then
    if new.status::text <> 'draft' or new.locked_at is not null then
      raise exception 'New quotes and invoices start as drafts.' using errcode = 'P0001';
    end if;
    new.created_by := coalesce(ft.my_member_id(new.company_id), new.created_by);
    if tg_table_name = 'quotes' then new.quote_number := ft.next_doc_number(new.company_id, 'quote'); end if;
    if tg_table_name = 'invoices' then new.invoice_number := null; end if;
  elsif (to_jsonb(new) - array['title','scope','contact','site_id','client_id','rate_card_id','valid_until','terms','notes','client_po','updated_at','voided_at','voided_by','void_reason'])
     is distinct from (to_jsonb(old) - array['title','scope','contact','site_id','client_id','rate_card_id','valid_until','terms','notes','client_po','updated_at','voided_at','voided_by','void_reason']) then
    raise exception 'Status, numbers and totals change only through send, accept, issue and credit.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger guard before insert or update on public.quotes for each row execute function ft.guard_commercial();
create trigger guard before insert or update on public.invoices for each row execute function ft.guard_commercial();

create or replace function ft.guard_commercial_line()
returns trigger language plpgsql set search_path = '' as $$
declare v_locked timestamptz; v_company uuid;
begin
  if coalesce(current_setting('ft.workflow', true), '') = 'on' then return new; end if;
  if tg_table_name = 'quote_lines' then select locked_at, company_id into v_locked, v_company from public.quotes where id = new.quote_id;
  else select locked_at, company_id into v_locked, v_company from public.invoices where id = new.invoice_id; end if;
  if v_company is distinct from new.company_id then raise exception 'Wrong company.' using errcode = 'P0001'; end if;
  if v_locked is not null then raise exception 'Locked — it has been sent or issued.' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger guard before insert or update on public.quote_lines for each row execute function ft.guard_commercial_line();
create trigger guard before insert or update on public.invoice_lines for each row execute function ft.guard_commercial_line();

-- RLS ---------------------------------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['rate_cards','rate_items','quotes','quote_lines','quote_issues','invoices','invoice_lines','invoice_time'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (ft.can_see_prices(company_id))', t || '_read', t);
    if t not in ('quote_issues', 'invoice_time') then
      execute format('create policy %I on public.%I for insert to authenticated with check (ft.can_commercial(company_id))', t || '_insert', t);
      execute format('create policy %I on public.%I for update to authenticated using (ft.can_commercial(company_id)) with check (ft.can_commercial(company_id))', t || '_update', t);
    end if;
    execute format('create trigger touch before update on public.%I for each row execute function ft.touch_updated_at()', t);
    execute format('create trigger stamp_void before update on public.%I for each row execute function ft.stamp_void()', t);
    perform ft.track(format('public.%I', t)::regclass);
  end loop;
end $$;

-- Quote workflow ------------------------------------------------------------------------------------------------
create or replace function ft.quote_snapshot(p_quote uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'quote_number', q.quote_number, 'revision', q.revision, 'title', q.title, 'scope', q.scope, 'contact', q.contact,
    'valid_until', q.valid_until, 'terms', coalesce(q.terms, c.quote_terms), 'revision_reason', q.revision_reason,
    'company', jsonb_build_object('name', c.name, 'abn', c.abn, 'address', c.address, 'phone', c.phone, 'email', c.email),
    'client', jsonb_build_object('name', cl.name, 'address', cl.address, 'abn', cl.abn),
    'site', case when s.id is null then null else jsonb_build_object('name', s.name, 'address', s.address) end,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('description', l.description, 'quantity', l.quantity, 'unit', l.unit,
                                  'rate', l.rate, 'gst', l.gst, 'amount', round(l.quantity * l.rate, 2)) order by l.seq)
                         from public.quote_lines l where l.quote_id = q.id and l.voided_at is null), '[]'))
  from public.quotes q join public.companies c on c.id = q.company_id join public.clients cl on cl.id = q.client_id
  left join public.sites s on s.id = q.site_id where q.id = p_quote;
$$;

create or replace function public.send_quote(p_quote uuid, p_sent_to text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare q record; v_snap jsonb; v_id uuid;
begin
  select * into q from public.quotes where id = p_quote for update;
  if q is null or not ft.can_commercial(q.company_id) then raise exception 'Not allowed.'; end if;
  if q.status <> 'draft' then raise exception 'Only a draft quote can be sent.'; end if;
  if not exists (select 1 from public.quote_lines where quote_id = p_quote and voided_at is null) then raise exception 'Add at least one line.'; end if;
  perform ft.begin_workflow('Quote sent to ' || coalesce(nullif(trim(p_sent_to), ''), 'client'));
  v_snap := ft.quote_snapshot(p_quote);
  v_snap := v_snap || jsonb_build_object('totals', ft.doc_totals(v_snap->'lines'), 'sent_at', now());
  update public.quotes set status = 'sent', sent_at = now(), sent_to = nullif(trim(p_sent_to), ''), locked_at = now() where id = p_quote;
  insert into public.quote_issues (company_id, quote_id, revision, sent_to, snapshot, content_hash)
  values (q.company_id, p_quote, q.revision, nullif(trim(p_sent_to), ''), v_snap, encode(sha256(convert_to(v_snap::text, 'UTF8')), 'hex'))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.revise_quote(p_quote uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare q record;
begin
  select * into q from public.quotes where id = p_quote for update;
  if q is null or not ft.can_commercial(q.company_id) then raise exception 'Not allowed.'; end if;
  if q.status <> 'sent' then raise exception 'Only a sent quote can be revised.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for the revision.'; end if;
  perform ft.begin_workflow('Quote revision ' || (q.revision + 1) || ': ' || trim(p_reason));
  update public.quotes set status = 'draft', revision = q.revision + 1, revision_reason = trim(p_reason), locked_at = null, sent_at = null, sent_to = null
   where id = p_quote;
end $$;

create or replace function public.decide_quote(p_quote uuid, p_accept boolean, p_note text default null, p_client_po text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare q record; v_job uuid; l record;
begin
  select * into q from public.quotes where id = p_quote for update;
  if q is null or not ft.can_commercial(q.company_id) then raise exception 'Not allowed.'; end if;
  if q.status <> 'sent' then raise exception 'Only a sent quote can be accepted or declined.'; end if;
  if not p_accept then
    perform ft.begin_workflow('Quote declined' || coalesce(': ' || nullif(trim(p_note), ''), ''));
    update public.quotes set status = 'declined', decided_at = now(), decision_note = nullif(trim(p_note), '') where id = p_quote;
    return null;
  end if;
  perform ft.begin_workflow('Quote accepted' || coalesce(' — PO ' || nullif(trim(p_client_po), ''), ''));
  insert into public.jobs (company_id, client_id, site_id, client_po, title, scope, status)
  values (q.company_id, q.client_id, q.site_id, nullif(trim(p_client_po), ''), q.title, q.scope, 'scheduled')
  returning id into v_job;
  for l in select * from public.quote_lines where quote_id = p_quote and voided_at is null and method_code is not null and template is not null order by seq loop
    insert into public.job_pack_items (company_id, job_id, seq, method_code, template, scope, standard, procedure, acceptance)
    values (q.company_id, v_job, 0, l.method_code, l.template, coalesce(nullif(l.pack_scope, ''), l.description), l.standard, l.procedure, l.acceptance);
  end loop;
  update public.quotes set status = 'accepted', decided_at = now(), decision_note = nullif(trim(p_note), ''),
         client_po = nullif(trim(p_client_po), ''), job_id = v_job where id = p_quote;
  return v_job;
end $$;

-- Invoices ---------------------------------------------------------------------------------------------------------
-- Approved time on a job not yet invoiced, by technician / day / charge band.
create or replace function public.billable_time(p_job uuid)
returns table (member_id uuid, full_name text, day date, activity public.time_activity, band text, hours numeric, entry_ids uuid[])
language plpgsql stable security definer set search_path = '' as $$
declare v_company uuid; v_tz text; v_ord numeric;
begin
  select j.company_id, c.timezone, c.charge_ordinary_hours into v_company, v_tz, v_ord
    from public.jobs j join public.companies c on c.id = j.company_id where j.id = p_job;
  if v_company is null or not ft.can_see_prices(v_company) then raise exception 'Not allowed.'; end if;
  return query
  with e as (
    select t.*, (t.started_at at time zone v_tz)::date as d,
           extract(epoch from (t.ended_at - t.started_at)) / 3600.0 as h
      from public.time_entries t
     where t.job_id = p_job and t.voided_at is null and t.status = 'approved' and t.activity <> 'break' and t.ended_at is not null
       and not exists (select 1 from public.invoice_time it where it.time_entry_id = t.id and it.voided_at is null)
  ),
  ordered as (   -- running hours per person per day on this job, in time order
    select e.*, sum(e.h) over (partition by e.member_id, e.d order by e.started_at) as run
      from e
  ),
  typed as (
    select o.*, case when exists (select 1 from public.public_holidays h where h.company_id = v_company and h.day = o.d and h.voided_at is null) then 'holiday'
                     when extract(isodow from o.d) in (6, 7) then 'weekend' else 'weekday' end as dt
      from ordered o
  ),
  split as (   -- weekday: first N hours ordinary, the rest overtime (split within an entry if it crosses)
    select t.member_id, t.d, t.activity, t.id,
           case when t.dt <> 'weekday' then t.dt else 'ordinary' end as band,
           case when t.dt <> 'weekday' then t.h else greatest(0, least(t.run, v_ord) - (t.run - t.h)) end as hrs
      from typed t
    union all
    select t.member_id, t.d, t.activity, t.id, 'overtime', greatest(0, t.run - greatest(v_ord, t.run - t.h))
      from typed t where t.dt = 'weekday'
  )
  select s.member_id, m.full_name, s.d, s.activity, s.band, round(sum(s.hrs), 2), array_agg(distinct s.id)
    from split s join public.company_members m on m.id = s.member_id
   where s.hrs > 0
   group by s.member_id, m.full_name, s.d, s.activity, s.band
   order by s.d, m.full_name, s.activity, s.band;
end $$;

create or replace function public.create_invoice(p_job uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare j record; q record; v_inv uuid; v_seq int := 0; r record; v_card uuid; v_rate record; v_label text;
begin
  select * into j from public.jobs where id = p_job;
  if j is null or not ft.can_commercial(j.company_id) then raise exception 'Not allowed.'; end if;
  select * into q from public.quotes where job_id = p_job and status = 'accepted' and voided_at is null order by decided_at desc limit 1;
  v_card := coalesce(q.rate_card_id,
                     (select id from public.rate_cards where company_id = j.company_id and client_id = j.client_id and voided_at is null order by created_at desc limit 1),
                     (select id from public.rate_cards where company_id = j.company_id and client_id is null and voided_at is null limit 1));
  perform set_config('ft.change_reason', 'Invoice drafted from job ' || j.job_number, true);
  insert into public.invoices (company_id, job_id, quote_id, client_id, client_po, title)
  values (j.company_id, p_job, q.id, j.client_id, j.client_po, j.job_number || ' — ' || j.title) returning id into v_inv;

  -- Quoted fixed items (everything except hourly labour/travel, which comes from timesheets) — first invoice only
  if q.id is not null and not exists (
       select 1 from public.invoices i2 join public.invoice_lines l2 on l2.invoice_id = i2.id
        where i2.job_id = p_job and i2.id <> v_inv and i2.kind = 'invoice' and i2.voided_at is null and i2.status <> 'credited'
          and l2.source = 'quote' and l2.voided_at is null) then
    for r in select * from public.quote_lines where quote_id = q.id and voided_at is null
              and not (kind in ('labour', 'travel') and unit = 'hour') order by seq loop
      v_seq := v_seq + 1;
      insert into public.invoice_lines (company_id, invoice_id, seq, source, description, quantity, unit, rate, gst)
      values (j.company_id, v_inv, v_seq, 'quote', r.description, r.quantity, r.unit, r.rate, r.gst);
    end loop;
  end if;

  -- Approved time, charged by band
  for r in with bt as (select * from public.billable_time(p_job))
           select bt.band, bt.activity, sum(bt.hours) as hours,
                  (select array_agg(distinct x) from bt b2, unnest(b2.entry_ids) x where b2.band = bt.band and b2.activity = bt.activity) as ids,
                  string_agg(distinct bt.full_name, ', ') as who, min(bt.day) as d1, max(bt.day) as d2
             from bt group by bt.band, bt.activity order by bt.activity, bt.band loop
    select * into v_rate from public.rate_items i
     where i.rate_card_id = v_card and i.voided_at is null and i.unit = 'hour'
       and ((r.activity = 'travel' and i.kind = 'travel') or (i.kind = 'labour' and i.band = r.band and (r.activity <> 'travel' or not exists (
             select 1 from public.rate_items t where t.rate_card_id = v_card and t.kind = 'travel' and t.voided_at is null))))
     order by (i.kind = 'travel') desc limit 1;
    v_label := case r.activity when 'travel' then 'Travel' when 'reporting' then 'Reporting' when 'standby' then 'Standby' else 'Inspection' end
               || case when r.activity = 'travel' and v_rate.kind = 'travel' then '' else ' — ' || r.band end
               || ' (' || r.who || ', ' || to_char(r.d1, 'DD/MM') || case when r.d2 > r.d1 then '–' || to_char(r.d2, 'DD/MM') else '' end || ')';
    v_seq := v_seq + 1;
    insert into public.invoice_lines (company_id, invoice_id, seq, source, description, quantity, unit, rate, gst)
    values (j.company_id, v_inv, v_seq, 'time', v_label, r.hours, 'hour', coalesce(v_rate.rate, 0), coalesce(v_rate.gst, true));
    insert into public.invoice_time (company_id, invoice_id, time_entry_id) select j.company_id, v_inv, unnest(r.ids)
      on conflict (time_entry_id) where voided_at is null do nothing;
  end loop;

  -- Site changes to price (manager sets the rate)
  for r in select * from public.job_pack_items where job_id = p_job and voided_at is null and change_type in ('supplementary', 'added', 'technique_change')
            order by seq loop
    v_seq := v_seq + 1;
    insert into public.invoice_lines (company_id, invoice_id, seq, source, description, quantity, unit, rate, gst)
    values (j.company_id, v_inv, v_seq, 'site_change',
            case r.change_type when 'supplementary' then 'Supplementary ' when 'added' then 'Additional ' else 'Changed to ' end || r.method_code || ': ' || r.scope
              || ' (' || r.change_reason || ')', 1, 'lot', 0, true);
  end loop;
  return v_inv;
end $$;

-- Removing a time line from a draft releases its time for a later invoice.
create or replace function public.release_invoice_time(p_invoice uuid, p_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare i record; n int;
begin
  select * into i from public.invoices where id = p_invoice;
  if i is null or not ft.can_commercial(i.company_id) then raise exception 'Not allowed.'; end if;
  if i.status <> 'draft' then raise exception 'Only from a draft.'; end if;
  perform set_config('ft.change_reason', coalesce(nullif(trim(p_reason), ''), 'Time removed from draft invoice'), true);
  update public.invoice_time set voided_at = now(), void_reason = coalesce(nullif(trim(p_reason), ''), 'Removed from draft') where invoice_id = p_invoice and voided_at is null;
  get diagnostics n = row_count;
  update public.invoice_lines set voided_at = now(), void_reason = coalesce(nullif(trim(p_reason), ''), 'Removed from draft') where invoice_id = p_invoice and source = 'time' and voided_at is null;
  return n;
end $$;

create or replace function ft.invoice_snapshot(p_invoice uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'kind', i.kind, 'invoice_number', i.invoice_number, 'title', i.title, 'notes', i.notes, 'client_po', i.client_po,
    'issue_date', i.issue_date, 'due_date', i.due_date, 'payment_details', c.payment_details,
    'credit_for', (select jsonb_build_object('invoice_number', o.invoice_number, 'issue_date', o.issue_date) from public.invoices o where o.id = i.credit_for),
    'credit_reason', i.credit_reason,
    'job', (select jsonb_build_object('job_number', j.job_number, 'title', j.title) from public.jobs j where j.id = i.job_id),
    'quote', (select jsonb_build_object('quote_number', q.quote_number, 'revision', q.revision) from public.quotes q where q.id = i.quote_id),
    'company', jsonb_build_object('name', c.name, 'abn', c.abn, 'address', c.address, 'phone', c.phone, 'email', c.email),
    'client', jsonb_build_object('name', cl.name, 'address', cl.address, 'abn', cl.abn, 'billing_email', cl.billing_email),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('description', l.description, 'quantity', l.quantity, 'unit', l.unit,
                                  'rate', l.rate, 'gst', l.gst, 'amount', round(l.quantity * l.rate, 2)) order by l.seq)
                         from public.invoice_lines l where l.invoice_id = i.id and l.voided_at is null), '[]'))
  from public.invoices i join public.companies c on c.id = i.company_id join public.clients cl on cl.id = i.client_id
  where i.id = p_invoice;
$$;

create or replace function public.issue_invoice(p_invoice uuid, p_issued_to text)
returns text language plpgsql security definer set search_path = '' as $$
declare i record; v_no text; v_snap jsonb; v_days int;
begin
  select * into i from public.invoices where id = p_invoice for update;
  if i is null or not ft.can_commercial(i.company_id) then raise exception 'Not allowed.'; end if;
  if i.status <> 'draft' then raise exception 'Only a draft can be issued.'; end if;
  if not exists (select 1 from public.invoice_lines where invoice_id = p_invoice and voided_at is null) then raise exception 'Add at least one line.'; end if;
  if i.kind = 'invoice' and exists (select 1 from public.invoice_lines where invoice_id = p_invoice and voided_at is null and rate = 0 and source = 'site_change') then
    raise exception 'Price the site changes (or remove them) before issuing.';
  end if;
  select invoice_terms_days into v_days from public.companies where id = i.company_id;
  perform ft.begin_workflow(case when i.kind = 'credit' then 'Credit note issued' else 'Invoice issued' end || ' to ' || coalesce(nullif(trim(p_issued_to), ''), 'client'));
  v_no := ft.next_doc_number(i.company_id, case when i.kind = 'credit' then 'credit' else 'invoice' end);
  update public.invoices set invoice_number = v_no, status = 'issued', issue_date = (now() at time zone 'Australia/Perth')::date,
         due_date = case when i.kind = 'invoice' then (now() at time zone 'Australia/Perth')::date + v_days end,
         issued_at = now(), issued_to = nullif(trim(p_issued_to), ''), locked_at = now() where id = p_invoice;
  v_snap := ft.invoice_snapshot(p_invoice);
  v_snap := v_snap || jsonb_build_object('totals', ft.doc_totals(v_snap->'lines'), 'issued_at', now());
  update public.invoices set snapshot = v_snap, content_hash = encode(sha256(convert_to(v_snap::text, 'UTF8')), 'hex') where id = p_invoice;
  if i.kind = 'credit' then
    update public.invoices set status = 'credited' where id = i.credit_for;
    update public.invoice_time set voided_at = now(), void_reason = 'Credited by ' || v_no where invoice_id = i.credit_for and voided_at is null;
  end if;
  return v_no;
end $$;

create or replace function public.record_payment(p_invoice uuid, p_paid_on date, p_ref text)
returns void language plpgsql security definer set search_path = '' as $$
declare i record;
begin
  select * into i from public.invoices where id = p_invoice for update;
  if i is null or not ft.can_commercial(i.company_id) then raise exception 'Not allowed.'; end if;
  if i.status <> 'issued' or i.kind <> 'invoice' then raise exception 'Only an issued invoice can be marked paid.'; end if;
  perform ft.begin_workflow('Payment received' || coalesce(' — ' || nullif(trim(p_ref), ''), ''));
  update public.invoices set status = 'paid', paid_at = now(), paid_on = p_paid_on, payment_ref = nullif(trim(p_ref), '') where id = p_invoice;
end $$;

-- Credit note: a full reversal of an issued invoice (its time becomes billable again once issued).
create or replace function public.credit_invoice(p_invoice uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare i record; v_cn uuid;
begin
  select * into i from public.invoices where id = p_invoice for update;
  if i is null or not ft.can_commercial(i.company_id) then raise exception 'Not allowed.'; end if;
  if i.kind <> 'invoice' or i.status not in ('issued', 'paid') then raise exception 'Only an issued invoice can be credited.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason — it is printed on the credit note.'; end if;
  if exists (select 1 from public.invoices where credit_for = p_invoice and voided_at is null) then raise exception 'A credit note already exists for this invoice.'; end if;
  perform set_config('ft.change_reason', 'Credit note drafted: ' || trim(p_reason), true);
  insert into public.invoices (company_id, kind, job_id, quote_id, client_id, client_po, title)
  values (i.company_id, 'credit', i.job_id, i.quote_id, i.client_id, i.client_po, 'Credit for ' || i.invoice_number || ' — ' || i.title) returning id into v_cn;
  perform ft.begin_workflow('Credit note drafted: ' || trim(p_reason));
  update public.invoices set credit_for = p_invoice, credit_reason = trim(p_reason) where id = v_cn;
  insert into public.invoice_lines (company_id, invoice_id, seq, source, description, quantity, unit, rate, gst)
  select i.company_id, v_cn, l.seq, 'credit', l.description, -l.quantity, l.unit, l.rate, l.gst
    from public.invoice_lines l where l.invoice_id = p_invoice and l.voided_at is null;
  return v_cn;
end $$;

-- Lines: quantities may be negative only on credit notes.
alter table public.invoice_lines add constraint invoice_lines_qty check (source = 'credit' or quantity >= 0);
alter table public.invoice_lines add constraint invoice_lines_rate check (rate >= 0);

do $$
declare f text;
begin
  foreach f in array array['public.send_quote(uuid, text)', 'public.revise_quote(uuid, text)', 'public.decide_quote(uuid, boolean, text, text)',
    'public.billable_time(uuid)', 'public.create_invoice(uuid)', 'public.release_invoice_time(uuid, text)', 'public.issue_invoice(uuid, text)',
    'public.record_payment(uuid, date, text)', 'public.credit_invoice(uuid, text)'] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke execute on function %s from anon', f); end if;
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
