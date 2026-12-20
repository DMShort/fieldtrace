-- Windows app: there is no email, so a manager issues a set-password link for
-- someone who has forgotten theirs. Every link issued is recorded on the
-- person's record (and so in the audit trail): a manager could otherwise sign
-- in as someone else without trace.

alter table public.company_members
  add column if not exists password_link_at timestamptz,
  add column if not exists password_link_count int not null default 0;

-- Returns the email of the person's sign-in. Only on the Windows app, only
-- managers, and only an admin can issue one for an admin.
create or replace function public.local_password_link(p_member uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare m record; v_email text;
begin
  if coalesce((select mode from public.deployment limit 1), '') <> 'local' then
    raise exception 'Set-password links are only for the Windows app. Use "Forgot password?" on the sign-in page.';
  end if;
  select * into m from public.company_members where id = p_member;
  if m is null or not ft.has_role(m.company_id, '{admin,manager}') then raise exception 'Managers only.'; end if;
  if not m.active then raise exception '% is inactive — reactivate them first.', m.full_name; end if;
  if m.user_id is null then raise exception '% hasn''t signed in yet — send them an invite instead.', m.full_name; end if;
  if 'admin' = any(m.roles) and not ft.has_role(m.company_id, '{admin}') then raise exception 'Only an admin can reset an admin''s password.'; end if;
  select email into v_email from auth.users where id = m.user_id;
  perform set_config('ft.change_reason', 'Set-password link issued by ' ||
    coalesce((select full_name from public.company_members where id = ft.my_member_id(m.company_id)), 'a manager'), true);
  update public.company_members set password_link_at = now(), password_link_count = m.password_link_count + 1 where id = p_member;
  return v_email;
end $$;
revoke all on function public.local_password_link(uuid) from public, anon;
grant execute on function public.local_password_link(uuid) to authenticated;
