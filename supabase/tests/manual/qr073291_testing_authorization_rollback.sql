-- MANUAL ONLY. In the Supabase Dashboard, verify project ref
-- llxyziffgtqnzlguxhyt (Testing) before execution. This portable SQL cannot
-- independently identify the hosted project. It inserts only newly generated
-- synthetic rows and the final ROLLBACK removes every fixture and audit row.
-- Run the whole file in one SQL Editor session. Never replace ROLLBACK with
-- COMMIT. If an error interrupts execution, issue ROLLBACK in that session.

begin;

select set_config('qr073291.owner_a', gen_random_uuid()::text, true),
       set_config('qr073291.owner_b', gen_random_uuid()::text, true),
       set_config('qr073291.employee_actor', gen_random_uuid()::text, true),
       set_config('qr073291.no_membership_actor', gen_random_uuid()::text, true),
       set_config('qr073291.company_a', gen_random_uuid()::text, true),
       set_config('qr073291.company_b', gen_random_uuid()::text, true),
       set_config('qr073291.branch_a', gen_random_uuid()::text, true),
       set_config('qr073291.branch_b', gen_random_uuid()::text, true),
       set_config('qr073291.employee_a', gen_random_uuid()::text, true),
       set_config('qr073291.employee_b', gen_random_uuid()::text, true);

insert into auth.users(id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
select id::uuid, 'authenticated', 'authenticated', 'qr073291-' || key || '-' || left(id, 8) || '@example.invalid', '', now(), now(), now()
from (values
  ('owner-a', current_setting('qr073291.owner_a')),
  ('owner-b', current_setting('qr073291.owner_b')),
  ('employee-actor', current_setting('qr073291.employee_actor')),
  ('no-membership', current_setting('qr073291.no_membership_actor'))
) as synthetic_users(key, id);

insert into public.companies(id, name, legal_name)
values
  (current_setting('qr073291.company_a')::uuid, 'QR073291 synthetic A', 'QR073291 synthetic A'),
  (current_setting('qr073291.company_b')::uuid, 'QR073291 synthetic B', 'QR073291 synthetic B');

insert into public.branches(id, company_id, name, timezone)
values
  (current_setting('qr073291.branch_a')::uuid, current_setting('qr073291.company_a')::uuid, 'QR073291 branch A', 'America/Mexico_City'),
  (current_setting('qr073291.branch_b')::uuid, current_setting('qr073291.company_b')::uuid, 'QR073291 branch B', 'America/Mexico_City');

insert into public.employees(id, company_id, branch_id, employee_number, first_name, last_name, email)
values
  (current_setting('qr073291.employee_a')::uuid, current_setting('qr073291.company_a')::uuid,
   current_setting('qr073291.branch_a')::uuid, 'QR073291-A', 'Synthetic', 'Employee A',
   'recipient-a-' || left(current_setting('qr073291.employee_a'), 8) || '@example.invalid'),
  (current_setting('qr073291.employee_b')::uuid, current_setting('qr073291.company_b')::uuid,
   current_setting('qr073291.branch_b')::uuid, 'QR073291-B', 'Synthetic', 'Employee B',
   'recipient-b-' || left(current_setting('qr073291.employee_b'), 8) || '@example.invalid');

insert into public.company_memberships(company_id, user_id, role, active)
values
  (current_setting('qr073291.company_a')::uuid, current_setting('qr073291.owner_a')::uuid, 'owner', true),
  (current_setting('qr073291.company_b')::uuid, current_setting('qr073291.owner_b')::uuid, 'owner', true),
  (current_setting('qr073291.company_a')::uuid, current_setting('qr073291.employee_actor')::uuid, 'employee', true);

select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', current_setting('qr073291.owner_a'), true);
select set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', current_setting('qr073291.owner_a'))::text, true);
set local role authenticated;

do $$
declare
  invite_employee uuid;
  invite_supervisor uuid;
  invite_other_company uuid;
  delivered_email text;
  delivered_role public.company_role;
  phase text := 'owner fixtures and delivery';
  rpc_oid oid := 'public.get_company_user_invitation_for_delivery(uuid,uuid)'::regprocedure;
begin
  if private.has_company_permission(current_setting('qr073291.company_a')::uuid, 'company.manage') is distinct from true then
    raise exception 'synthetic Owner should have company.manage';
  end if;

  invite_employee := public.create_company_user_invitation(
    current_setting('qr073291.company_a')::uuid,
    'recipient-a-' || left(current_setting('qr073291.employee_a'), 8) || '@example.invalid',
    'employee', current_setting('qr073291.employee_a')::uuid);
  invite_supervisor := public.create_company_user_invitation(
    current_setting('qr073291.company_a')::uuid,
    'supervisor-' || left(current_setting('qr073291.owner_a'), 8) || '@example.invalid',
    'supervisor', null);

  select d.email, d.role into delivered_email, delivered_role
    from public.get_company_user_invitation_for_delivery(current_setting('qr073291.company_a')::uuid, invite_employee) d;
  if delivered_email <> 'recipient-a-' || left(current_setting('qr073291.employee_a'), 8) || '@example.invalid'
     or delivered_role is distinct from 'employee'::public.company_role
     or (select i.employee_id from public.company_user_invitations i where i.id = invite_employee)
          is distinct from current_setting('qr073291.employee_a')::uuid then
    raise exception 'Employee invitation with expediente was not delivered with the expected synthetic record';
  end if;

  select d.email, d.role into delivered_email, delivered_role
    from public.get_company_user_invitation_for_delivery(current_setting('qr073291.company_a')::uuid, invite_supervisor) d;
  if delivered_email is null or delivered_role is distinct from 'supervisor'::public.company_role
     or (select i.employee_id from public.company_user_invitations i where i.id = invite_supervisor) is not null then
    raise exception 'Supervisor invitation without expediente was not preserved';
  end if;

  phase := 'Employee invite without expediente rejection';
  begin
    perform public.create_company_user_invitation(
      current_setting('qr073291.company_a')::uuid,
      'no-expediente-' || left(current_setting('qr073291.owner_a'), 8) || '@example.invalid',
      'employee', null);
    raise exception 'Employee invitation without expediente was unexpectedly accepted' using errcode = 'P0001';
  exception when sqlstate '23503' then
    null;
  end;

  phase := 'unauthorized Employee rejection';
  perform set_config('request.jwt.claim.sub', current_setting('qr073291.employee_actor'), true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', current_setting('qr073291.employee_actor'))::text, true);
  if private.has_company_permission(current_setting('qr073291.company_a')::uuid, 'company.manage') is distinct from false then
    raise exception 'synthetic Employee unexpectedly has company.manage';
  end if;
  begin
    perform * from public.get_company_user_invitation_for_delivery(current_setting('qr073291.company_a')::uuid, invite_employee);
    raise exception 'Employee was unexpectedly allowed to deliver an invitation' using errcode = 'P0001';
  exception when sqlstate '42501' then
    null;
  end;

  phase := 'NULL membership role rejection';
  perform set_config('request.jwt.claim.sub', current_setting('qr073291.no_membership_actor'), true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', current_setting('qr073291.no_membership_actor'))::text, true);
  begin
    perform * from public.get_company_user_invitation_for_delivery(current_setting('qr073291.company_a')::uuid, invite_employee);
    raise exception 'Actor with NULL membership role was unexpectedly allowed' using errcode = 'P0001';
  exception when sqlstate '42501' then
    null;
  end;

  phase := 'cross-company isolation';
  perform set_config('request.jwt.claim.sub', current_setting('qr073291.owner_b'), true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', current_setting('qr073291.owner_b'))::text, true);
  invite_other_company := public.create_company_user_invitation(
    current_setting('qr073291.company_b')::uuid,
    'recipient-b-' || left(current_setting('qr073291.employee_b'), 8) || '@example.invalid',
    'employee', current_setting('qr073291.employee_b')::uuid);

  perform set_config('request.jwt.claim.sub', current_setting('qr073291.owner_a'), true);
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', current_setting('qr073291.owner_a'))::text, true);
  begin
    perform * from public.get_company_user_invitation_for_delivery(current_setting('qr073291.company_b')::uuid, invite_other_company);
    raise exception 'Owner A was unexpectedly allowed to access Company B invitation' using errcode = 'P0001';
  exception when sqlstate '42501' then
    null;
  end;

  phase := 'RPC execution grants';
  if not has_function_privilege('authenticated', rpc_oid, 'EXECUTE')
     or has_function_privilege('anon', rpc_oid, 'EXECUTE')
     or has_function_privilege('service_role', rpc_oid, 'EXECUTE')
     or exists (
       select 1 from aclexplode(coalesce((select p.proacl from pg_proc p where p.oid = rpc_oid),
                                         acldefault('f', (select p.proowner from pg_proc p where p.oid = rpc_oid)))) acl
       where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
     ) then
    raise exception 'delivery RPC execute grants differ from authenticated-only';
  end if;

  raise notice 'QR073291 PASS: synthetic employee/supervisor delivery, missing expediente, denied Employee, NULL role, cross-company isolation, permission false and unchanged RPC grants';
exception when others then
  raise notice 'QR073291 FAIL at phase %, SQLSTATE %; no synthetic data is committed', phase, SQLSTATE;
end;
$$;

rollback;
