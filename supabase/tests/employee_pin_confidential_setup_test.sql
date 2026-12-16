-- QR-076.2.2: PIN setup grants and employee-controlled PIN changes.
-- Execute only on local disposable Supabase; every synthetic fixture rolls back.
BEGIN;
SELECT plan(30);

SELECT has_column('private','employee_pin_credentials','setup_method','PIN source is classified without exposing its value');
SELECT has_table('private','employee_pin_setup_authorizations','one-use setup grants stay in the private schema');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='private.employee_pin_setup_authorizations'::regclass),'setup grants require RLS');
SELECT ok(NOT has_table_privilege('authenticated','private.employee_pin_setup_authorizations','SELECT')
  AND NOT has_table_privilege('authenticated','private.employee_pin_setup_authorizations','INSERT'),'clients cannot read or create setup grants directly');
SELECT ok(NOT has_table_privilege('authenticated','private.employee_pin_credentials','SELECT'),'clients cannot read PIN hashes or setup metadata directly');
SELECT ok(NOT has_function_privilege('authenticated','public.set_employee_pin(uuid,uuid,text)','EXECUTE'),'legacy administrative setter is disabled for new PINs');
SELECT ok(has_function_privilege('authenticated','public.authorize_employee_pin_setup(uuid,text,text,text,text,text)','EXECUTE')
  AND has_function_privilege('authenticated','public.complete_employee_pin_setup(uuid,text,text,text,text,text,uuid)','EXECUTE'),
  'authenticated Owner must use the two checked one-use setup RPCs');
SELECT ok(NOT has_function_privilege('anon','public.authorize_employee_pin_setup(uuid,text,text,text,text,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.complete_employee_pin_setup(uuid,text,text,text,text,text,uuid)','EXECUTE'),
  'anonymous callers cannot authorize or set PINs');
SELECT ok((SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid='public.authorize_employee_pin_setup(uuid,text,text,text,text,text)'::regprocedure),
  'authorization RPC is SECURITY DEFINER with an empty search_path');
SELECT ok((SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid='public.complete_employee_pin_setup(uuid,text,text,text,text,text,uuid)'::regprocedure),
  'completion RPC is SECURITY DEFINER with an empty search_path');

INSERT INTO auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
VALUES ('a1760000-0000-4000-8000-000000000001','authenticated','authenticated','qr076-owner@example.invalid','','now()','now()','now()');
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a1760000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a1760000-0000-4000-8000-000000000001"}',true);
SET LOCAL ROLE authenticated;
SELECT set_config('qr076.company',(
  SELECT company_id::text FROM public.create_first_company_for_current_user(
    'legal_entity','QR076 PIN company','QR076 PIN synthetic','SYN016016ABC','123 QA Street','RP-QR076-PIN'
  )),true);
RESET ROLE;
INSERT INTO public.branches(id,company_id,name,timezone) VALUES
 ('a1761000-0000-4000-8000-000000000001',current_setting('qr076.company')::uuid,'QR076 PIN branch one','America/Mexico_City'),
 ('a1761000-0000-4000-8000-000000000002',current_setting('qr076.company')::uuid,'QR076 PIN branch two','America/Mexico_City');
INSERT INTO public.employees(id,company_id,branch_id,employee_number,first_name,last_name,email) VALUES
 ('a1762000-0000-4000-8000-000000000001',current_setting('qr076.company')::uuid,'a1761000-0000-4000-8000-000000000001','QR076-A','Empleado','Sin cuenta',null),
 ('a1762000-0000-4000-8000-000000000002',current_setting('qr076.company')::uuid,'a1761000-0000-4000-8000-000000000001','QR076-B','Empleado','Ajeno',null);
INSERT INTO private.employee_qr_tokens(employee_id,token_hash) VALUES
 ('a1762000-0000-4000-8000-000000000001',extensions.digest(convert_to('QR076EmployeeBadgeTokenA000000000000000000001','UTF8'),'sha256')),
 ('a1762000-0000-4000-8000-000000000002',extensions.digest(convert_to('QR076EmployeeBadgeTokenB000000000000000000002','UTF8'),'sha256'));
INSERT INTO private.employee_pin_credentials(company_id,employee_id,pin_hash) VALUES
 (current_setting('qr076.company')::uuid,'a1762000-0000-4000-8000-000000000002',extensions.crypt('987654',extensions.gen_salt('bf',4)));
SELECT ok((SELECT auth_user_id IS NULL AND email IS NULL FROM public.employees WHERE id='a1762000-0000-4000-8000-000000000001')
  AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='employees' AND column_name='phone'),
  'PIN setup fixture has no account, email, or phone field requirement');
SELECT is((SELECT setup_method FROM private.employee_pin_credentials WHERE employee_id='a1762000-0000-4000-8000-000000000002'),
  'administrative_legacy','existing PIN rows retain the legacy source classification');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a1760000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a1760000-0000-4000-8000-000000000001"}',true);
SELECT set_config('qr076.device_one',public.ensure_owner_scanner_device(current_setting('qr076.company')::uuid,
  'a1761000-0000-4000-8000-000000000001','QR076 Owner PIN test','QR076OwnerPinDeviceBranchOneSyntheticToken43')->>'deviceId',true);
SELECT set_config('qr076.device_token_one','QR076OwnerPinDeviceBranchOneSyntheticToken43',true);
SELECT set_config('qr076.device_two',public.ensure_owner_scanner_device(current_setting('qr076.company')::uuid,
  'a1761000-0000-4000-8000-000000000002','QR076 Owner PIN other branch','QR076OwnerPinDeviceBranchTwoSyntheticToken43')->>'deviceId',true);
SELECT set_config('qr076.device_token_two','QR076OwnerPinDeviceBranchTwoSyntheticToken43',true);

SELECT is(public.authorize_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'initial',null,
  encode(extensions.digest(convert_to('qr076-setup-token-initial','UTF8'),'sha256'),'hex'))->>'employeeName','Empleado Sin cuenta',
  'Owner authorizes first setup only after the employee QR is scanned in the authorized branch');
SELECT is(public.complete_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'qr076-setup-token-initial',null,'123456',
  'a1763000-0000-4000-8000-000000000001')->>'setupMethod','employee_present','employee sets a first PIN without a linked account');
RESET ROLE;
SELECT ok((SELECT pin_hash like '$2%' AND setup_method='employee_present' AND failed_attempts=0 AND locked_until IS NULL
  FROM private.employee_pin_credentials WHERE employee_id='a1762000-0000-4000-8000-000000000001'),
  'new PIN is bcrypt-hashed, marked employee-present and never stored as raw text');
SELECT ok((SELECT consumed_at IS NOT NULL AND authorization_hash=extensions.digest(convert_to('qr076-setup-token-initial','UTF8'),'sha256')
  FROM private.employee_pin_setup_authorizations WHERE employee_id='a1762000-0000-4000-8000-000000000001'),
  'grant stores only its digest and is consumed after successful setup');
SET LOCAL ROLE authenticated;

SELECT public.authorize_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'change',null,
  encode(extensions.digest(convert_to('qr076-setup-token-change','UTF8'),'sha256'),'hex'));
SELECT is(public.complete_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'qr076-setup-token-change','000000','654321',
  'a1763000-0000-4000-8000-000000000002')->>'pinError','pin_invalid','changing a PIN requires the current PIN');
RESET ROLE;
SELECT is((SELECT failed_attempts::integer FROM private.employee_pin_credentials WHERE employee_id='a1762000-0000-4000-8000-000000000001'),
  1,'wrong current PIN attempt persists although setup returns a rejection');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  FOR i IN 1..4 LOOP
    PERFORM public.complete_employee_pin_setup(current_setting('qr076.company')::uuid,
      'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'qr076-setup-token-change','000000','654321',
      gen_random_uuid());
  END LOOP;
END $$;
RESET ROLE;
SELECT ok((SELECT failed_attempts=5 AND locked_until>statement_timestamp()
  FROM private.employee_pin_credentials WHERE employee_id='a1762000-0000-4000-8000-000000000001'),
  'five invalid attempts persist and activate the existing timed lockout');
SET LOCAL ROLE authenticated;
SELECT is(public.complete_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'qr076-setup-token-change','123456','654321',
  'a1763000-0000-4000-8000-000000000003')->>'pinError','pin_locked','correct current PIN remains blocked during lockout');

SELECT public.authorize_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'reset','PIN olvidado por la persona empleada',
  encode(extensions.digest(convert_to('qr076-setup-token-reset','UTF8'),'sha256'),'hex'));
SELECT is(public.complete_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'qr076-setup-token-reset',null,'246810',
  'a1763000-0000-4000-8000-000000000004')->>'setupMethod','employee_present','Owner-authorized reset lets the employee enter the new PIN');
RESET ROLE;
SELECT ok((SELECT failed_attempts=0 AND locked_until IS NULL AND setup_method='employee_present'
  FROM private.employee_pin_credentials WHERE employee_id='a1762000-0000-4000-8000-000000000001'),
  'successful reset clears lockout but stores no owner-selected PIN');
SELECT ok(EXISTS(SELECT 1 FROM public.audit_log WHERE company_id=current_setting('qr076.company')::uuid
  AND entity_id='a1762000-0000-4000-8000-000000000001' AND action='EMPLOYEE_PIN_RESET_AUTHORIZED'
  AND after_data->>'reason'='PIN olvidado por la persona empleada'),
  'Owner reset initiation is audited with its reason');
SET LOCAL ROLE authenticated;
SELECT is(public.complete_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'qr076-setup-token-reset',null,'999999',
  'a1763000-0000-4000-8000-000000000004')->>'setupMethod','employee_present','same request replay is idempotent and does not replace the PIN');
SELECT throws_ok($$SELECT public.complete_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'qr076-setup-token-reset',null,'999999',
  'a1763000-0000-4000-8000-000000000005')$$,'23505',NULL,'a consumed grant rejects a different request');
SELECT throws_ok($$SELECT public.complete_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'QR076UnissuedSetupToken00000000000000000000001',null,'111111',
  'a1763000-0000-4000-8000-000000000006')$$,'42501',NULL,'a copied QR without an Owner-issued grant cannot change a configured PIN');
SELECT throws_ok($$SELECT public.complete_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenB000000000000000000002',current_setting('qr076.device_token_one'),'qr076-setup-token-reset',null,'111111',
  'a1763000-0000-4000-8000-000000000007')$$,'23505',NULL,'a setup grant cannot be replayed for another employee QR');

SELECT public.authorize_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'reset','Restablecimiento presencial solicitado',
  encode(extensions.digest(convert_to('qr076-setup-token-context','UTF8'),'sha256'),'hex'));
SELECT throws_ok($$SELECT public.complete_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_two'),'qr076-setup-token-context',null,'121212',
  'a1763000-0000-4000-8000-000000000008')$$,'42501',NULL,'grant is bound to its authorized device and branch');
RESET ROLE;
UPDATE private.employee_pin_setup_authorizations SET expires_at=statement_timestamp()-interval '1 second'
 WHERE authorization_hash=extensions.digest(convert_to('qr076-setup-token-context','UTF8'),'sha256');
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.complete_employee_pin_setup(current_setting('qr076.company')::uuid,
  'QR076EmployeeBadgeTokenA000000000000000000001',current_setting('qr076.device_token_one'),'qr076-setup-token-context',null,'121212',
  'a1763000-0000-4000-8000-000000000009')$$,'42501',NULL,'expired one-use authorization is rejected');
SELECT throws_ok($$SELECT public.set_employee_pin(current_setting('qr076.company')::uuid,'a1762000-0000-4000-8000-000000000001','135790')$$,
  '42501',NULL,'Owner cannot use the retired setter to choose or learn the new PIN');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
