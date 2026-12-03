-- QR-050.2: operational role retirement, preserved owner/supervisor access,
-- historical invitation preservation and tenant isolation.
BEGIN;
SELECT plan(15);

SELECT is((SELECT count(*)::integer FROM public.role_permissions WHERE role::text='admin'),0,
  'the retired role has no effective permission mappings');
SELECT ok(EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.company_memberships'::regclass
  AND conname='company_memberships_no_operational_admin'),
  'memberships reject the retired role');
SELECT ok(EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.company_user_invitations'::regclass
  AND conname='company_invitations_no_pending_admin'),
  'pending invitations reject the retired role');
SELECT ok('admin' = any(enum_range(NULL::public.company_role)::text[]),
  'legacy enum label remains available to preserve historical invitation rows');
SELECT is((SELECT count(*)::integer FROM public.role_permissions WHERE role='owner'),
          (SELECT count(*)::integer FROM public.permissions),
  'Owner permissions remain unchanged');
SELECT is((SELECT array_agg(permission_code ORDER BY permission_code)::text FROM public.role_permissions WHERE role='supervisor'),
  ARRAY['attendance.adjust','attendance.read','attendance.scan','employees.read']::text[]::text,
  'Supervisor permission mappings remain unchanged');

INSERT INTO auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at) VALUES
 ('d0500000-0000-4000-8000-000000000001','authenticated','authenticated','qr0502-owner@example.invalid','','now()','now()','now()'),
 ('d0500000-0000-4000-8000-000000000002','authenticated','authenticated','qr0502-supervisor@example.invalid','','now()','now()','now()');
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','d0500000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"d0500000-0000-4000-8000-000000000001"}',true);
SET LOCAL ROLE authenticated;
SELECT set_config('qr0502.company_a',(
  SELECT company_id::text FROM public.create_first_company_for_current_user(
    'legal_entity','QR0502 A','QR0502 synthetic A','SYN010101ABC','123 QA Street','RP-QR0502-A'
  )),true);
RESET ROLE;

SET LOCAL ROLE service_role;
INSERT INTO public.companies(id,name,legal_name) VALUES
 ('d0500000-0000-4000-8000-000000000002','QR0502 B','QR0502 synthetic B');
INSERT INTO public.company_memberships(id,company_id,user_id,role,active) VALUES
 ('d0500000-0000-4000-8000-000000000003',current_setting('qr0502.company_a')::uuid,'d0500000-0000-4000-8000-000000000002','supervisor',true);
RESET ROLE;

SELECT set_config('request.jwt.claim.sub','d0500000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"d0500000-0000-4000-8000-000000000001"}',true);
SELECT is(public.current_user_has_company_permission(current_setting('qr0502.company_a')::uuid,'company.manage'),true,
  'Owner retains company management permission in its tenant');
SELECT is(public.current_user_has_company_permission('d0500000-0000-4000-8000-000000000002','company.manage'),false,
  'Owner cannot use company permissions in another tenant');
SELECT ok(has_function_privilege('authenticated','public.get_owner_scanner_context(uuid,uuid,text)','EXECUTE')
  AND has_function_privilege('authenticated','public.ensure_owner_scanner_device(uuid,uuid,text,text)','EXECUTE'),
  'QR-050.1 Owner scanner RPC grants remain');

SELECT set_config('request.jwt.claim.sub','d0500000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"d0500000-0000-4000-8000-000000000002"}',true);
SELECT is(public.current_user_has_company_permission(current_setting('qr0502.company_a')::uuid,'attendance.scan'),true,
  'Supervisor retains scan permission in its assigned tenant');
SELECT is(public.current_user_has_company_permission(current_setting('qr0502.company_a')::uuid,'company.manage'),false,
  'Supervisor does not gain Owner company management');
SELECT is(public.current_user_has_company_permission('d0500000-0000-4000-8000-000000000002','attendance.scan'),false,
  'Supervisor permission does not cross tenant boundaries');

RESET ROLE;
SET LOCAL ROLE service_role;
SELECT throws_ok($$INSERT INTO public.company_memberships(company_id,user_id,role)
  VALUES(current_setting('qr0502.company_a')::uuid,'d0500000-0000-4000-8000-000000000002','admin')$$,
  '23514',NULL,'even privileged application writes cannot create Admin memberships');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','d0500000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"d0500000-0000-4000-8000-000000000001"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.create_company_user_invitation(current_setting('qr0502.company_a')::uuid,'qr0502-pending@example.invalid','admin',null)$$,
  '23514',NULL,'Owner cannot create a pending Admin invitation');
RESET ROLE;
SELECT lives_ok($$INSERT INTO public.company_user_invitations(company_id,email,role,invited_by,status,accepted_at,accepted_by)
  VALUES(current_setting('qr0502.company_a')::uuid,'qr0502-history@example.invalid','admin','d0500000-0000-4000-8000-000000000001','accepted',now(),'d0500000-0000-4000-8000-000000000001')$$,
  'legacy accepted invitation evidence remains representable without granting a membership');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
