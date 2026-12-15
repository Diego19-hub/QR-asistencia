begin;
select plan(32);

select ok(to_regprocedure('public.create_company_for_current_owner(text,text,text,text,text,text)') is not null,
  'typed owner company creation RPC exists');
select ok((select prosecdef from pg_proc where oid='public.create_company_for_current_owner(text,text,text,text,text,text)'::regprocedure),
  'company creation is checked by a SECURITY DEFINER RPC');
select ok(has_function_privilege('authenticated','public.create_company_for_current_owner(text,text,text,text,text,text)','EXECUTE'),
  'authenticated users can request creation of a new tenant');
select ok(not has_function_privilege('anon','public.create_company_for_current_owner(text,text,text,text,text,text)','EXECUTE'),
  'anonymous users cannot invoke company creation');
select ok(not has_function_privilege('authenticated','public.create_company_for_current_owner(text,text,text,text,text)','EXECUTE'),
  'authenticated users cannot bypass the required taxpayer type through the internal signature');

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at) values
 ('f1100000-0000-4000-8000-000000000001','authenticated','authenticated','owner-a@synthetic.invalid','x',now(),now(),now()),
 ('f1100000-0000-4000-8000-000000000002','authenticated','authenticated','supervisor@synthetic.invalid','x',now(),now(),now()),
 ('f1100000-0000-4000-8000-000000000003','authenticated','authenticated','employee@synthetic.invalid','x',now(),now(),now()),
 ('f1100000-0000-4000-8000-000000000004','authenticated','authenticated','new-user@synthetic.invalid','x',now(),now(),now());
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select set_config('request.jwt.claim.role','service_role',true);
insert into public.companies(id,name,legal_name) values
 ('f1100000-0000-4000-8000-000000000101','Synthetic existing owner company','QA legal name - Synthetic existing owner company'),
 ('f1100000-0000-4000-8000-000000000102','Synthetic unrelated company','QA legal name - Synthetic unrelated company');
insert into public.company_memberships(company_id,user_id,role,active) values
 ('f1100000-0000-4000-8000-000000000101','f1100000-0000-4000-8000-000000000001','owner',true),
 ('f1100000-0000-4000-8000-000000000101','f1100000-0000-4000-8000-000000000002','supervisor',true),
 ('f1100000-0000-4000-8000-000000000101','f1100000-0000-4000-8000-000000000003','employee',true);

select set_config('request.jwt.claims','{}',true);
select set_config('request.jwt.claim.role','',true);
set local role authenticated;
select throws_ok($$select * from public.create_company_for_current_owner('Unauthenticated',null,null)$$,
  '42501',null,'anonymous/unbound identity is denied');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"f1100000-0000-4000-8000-000000000001"}',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','f1100000-0000-4000-8000-000000000001',true);
select set_config('qr_test.created_company',
  (select company_id::text from public.create_company_for_current_owner('legal_entity','Synthetic second company','Synthetic legal name','SYN010101ABC','123 QA Street','RP-123')),true);
select is((select count(*)::integer from public.company_memberships m
  where m.company_id=current_setting('qr_test.created_company')::uuid
    and m.user_id=(select auth.uid()) and m.role='owner' and m.active),1,
  'the authenticated owner receives exactly one active owner membership');
select is((select legal_name from public.companies where id=current_setting('qr_test.created_company')::uuid),
  'Synthetic legal name','the required legal name is persisted with the new company');
select is((select require_employee_pin from public.companies where id=current_setting('qr_test.created_company')::uuid),false,
  'new company inherits PIN disabled by default');
select ok(exists(select 1 from public.audit_log where company_id=current_setting('qr_test.created_company')::uuid
  and actor_user_id=(select auth.uid()) and entity_table='companies' and action='INSERT'),
  'company creation is recorded in the audit log');
select throws_ok($$select * from public.create_company_for_current_owner('legal_entity','Missing legal QA',null,'MNL010101ABC','123 QA Street','RP-QA-124')$$,
  '23514',null,'owner creation rejects a missing legal name at the database boundary');
select is((select count(*)::integer from public.companies where name='Missing legal QA'),0,
  'rejected missing legal name leaves no company row');
select throws_ok($$select * from public.create_company_for_current_owner('legal_entity','Whitespace legal QA','   ','WHS010101ABC','123 QA Street','RP-QA-125')$$,
  '23514',null,'owner creation rejects a whitespace-only legal name at the database boundary');
select is((select count(*)::integer from public.companies where name='Whitespace legal QA'),0,
  'rejected whitespace legal name leaves no company row');
select is((select count(*)::integer from public.companies where id='f1100000-0000-4000-8000-000000000102'),0,
  'owner cannot read an unrelated tenant through company RLS');
select is((select rfc from public.get_company_sensitive_profile(current_setting('qr_test.created_company')::uuid)),'SYN010101ABC',
  'owner retrieves the company RFC through the permission-checked profile RPC');
select throws_ok($$select * from public.create_company_for_current_owner('legal_entity','Bad RFC',null,'INVALID','Address','RP-123')$$,
  '22023',null,'owner cannot create a company with an invalid RFC');
select is((select count(*)::integer from public.companies where name='Bad RFC'),0,
  'invalid owner payload leaves no company row');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"f1100000-0000-4000-8000-000000000002"}',true);
select set_config('request.jwt.claim.sub','f1100000-0000-4000-8000-000000000002',true);
select set_config('qr_test.supervisor_company',
  (select company_id::text from public.create_company_for_current_owner('legal_entity','Supervisor-owned synthetic company','Supervisor legal name','SUP010101ABC','123 QA Street','RP-SUP')),true);
select is((select count(*)::integer from public.company_memberships where company_id=current_setting('qr_test.supervisor_company')::uuid and user_id=auth.uid() and role='owner' and active),1,
  'a Supervisor account receives Owner only in the newly created tenant');
select is((select role from public.company_memberships where company_id='f1100000-0000-4000-8000-000000000101' and user_id=auth.uid()),'supervisor',
  'creating a tenant preserves the existing Supervisor membership');
select is((select count(*)::integer from public.companies where id='f1100000-0000-4000-8000-000000000102'),0,
  'creating a tenant does not expose the unrelated company to the Supervisor');
select is((select count(*)::integer from public.company_memberships where company_id='f1100000-0000-4000-8000-000000000102' and user_id=auth.uid()),0,
  'creating a tenant does not add a membership to the unrelated company');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"f1100000-0000-4000-8000-000000000003"}',true);
select set_config('request.jwt.claim.sub','f1100000-0000-4000-8000-000000000003',true);
select set_config('qr_test.employee_company',
  (select company_id::text from public.create_company_for_current_owner('legal_entity','Employee-owned synthetic company','Employee legal name','EMP010101ABC','123 QA Street','RP-EMP')),true);
select is((select count(*)::integer from public.company_memberships where company_id=current_setting('qr_test.employee_company')::uuid and user_id=auth.uid() and role='owner' and active),1,
  'an Employee account receives Owner only in the newly created tenant');
select is((select role from public.company_memberships where company_id='f1100000-0000-4000-8000-000000000101' and user_id=auth.uid()),'employee',
  'creating a tenant preserves the existing Employee membership');
select is((select count(*)::integer from public.companies where id='f1100000-0000-4000-8000-000000000102'),0,
  'creating a tenant does not expose the unrelated company to the Employee');
select set_config('qr_test.employee_physical_company',
  (select company_id::text from public.create_company_for_current_owner('physical_person_business','Employee physical synthetic company','Employee physical legal name','ABCD010101ABC','123 QA Street','RP-EMP-PF')),true);
select is((select taxpayer_type from public.companies where id=current_setting('qr_test.employee_physical_company')::uuid),
  'physical_person_business','an Employee account can create a physical-person company using a 13-character RFC');
select is((select rfc from public.get_company_sensitive_profile(current_setting('qr_test.employee_physical_company')::uuid)),
  'ABCD010101ABC','the physical-person RFC is stored in the protected company profile');
select is((select company_id::text from public.create_company_for_current_owner(
  'physical_person_business','Employee physical synthetic company','Employee physical legal name','ABCD010101ABC','123 QA Street','RP-EMP-PF')),
  current_setting('qr_test.employee_physical_company'),
  'an identical retry returns the already-created company instead of failing or duplicating it');
select is((select count(*)::integer from public.company_memberships
  where company_id=current_setting('qr_test.employee_physical_company')::uuid
    and user_id=auth.uid() and role='owner' and active),1,
  'an identical retry retains exactly one active Owner membership for that synthetic company');

select set_config('request.jwt.claims','{"role":"authenticated","sub":"f1100000-0000-4000-8000-000000000004"}',true);
select set_config('request.jwt.claim.sub','f1100000-0000-4000-8000-000000000004',true);
select set_config('qr_test.new_user_company',
  (select company_id::text from public.create_company_for_current_owner('legal_entity','New-user synthetic company','New-user legal name','NEW010101ABC','123 QA Street','RP-NEW')),true);
select is((select count(*)::integer from public.company_memberships where company_id=current_setting('qr_test.new_user_company')::uuid and user_id=auth.uid() and role='owner' and active),1,
  'an authenticated account without previous memberships can create its first tenant');
select is((select count(*)::integer from public.company_memberships where company_id='f1100000-0000-4000-8000-000000000101' and user_id=auth.uid()),0,
  'first-tenant creation does not add membership to an existing company');
select is((select count(*)::integer from public.companies where id='f1100000-0000-4000-8000-000000000102'),0,
  'an authenticated new user cannot read an unrelated tenant');

select * from finish();
rollback;
