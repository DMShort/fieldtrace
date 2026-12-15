-- Invite emails. A manager adds a person, then Fieldtrace emails them a link to set a password.
-- mark_invited() runs as the manager (permission check + audit trail); the invite-member edge
-- function then sends the Supabase invite email. The member row links to the new account on
-- first sign-in (claim_invites), as before.

alter table public.company_members
  add column invited_at timestamptz,
  add column invite_count integer not null default 0;

create or replace function public.mark_invited(p_member uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  select * into m from public.company_members where id = p_member;
  if m is null or not ft.has_role(m.company_id, '{admin,manager}') then raise exception 'Managers only.'; end if;
  if not m.active then raise exception '% is inactive — reactivate them first.', m.full_name; end if;
  if m.user_id is not null then raise exception '% has already signed in.', m.full_name; end if;
  if m.invite_count >= 10 then raise exception 'Too many invites sent to % — check the email address.', m.full_name; end if;
  perform set_config('ft.change_reason', case when m.invited_at is null then 'Invite email sent' else 'Invite email re-sent' end, true);
  update public.company_members set invited_at = now(), invite_count = m.invite_count + 1 where id = p_member;
  return m.invite_email;
end $$;
revoke execute on function public.mark_invited(uuid) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke execute on function public.mark_invited(uuid) from anon'; end if;
end $$;
grant execute on function public.mark_invited(uuid) to authenticated;
