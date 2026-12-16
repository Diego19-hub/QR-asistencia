-- QR-076.2.2: employees set their own PIN after Owner authorization and QR proof.
begin;

alter table private.employee_pin_credentials
  add column setup_method text not null default 'administrative_legacy'
    check (setup_method in ('administrative_legacy', 'employee_present'));

create table private.employee_pin_setup_authorizations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  employee_id uuid not null,
  branch_id uuid not null,
  authorized_device_id uuid not null references public.authorized_devices(id) on delete restrict,
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  setup_mode text not null check (setup_mode in ('initial', 'change', 'reset')),
  reset_reason text,
  authorization_hash bytea not null,
  created_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  consumed_request_id uuid,
  result jsonb,
  revoked_at timestamptz,
  foreign key (company_id, employee_id) references public.employees(company_id, id) on delete restrict,
  foreign key (company_id, branch_id) references public.branches(company_id, id) on delete restrict,
  check (expires_at > created_at),
  check ((consumed_at is null) = (consumed_request_id is null)),
  check ((consumed_at is null) = (result is null)),
  check ((setup_mode = 'reset' and length(trim(coalesce(reset_reason,''))) between 8 and 300)
      or (setup_mode <> 'reset' and reset_reason is null)),
  unique (company_id, authorization_hash)
);
alter table private.employee_pin_setup_authorizations enable row level security;
revoke all on private.employee_pin_setup_authorizations from public, anon, authenticated, service_role;
create unique index employee_pin_setup_one_pending_per_employee
  on private.employee_pin_setup_authorizations(company_id, employee_id)
  where consumed_at is null and revoked_at is null;

create or replace function public.get_employee_credential_status(p_company_id uuid, p_employee_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare employee_active boolean; qr private.employee_qr_tokens%rowtype; pin_method text;
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode='42501'; end if;
  if not private.has_company_permission(p_company_id, 'employees.manage') then
    raise exception 'permission denied' using errcode='42501';
  end if;
  if not exists(select 1 from public.company_memberships m where m.company_id=p_company_id
      and m.user_id=(select auth.uid()) and m.active and m.role in ('owner','admin')) then
    raise exception 'admin role required' using errcode='42501';
  end if;
  select e.active into employee_active from public.employees e
   where e.company_id=p_company_id and e.id=p_employee_id;
  if not found then raise exception 'employee not found' using errcode='P0002'; end if;
  select q.* into qr from private.employee_qr_tokens q where q.employee_id=p_employee_id;
  select p.setup_method into pin_method from private.employee_pin_credentials p
    where p.company_id=p_company_id and p.employee_id=p_employee_id;
  return jsonb_build_object(
    'employeeActive', employee_active,
    'qrStatus', case when qr.employee_id is null then 'not_issued'
      when qr.revoked_at is null then 'active' else 'revoked' end,
    'issuedAt', qr.issued_at,
    'revokedAt', qr.revoked_at,
    'pinConfigured', pin_method is not null,
    'pinSetupMethod', pin_method
  );
end $$;

create function public.authorize_employee_pin_setup(
  p_company_id uuid, p_employee_qr_token text, p_device_token text,
  p_setup_mode text, p_reset_reason text, p_authorization_hash_hex text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid()); device record; employee public.employees%rowtype;
  has_pin boolean; authorization_id uuid; expires_at_value timestamptz;
begin
  if actor is null then raise exception 'authentication required' using errcode='42501'; end if;
  if p_setup_mode not in ('initial','change','reset')
     or p_authorization_hash_hex !~ '^[0-9a-f]{64}$'
     or p_employee_qr_token !~ '^[A-Za-z0-9_-]{40,60}$' then
    raise exception 'invalid PIN setup request' using errcode='22023';
  end if;
  if p_setup_mode='reset' and length(trim(coalesce(p_reset_reason,''))) not between 8 and 300 then
    raise exception 'reset reason required' using errcode='22023';
  elsif p_setup_mode<>'reset' and p_reset_reason is not null then
    raise exception 'unexpected reset reason' using errcode='22023';
  end if;
  if not private.has_company_permission(p_company_id,'employees.manage') then
    raise exception 'permission denied' using errcode='42501';
  end if;
  select sd.device_id,sd.branch_id,sd.membership_id into device
    from private.scanner_device(p_company_id,p_device_token) sd
    join public.company_memberships m on m.company_id=p_company_id and m.id=sd.membership_id
    where m.user_id=actor and m.active and m.role='owner'
    limit 1;
  if device.device_id is null then raise exception 'authorized Owner scanner required' using errcode='42501'; end if;
  select e.* into employee from public.employees e
    join private.employee_qr_tokens q on q.employee_id=e.id
    where e.company_id=p_company_id and e.branch_id=device.branch_id and e.active
      and q.revoked_at is null
      and q.token_hash=extensions.digest(convert_to(p_employee_qr_token,'UTF8'),'sha256')
    for update of e;
  if not found then raise exception 'employee QR unavailable in this authorized branch' using errcode='P0002'; end if;
  select exists(select 1 from private.employee_pin_credentials p
    where p.company_id=p_company_id and p.employee_id=employee.id) into has_pin;
  if (p_setup_mode='initial' and has_pin) or (p_setup_mode in ('change','reset') and not has_pin) then
    raise exception 'PIN setup mode conflicts with current credential state' using errcode='23514';
  end if;
  update private.employee_pin_setup_authorizations set revoked_at=statement_timestamp()
   where company_id=p_company_id and employee_id=employee.id and consumed_at is null and revoked_at is null;
  expires_at_value:=statement_timestamp()+interval '5 minutes';
  insert into private.employee_pin_setup_authorizations(
    company_id,employee_id,branch_id,authorized_device_id,owner_user_id,setup_mode,reset_reason,
    authorization_hash,expires_at
  ) values (
    p_company_id,employee.id,device.branch_id,device.device_id,actor,p_setup_mode,
    case when p_setup_mode='reset' then trim(p_reset_reason) else null end,
    decode(p_authorization_hash_hex,'hex'),expires_at_value
  ) returning id into authorization_id;
  insert into public.audit_log(company_id,actor_user_id,action,entity_table,entity_id,after_data)
    values(p_company_id,actor,case when p_setup_mode='reset' then 'EMPLOYEE_PIN_RESET_AUTHORIZED' else 'EMPLOYEE_PIN_SETUP_AUTHORIZED' end,
      'employees',employee.id,jsonb_build_object('authorizationId',authorization_id,'mode',p_setup_mode,
        'branchId',device.branch_id,'deviceId',device.device_id,'expiresAt',expires_at_value,
        'reason',case when p_setup_mode='reset' then trim(p_reset_reason) else null end));
  return jsonb_build_object('authorizationId',authorization_id,'employeeName',trim(concat_ws(' ',employee.first_name,employee.last_name)),
    'mode',p_setup_mode,'expiresAt',expires_at_value);
end
$$;

create function public.complete_employee_pin_setup(
  p_company_id uuid, p_employee_qr_token text, p_device_token text,
  p_authorization_token text, p_current_pin text, p_new_pin text, p_request_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid()); device record; authz private.employee_pin_setup_authorizations%rowtype;
  employee public.employees%rowtype; pin_result jsonb; has_pin boolean; result_value jsonb; now_at timestamptz:=statement_timestamp();
begin
  if actor is null then raise exception 'authentication required' using errcode='42501'; end if;
  if p_request_id is null or p_authorization_token !~ '^[A-Za-z0-9_-]{43}$'
     or p_employee_qr_token !~ '^[A-Za-z0-9_-]{40,60}$'
     or p_new_pin !~ '^[0-9]{6,12}$' then
    raise exception 'invalid PIN setup request' using errcode='22023';
  end if;
  select sd.device_id,sd.branch_id,sd.membership_id into device
    from private.scanner_device(p_company_id,p_device_token) sd
    join public.company_memberships m on m.company_id=p_company_id and m.id=sd.membership_id
    where m.user_id=actor and m.active and m.role='owner'
    limit 1;
  if device.device_id is null or not private.has_company_permission(p_company_id,'employees.manage') then
    raise exception 'authorized Owner scanner required' using errcode='42501';
  end if;
  select a.* into authz from private.employee_pin_setup_authorizations a
    where a.company_id=p_company_id
      and a.authorization_hash=extensions.digest(convert_to(p_authorization_token,'UTF8'),'sha256')
    for update;
  if not found then raise exception 'PIN setup authorization unavailable' using errcode='42501'; end if;
  if authz.consumed_at is not null then
    if authz.consumed_request_id=p_request_id then return authz.result; end if;
    raise exception 'PIN setup authorization already consumed' using errcode='23505';
  end if;
  if authz.revoked_at is not null or authz.expires_at<=now_at or authz.owner_user_id<>actor
     or authz.authorized_device_id<>device.device_id or authz.branch_id<>device.branch_id then
    raise exception 'PIN setup authorization expired or context changed' using errcode='42501';
  end if;
  select e.* into employee from public.employees e
    join private.employee_qr_tokens q on q.employee_id=e.id
    where e.company_id=p_company_id and e.id=authz.employee_id and e.branch_id=authz.branch_id and e.active
      and q.revoked_at is null
      and q.token_hash=extensions.digest(convert_to(p_employee_qr_token,'UTF8'),'sha256')
    for update of e;
  if not found then raise exception 'employee QR does not match setup authorization' using errcode='42501'; end if;
  select exists(select 1 from private.employee_pin_credentials p
    where p.company_id=p_company_id and p.employee_id=employee.id) into has_pin;
  if (authz.setup_mode='initial' and has_pin) or (authz.setup_mode in ('change','reset') and not has_pin) then
    raise exception 'PIN setup mode conflicts with current credential state' using errcode='23514';
  end if;
  if authz.setup_mode='change' then
    pin_result:=private.verify_employee_pin(p_company_id,employee.id,p_current_pin);
    if not coalesce((pin_result->>'valid')::boolean,false) then
      return jsonb_build_object('pinError',case when pin_result->>'status'='locked' then 'pin_locked' else 'pin_invalid' end);
    end if;
  elsif p_current_pin is not null then
    raise exception 'unexpected current PIN' using errcode='22023';
  end if;
  insert into private.employee_pin_credentials(company_id,employee_id,pin_hash,failed_attempts,locked_until,setup_method,updated_at)
    values(p_company_id,employee.id,extensions.crypt(p_new_pin,extensions.gen_salt('bf',12)),0,null,'employee_present',now_at)
    on conflict(company_id,employee_id) do update set pin_hash=excluded.pin_hash,failed_attempts=0,
      locked_until=null,setup_method='employee_present',updated_at=excluded.updated_at;
  result_value:=jsonb_build_object('pinConfigured',true,'setupMethod','employee_present','updatedAt',now_at);
  update private.employee_pin_setup_authorizations set consumed_at=now_at,consumed_request_id=p_request_id,result=result_value
    where id=authz.id;
  insert into public.audit_log(company_id,actor_user_id,action,entity_table,entity_id,after_data)
    values(p_company_id,actor,'EMPLOYEE_PIN_SETUP_COMPLETED','employees',employee.id,
      jsonb_build_object('authorizationId',authz.id,'mode',authz.setup_mode,'setupMethod','employee_present',
        'employeePinValidated',true,'authorizedByOwner',authz.owner_user_id,'deviceId',device.device_id));
  return result_value;
end
$$;

revoke all on function public.authorize_employee_pin_setup(uuid,text,text,text,text,text) from public,anon,service_role;
revoke all on function public.complete_employee_pin_setup(uuid,text,text,text,text,text,uuid) from public,anon,service_role;
grant execute on function public.authorize_employee_pin_setup(uuid,text,text,text,text,text) to authenticated;
grant execute on function public.complete_employee_pin_setup(uuid,text,text,text,text,text,uuid) to authenticated;
revoke all on function public.set_employee_pin(uuid,uuid,text) from public,anon,authenticated,service_role;

comment on table private.employee_pin_setup_authorizations is
  'Short-lived one-use PIN setup grants bound to company, employee QR, Owner user, authorized scanner device and branch; stores only a SHA-256 grant digest.';
comment on column private.employee_pin_credentials.setup_method is
  'administrative_legacy marks credentials set before QR-076.2.2; employee_present marks PINs changed through the employee-controlled scanner flow.';

select pg_catalog.pg_notify('pgrst','reload schema');
commit;
