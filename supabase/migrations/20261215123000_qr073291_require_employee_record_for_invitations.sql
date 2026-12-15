-- Employee invitations must carry the exact company expediente that will be
-- linked when the recipient accepts by email or WhatsApp. Historical pending
-- invitations without an expediente may be revoked or expired, but cannot be
-- accepted into an unlinked Employee membership.
create or replace function private.require_employee_expediente_for_invitation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.role = 'employee' and new.employee_id is null then
    if tg_op = 'INSERT' then
      raise exception 'employee invitation requires a company expediente'
        using errcode = '23503';
    elsif new.role is distinct from old.role
      or new.employee_id is distinct from old.employee_id
      or (new.status = 'accepted' and old.status is distinct from new.status)
      or (new.share_token_hash is not null and old.share_token_hash is distinct from new.share_token_hash) then
      raise exception 'employee invitation requires a company expediente'
        using errcode = '23503';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.require_employee_expediente_for_invitation() from public, anon, authenticated, service_role;

create trigger company_user_invitations_employee_expediente_guard
  before insert or update of role, employee_id, status, share_token_hash
  on public.company_user_invitations
  for each row
  execute function private.require_employee_expediente_for_invitation();

-- Do not deliver a legacy Employee invitation that cannot be accepted into a
-- linked account. Supervisor invitations remain independent of employee files.
create or replace function public.get_company_user_invitation_for_delivery(p_company_id uuid,p_invitation_id uuid)
returns table(id uuid,email text,role public.company_role)
language plpgsql stable security definer set search_path = '' as $$
declare actor_role public.company_role;
begin
  select m.role into actor_role from public.company_memberships m where m.company_id=p_company_id
    and m.user_id=(select auth.uid()) and m.active;
  if actor_role is null
    or actor_role not in ('owner','admin')
    or private.has_company_permission(p_company_id,'company.manage') is distinct from true then
    raise exception 'company access denied' using errcode='42501';
  end if;
  return query select i.id,i.email,i.role from public.company_user_invitations i
    where i.company_id=p_company_id and i.id=p_invitation_id and i.status='pending' and i.expires_at>now()
      and (i.role<>'admin' or actor_role='owner')
      and (i.role<>'employee' or i.employee_id is not null);
end $$;
