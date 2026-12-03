-- Retires Admin as an operational role without rewriting invitation/audit history.
-- The enum value is retained only because accepted/revoked legacy invitations
-- still store it; no membership or pending invitation may use it.
begin;

do $$
declare
  admin_memberships bigint;
  pending_admin_invitations bigint;
begin
  select count(*) into admin_memberships
  from public.company_memberships
  where role::text = 'admin';

  select count(*) into pending_admin_invitations
  from public.company_user_invitations
  where role::text = 'admin' and status = 'pending';

  if admin_memberships > 0 or pending_admin_invitations > 0 then
    raise exception 'QR-050.2 requires zero Admin memberships and zero pending Admin invitations (memberships %, pending invitations %)',
      admin_memberships, pending_admin_invitations
      using errcode = '55000';
  end if;
end;
$$;

alter table public.company_memberships
  add constraint company_memberships_no_operational_admin
  check (role::text <> 'admin');

alter table public.company_user_invitations
  add constraint company_invitations_no_pending_admin
  check (role::text <> 'admin' or status <> 'pending');

-- Removes every effective permission granted by the retired role. Owner and
-- Supervisor mappings remain untouched. Historical invitation rows remain.
delete from public.role_permissions where role::text = 'admin';

comment on type public.company_role is
  'Operational roles: owner, supervisor, employee. The admin enum label is retained only for historical company_user_invitations rows and cannot be assigned to memberships or pending invitations.';

commit;
