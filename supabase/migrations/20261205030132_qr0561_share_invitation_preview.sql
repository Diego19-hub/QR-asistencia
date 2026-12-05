-- Publicly preview only the company and assignable role attached to a bearer
-- share link. The one-time token is not consumed; final acceptance still uses
-- the authenticated, verified-email RPC.
create or replace function public.preview_company_user_share_invitation(p_token_hash text)
returns table(company_name text, invitation_role text, expires_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return;
  end if;

  return query
    select c.name, i.role::text, i.expires_at
      from public.company_user_invitations i
      join public.companies c on c.id = i.company_id
     where i.share_token_hash = p_token_hash
       and i.status = 'pending'
       and i.expires_at > now()
       and i.role in ('employee', 'supervisor');
end;
$$;

revoke all on function public.preview_company_user_share_invitation(text) from public, anon, authenticated;
grant execute on function public.preview_company_user_share_invitation(text) to anon, authenticated;
