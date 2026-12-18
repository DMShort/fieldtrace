-- Company setting: client links on or off. Off means the company's documents can't be viewed from outside at all:
-- no new links, and existing links stop working at once (they work again only if it's turned back on and they
-- haven't expired or been withdrawn). Clients then get documents as PDFs attached to the company's own email.
-- Changing it is an admin edit to the company, so it's in the audit trail like any other.
alter table public.companies add column client_links boolean not null default true;

create or replace function public.create_document_link(p_kind text, p_id uuid, p_days integer default 30)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_co uuid; v_token text; v_id uuid; v_exp timestamptz; v_label text;
begin
  if p_days is null or p_days < 1 or p_days > 90 then raise exception 'Links can last from 1 to 90 days.'; end if;
  if p_kind = 'report' then
    select i.company_id, r.report_number || ' Rev ' || i.revision into v_co, v_label
      from public.report_issues i join public.reports r on r.id = i.report_id where i.id = p_id and i.voided_at is null;
  elsif p_kind = 'quote' then
    select i.company_id, q.quote_number || case when i.revision > 0 then ' Rev ' || i.revision else '' end into v_co, v_label
      from public.quote_issues i join public.quotes q on q.id = i.quote_id where i.id = p_id and i.voided_at is null;
  elsif p_kind = 'invoice' then
    select company_id, invoice_number into v_co, v_label from public.invoices
     where id = p_id and voided_at is null and status <> 'draft' and snapshot is not null;
  else raise exception 'Unknown document type.';
  end if;
  if v_co is null then raise exception 'Only issued documents can be sent.'; end if;
  if not (select client_links from public.companies where id = v_co) then
    raise exception 'Client links are turned off for your company. Print or save the document as a PDF and attach it to your own email.';
  end if;
  if not ft.can_share(v_co, p_kind) then
    raise exception '%', case when p_kind = 'report' then 'You need permission to issue reports to send them.' else 'You need access to quotes and invoices to send them.' end;
  end if;
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_exp := now() + make_interval(days => p_days);
  perform set_config('ft.change_reason', 'Client link created for ' || v_label, true);
  insert into public.document_links (company_id, kind, report_issue_id, quote_issue_id, invoice_id, token_hash, expires_at, created_by)
  values (v_co, p_kind, case when p_kind = 'report' then p_id end, case when p_kind = 'quote' then p_id end, case when p_kind = 'invoice' then p_id end,
          encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_exp, ft.my_member_id(v_co))
  returning id into v_id;
  return jsonb_build_object('link_id', v_id, 'token', v_token, 'expires_at', v_exp, 'label', v_label,
                            'company', (select name from public.companies where id = v_co));
end $$;

create or replace function ft.link_by_token(p_token text)
returns public.document_links language plpgsql stable security definer set search_path = '' as $$
declare l public.document_links;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'This link isn''t valid.' using errcode = 'P0002'; end if;
  select * into l from public.document_links where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if l.id is null then raise exception 'This link isn''t valid.' using errcode = 'P0002'; end if;
  if l.revoked_at is not null or l.voided_at is not null then raise exception 'This link has been withdrawn. Ask the sender for a new one.' using errcode = 'P0002'; end if;
  if not (select client_links from public.companies where id = l.company_id) then raise exception 'This link has been withdrawn. Ask the sender for a copy.' using errcode = 'P0002'; end if;
  if l.expires_at < now() then raise exception 'This link has expired. Ask the sender for a new one.' using errcode = 'P0002'; end if;
  return l;
end $$;
