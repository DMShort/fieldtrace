-- Sending issued documents to clients: a private link (random token, stored only as a hash) to the issued copy of a
-- report, quote or invoice, optionally emailed. Links expire, can be withdrawn, and every opening is counted.
-- The recipient sees exactly what was issued, with a check that it's unchanged; never drafts or later edits.

create table public.document_links (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id),
  kind            text not null check (kind in ('report', 'quote', 'invoice')),
  report_issue_id uuid references public.report_issues(id),
  quote_issue_id  uuid references public.quote_issues(id),
  invoice_id      uuid references public.invoices(id),
  token_hash      text not null unique,
  expires_at      timestamptz not null,
  revoked_at      timestamptz, revoked_by uuid references public.company_members(id), revoke_reason text,
  created_by      uuid references public.company_members(id),
  views           integer not null default 0,
  first_viewed_at timestamptz, last_viewed_at timestamptz,
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check ((kind = 'report') = (report_issue_id is not null) and (kind = 'quote') = (quote_issue_id is not null) and (kind = 'invoice') = (invoice_id is not null))
);
create index on public.document_links (report_issue_id);
create index on public.document_links (quote_issue_id);
create index on public.document_links (invoice_id);

create table public.document_sends (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id),
  link_id     uuid not null references public.document_links(id),
  to_emails   text[] not null,
  cc_emails   text[] not null default '{}',
  subject     text not null,
  message     text,
  status      text not null check (status in ('sent', 'failed')),
  provider_ref text, error text,
  sent_by     uuid references public.company_members(id),
  voided_at timestamptz, voided_by uuid, void_reason text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.document_sends (link_id);

alter table public.document_links enable row level security;
alter table public.document_sends enable row level security;
-- Who can see the sharing history: whoever could share that kind of document.
create or replace function ft.can_share(p_company uuid, p_kind text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when p_kind = 'report'
    then exists (select 1 from public.company_members m where m.company_id = p_company and m.user_id = auth.uid() and m.active and (m.can_issue_reports or 'admin' = any(m.roles)))
    else ft.can_commercial(p_company) end;
$$;
create policy links_read on public.document_links for select to authenticated using (ft.can_share(company_id, kind));
create policy sends_read on public.document_sends for select to authenticated
  using (exists (select 1 from public.document_links l where l.id = link_id and ft.can_share(l.company_id, l.kind)));

do $$
declare t text;
begin
  foreach t in array array['document_links', 'document_sends'] loop
    execute format('create trigger touch before update on public.%I for each row execute function ft.touch_updated_at()', t);
    perform ft.track(format('public.%I', t)::regclass);
  end loop;
end $$;

-- Create a link -----------------------------------------------------------------------------------------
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

create or replace function public.revoke_document_link(p_link uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare l record;
begin
  select * into l from public.document_links where id = p_link;
  if l is null or not ft.can_share(l.company_id, l.kind) then raise exception 'Not allowed.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for withdrawing the link.'; end if;
  if l.revoked_at is not null then return; end if;
  perform set_config('ft.change_reason', 'Client link withdrawn: ' || trim(p_reason), true);
  update public.document_links set revoked_at = now(), revoked_by = ft.my_member_id(l.company_id), revoke_reason = trim(p_reason) where id = p_link;
end $$;

create or replace function public.record_document_send(p_link uuid, p_to text[], p_cc text[], p_subject text, p_message text, p_status text, p_ref text, p_error text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare l record; v_id uuid;
begin
  select * into l from public.document_links where id = p_link;
  if l is null or not ft.can_share(l.company_id, l.kind) then raise exception 'Not allowed.'; end if;
  if coalesce(array_length(p_to, 1), 0) = 0 or exists (select 1 from unnest(p_to || coalesce(p_cc, '{}')) e where e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'Check the email addresses.';
  end if;
  perform set_config('ft.change_reason', case when p_status = 'sent' then 'Emailed to ' else 'Email failed to ' end || array_to_string(p_to, ', '), true);
  insert into public.document_sends (company_id, link_id, to_emails, cc_emails, subject, message, status, provider_ref, error, sent_by)
  values (l.company_id, p_link, p_to, coalesce(p_cc, '{}'), left(p_subject, 300), left(p_message, 4000), p_status, p_ref, left(p_error, 500), ft.my_member_id(l.company_id))
  returning id into v_id;
  return v_id;
end $$;

-- The recipient's side (no sign-in) ------------------------------------------------------------------------
create or replace function ft.link_by_token(p_token text)
returns public.document_links language plpgsql stable security definer set search_path = '' as $$
declare l public.document_links;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'This link isn''t valid.' using errcode = 'P0002'; end if;
  select * into l from public.document_links where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if l.id is null then raise exception 'This link isn''t valid.' using errcode = 'P0002'; end if;
  if l.revoked_at is not null or l.voided_at is not null then raise exception 'This link has been withdrawn. Ask the sender for a new one.' using errcode = 'P0002'; end if;
  if l.expires_at < now() then raise exception 'This link has expired. Ask the sender for a new one.' using errcode = 'P0002'; end if;
  return l;
end $$;

create or replace function public.open_shared_document(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare l public.document_links; v jsonb; v_rep uuid; v_rev int;
begin
  l := ft.link_by_token(p_token);
  if l.kind = 'report' then
    select jsonb_build_object('snapshot', i.snapshot, 'content_hash', i.content_hash, 'issued_at', i.issued_at, 'revision', i.revision,
             'verified', encode(sha256(convert_to(i.snapshot::text, 'UTF8')), 'hex') = i.content_hash, 'voided', i.voided_at is not null), i.report_id, i.revision
      into v, v_rep, v_rev from public.report_issues i where i.id = l.report_issue_id;
    v := v || jsonb_build_object('newer_revision', (select max(revision) from public.report_issues where report_id = v_rep and voided_at is null and revision > v_rev));
  elsif l.kind = 'quote' then
    select jsonb_build_object('snapshot', i.snapshot, 'content_hash', i.content_hash, 'issued_at', i.sent_at, 'verified', encode(sha256(convert_to(i.snapshot::text, 'UTF8')), 'hex') = i.content_hash,
             'revision', i.revision, 'voided', i.voided_at is not null,
             'newer_revision', (select max(x.revision) from public.quote_issues x where x.quote_id = i.quote_id and x.voided_at is null and x.revision > i.revision))
      into v from public.quote_issues i where i.id = l.quote_issue_id;
  else
    select jsonb_build_object('snapshot', snapshot, 'content_hash', content_hash, 'issued_at', issued_at, 'verified', encode(sha256(convert_to(snapshot::text, 'UTF8')), 'hex') = content_hash,
             'voided', voided_at is not null, 'paid', status = 'paid', 'credited', status = 'credited')
      into v from public.invoices where id = l.invoice_id;
  end if;
  perform set_config('ft.change_reason', 'Opened by recipient', true);
  update public.document_links set views = views + 1, first_viewed_at = coalesce(first_viewed_at, now()), last_viewed_at = now() where id = l.id;
  return v || jsonb_build_object('kind', l.kind, 'expires_at', l.expires_at);
end $$;

-- Files (logo, accreditation mark, report photos) may be fetched only if the shared document refers to them.
create or replace function public.shared_document_file_ok(p_token text, p_path text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare l public.document_links; s jsonb;
begin
  l := ft.link_by_token(p_token);
  if p_path is null or p_path like '%..%' or p_path not like l.company_id || '/%' then return false; end if;
  s := case l.kind when 'report' then (select snapshot from public.report_issues where id = l.report_issue_id)
                   when 'quote' then (select snapshot from public.quote_issues where id = l.quote_issue_id)
                   else (select snapshot from public.invoices where id = l.invoice_id) end;
  return position(to_jsonb(p_path)::text in s::text) > 0;
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.create_document_link(text, uuid, integer)', 'public.revoke_document_link(uuid, text)',
                           'public.record_document_send(uuid, text[], text[], text, text, text, text, text)'] loop
    execute format('revoke execute on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke execute on function %s from anon', f); end if;
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.open_shared_document(text)', 'public.shared_document_file_ok(text, text)'] loop
    execute format('revoke execute on function %s from public', f);
    execute format('grant execute on function %s to authenticated', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('grant execute on function %s to anon', f); end if;
  end loop;
  revoke execute on function ft.link_by_token(text) from public;
  revoke execute on function ft.can_share(uuid, text) from public;
  grant execute on function ft.can_share(uuid, text) to authenticated;
end $$;
