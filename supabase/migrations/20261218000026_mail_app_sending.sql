-- Emails to clients are written in the sender's own mail app (mailto), never sent by Fieldtrace.
-- Fieldtrace only stores the issued copy and the link; it records that an email was drafted, to whom.
alter table public.document_sends drop constraint document_sends_status_check;
alter table public.document_sends add constraint document_sends_status_check check (status in ('sent', 'failed', 'drafted'));

create or replace function public.record_document_send(p_link uuid, p_to text[], p_cc text[], p_subject text, p_message text, p_status text, p_ref text, p_error text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare l record; v_id uuid;
begin
  select * into l from public.document_links where id = p_link;
  if l is null or not ft.can_share(l.company_id, l.kind) then raise exception 'Not allowed.'; end if;
  if coalesce(array_length(p_to, 1), 0) = 0 or exists (select 1 from unnest(p_to || coalesce(p_cc, '{}')) e where e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'Check the email addresses.';
  end if;
  perform set_config('ft.change_reason', case p_status when 'sent' then 'Emailed to ' when 'drafted' then 'Email drafted in mail app to ' else 'Email failed to ' end || array_to_string(p_to, ', '), true);
  insert into public.document_sends (company_id, link_id, to_emails, cc_emails, subject, message, status, provider_ref, error, sent_by)
  values (l.company_id, p_link, p_to, coalesce(p_cc, '{}'), left(p_subject, 300), left(p_message, 4000), p_status, p_ref, left(p_error, 500), ft.my_member_id(l.company_id))
  returning id into v_id;
  return v_id;
end $$;
