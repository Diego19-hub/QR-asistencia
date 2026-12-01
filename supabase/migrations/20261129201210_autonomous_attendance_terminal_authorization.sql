-- Reuse authorized_devices and its token hash store, while separating
-- autonomous terminals from devices bound to a human supervisor membership.
alter table public.authorized_devices
  add column device_type text not null default 'supervisor'
    check (device_type in ('supervisor', 'autonomous_terminal'));

alter table public.authorized_devices alter column membership_id drop not null;
alter table public.authorized_devices
  add constraint authorized_devices_identity_type_check check (
    (device_type = 'supervisor' and membership_id is not null)
    or (device_type = 'autonomous_terminal' and membership_id is null)
  );

-- Existing supervisor APIs continue to see/manage only their original device
-- type. Autonomous terminal rows are managed through the guarded RPCs below.
drop policy tenant_select on public.authorized_devices;
create policy authorized_devices_scoped_select on public.authorized_devices
  for select to authenticated
  using (device_type = 'supervisor' and private.has_company_permission(company_id, 'company.read'));

drop policy devices_insert on public.authorized_devices;
create policy devices_insert on public.authorized_devices
  for insert to authenticated
  with check (device_type = 'supervisor' and private.can_access_branch(company_id, branch_id, 'devices.manage'));

drop policy devices_update on public.authorized_devices;
create policy devices_update on public.authorized_devices
  for update to authenticated
  using (device_type = 'supervisor' and private.can_access_branch(company_id, branch_id, 'devices.manage'))
  with check (device_type = 'supervisor' and private.can_access_branch(company_id, branch_id, 'devices.manage'));

drop policy devices_delete on public.authorized_devices;
create policy devices_delete on public.authorized_devices
  for delete to authenticated
  using (device_type = 'supervisor' and private.can_access_branch(company_id, branch_id, 'devices.manage'));

create or replace function public.authorize_autonomous_attendance_terminal(
  p_company_id uuid, p_branch_id uuid, p_label text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := (select auth.uid());
  token_value text;
  terminal_id uuid;
  issued_at timestamptz := clock_timestamp();
  normalized_label text := trim(p_label);
begin
  if actor_id is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if normalized_label is null or length(normalized_label) not between 1 and 100 then
    raise exception 'invalid terminal label' using errcode = '22023';
  end if;
  if not private.has_company_permission(p_company_id, 'devices.manage')
     or not exists (
       select 1 from public.company_memberships m
       where m.company_id = p_company_id and m.user_id = actor_id and m.active
         and m.role in ('owner', 'admin')
     ) then
    raise exception 'terminal authorization denied' using errcode = '42501';
  end if;
  perform 1 from public.branches b
    where b.company_id = p_company_id and b.id = p_branch_id and b.active
    for key share;
  if not found then raise exception 'active branch not found' using errcode = 'P0002'; end if;

  -- The bearer secret is returned once; only its SHA-256 digest is persisted.
  token_value := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  insert into public.authorized_devices(company_id, branch_id, membership_id, label, device_type)
    values (p_company_id, p_branch_id, null, normalized_label, 'autonomous_terminal')
    returning id into terminal_id;
  insert into private.device_token_hashes(device_id, token_hash)
    values (terminal_id, extensions.digest(convert_to(token_value, 'UTF8'), 'sha256'));

  return jsonb_build_object(
    'id', terminal_id, 'companyId', p_company_id, 'branchId', p_branch_id,
    'label', normalized_label, 'active', true, 'createdAt', issued_at,
    'credential', token_value
  );
end;
$$;
revoke all on function public.authorize_autonomous_attendance_terminal(uuid, uuid, text) from public, anon, service_role;
grant execute on function public.authorize_autonomous_attendance_terminal(uuid, uuid, text) to authenticated;

create or replace function public.list_autonomous_attendance_terminals(p_company_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  if (select auth.uid()) is null
     or not private.has_company_permission(p_company_id, 'devices.manage')
     or not exists (
       select 1 from public.company_memberships m
       where m.company_id = p_company_id and m.user_id = (select auth.uid()) and m.active
         and m.role in ('owner', 'admin')
     ) then
    raise exception 'terminal administration denied' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id, 'branchId', d.branch_id, 'branchName', b.name, 'label', d.label,
    'active', d.active and d.revoked_at is null, 'createdAt', d.created_at, 'revokedAt', d.revoked_at
  ) order by d.created_at desc), '[]'::jsonb)
  into result
  from public.authorized_devices d
  join public.branches b on b.company_id = d.company_id and b.id = d.branch_id
  where d.company_id = p_company_id and d.device_type = 'autonomous_terminal';
  return result;
end;
$$;
revoke all on function public.list_autonomous_attendance_terminals(uuid) from public, anon, service_role;
grant execute on function public.list_autonomous_attendance_terminals(uuid) to authenticated;

create or replace function public.revoke_autonomous_attendance_terminal(p_company_id uuid, p_terminal_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare terminal public.authorized_devices%rowtype; changed_at timestamptz;
begin
  if (select auth.uid()) is null
     or not private.has_company_permission(p_company_id, 'devices.manage')
     or not exists (
       select 1 from public.company_memberships m
       where m.company_id = p_company_id and m.user_id = (select auth.uid()) and m.active
         and m.role in ('owner', 'admin')
     ) then
    raise exception 'terminal revocation denied' using errcode = '42501';
  end if;
  select * into terminal from public.authorized_devices d
    where d.company_id = p_company_id and d.id = p_terminal_id and d.device_type = 'autonomous_terminal'
    for update;
  if not found then raise exception 'terminal not found' using errcode = 'P0002'; end if;
  if terminal.active and terminal.revoked_at is null then
    changed_at := clock_timestamp();
    update public.authorized_devices set active = false, revoked_at = changed_at where id = terminal.id;
  else
    changed_at := terminal.revoked_at;
  end if;
  return jsonb_build_object('id', terminal.id, 'active', false, 'revokedAt', changed_at);
end;
$$;
revoke all on function public.revoke_autonomous_attendance_terminal(uuid, uuid) from public, anon, service_role;
grant execute on function public.revoke_autonomous_attendance_terminal(uuid, uuid) to authenticated;

select pg_catalog.pg_notify('pgrst', 'reload schema');
