-- Accounting export: issued invoices and credit notes as an import file for Xero or MYOB AccountRight.
-- The file is built in the browser from the issued copies (exactly what the client received). Fieldtrace records
-- which invoices went into each export, so the next one can take only those not yet exported, and the audit trail
-- shows who exported what. Each company sets its own account code and GST labels to match its accounting file.

alter table public.companies
  add column acct_format text not null default 'xero' check (acct_format in ('xero', 'myob')),
  add column acct_sales_account text check (length(acct_sales_account) <= 20),
  add column acct_tax_gst text check (length(acct_tax_gst) <= 40),
  add column acct_tax_free text check (length(acct_tax_free) <= 40);

create table public.accounting_exports (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  format       text not null check (format in ('xero', 'myob')),
  from_date    date, to_date date,
  invoice_ids  uuid[] not null,
  invoices     integer not null,
  total        numeric(14, 2) not null,
  exported_by  uuid references public.company_members(id),
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
alter table public.accounting_exports enable row level security;
create policy acct_exports_read on public.accounting_exports for select to authenticated using (ft.can_commercial(company_id));
create trigger touch before update on public.accounting_exports for each row execute function ft.touch_updated_at();
create trigger stamp_void before update on public.accounting_exports for each row execute function ft.stamp_void();
select ft.track('public.accounting_exports'::regclass);

-- Issued invoices and credit notes in a date range (by issue date), as issued, with whether each was exported before.
create or replace function public.accounting_invoices(p_company uuid, p_from date, p_to date, p_new_only boolean default true)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not ft.can_commercial(p_company) then raise exception 'You need access to quotes and invoices to export them.'; end if;
  if p_to < p_from then raise exception 'Check the dates.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'kind', i.kind, 'invoice_number', i.invoice_number, 'status', i.status, 'issue_date', i.issue_date, 'due_date', i.due_date,
      'snapshot', i.snapshot,
      'exported', (select max(e.created_at) from public.accounting_exports e where e.company_id = p_company and e.voided_at is null and i.id = any(e.invoice_ids)))
      order by i.issue_date, i.invoice_number), '[]')
    from public.invoices i
   where i.company_id = p_company and i.voided_at is null and i.status in ('issued', 'paid', 'credited') and i.snapshot is not null
     and i.issue_date between p_from and p_to
     and (not p_new_only or not exists (select 1 from public.accounting_exports e where e.company_id = p_company and e.voided_at is null and i.id = any(e.invoice_ids))));
end $$;

create or replace function public.record_accounting_export(p_company uuid, p_format text, p_from date, p_to date, p_ids uuid[], p_total numeric)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_n int;
begin
  if not ft.can_commercial(p_company) then raise exception 'Not allowed.'; end if;
  select count(*) into v_n from public.invoices where id = any(p_ids) and company_id = p_company and status in ('issued', 'paid', 'credited');
  if v_n = 0 or v_n <> cardinality(p_ids) then raise exception 'Only this company''s issued invoices can be exported.'; end if;
  perform set_config('ft.change_reason', format('Exported %s invoice%s to %s', v_n, case when v_n = 1 then '' else 's' end, case p_format when 'xero' then 'Xero' else 'MYOB' end), true);
  insert into public.accounting_exports (company_id, format, from_date, to_date, invoice_ids, invoices, total, exported_by)
  values (p_company, p_format, p_from, p_to, p_ids, v_n, p_total, ft.my_member_id(p_company)) returning id into v_id;
  return v_id;
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.accounting_invoices(uuid, date, date, boolean)', 'public.record_accounting_export(uuid, text, date, date, uuid[], numeric)'] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke execute on function %s from anon', f); end if;
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
