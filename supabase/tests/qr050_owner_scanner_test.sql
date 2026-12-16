-- Focused Owner scanner authorization, tenant/branch isolation and actor proof.
BEGIN;
SELECT plan(18);

SELECT ok(has_function_privilege('authenticated','public.get_owner_scanner_context(uuid,uuid,text)','EXECUTE')
  AND has_function_privilege('authenticated','public.ensure_owner_scanner_device(uuid,uuid,text,text)','EXECUTE'),
  'authenticated Owner can use the checked scanner RPCs');
SELECT ok(NOT has_function_privilege('anon','public.get_owner_scanner_context(uuid,uuid,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.ensure_owner_scanner_device(uuid,uuid,text,text)','EXECUTE'),
  'anonymous users cannot use Owner scanner authorization');

INSERT INTO auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at) VALUES
 ('aa530000-0000-4000-8000-000000000001','authenticated','authenticated','qr050-owner@example.invalid','','now()','now()','now()'),
 ('aa530000-0000-4000-8000-000000000002','authenticated','authenticated','qr050-supervisor@example.invalid','','now()','now()','now()'),
 ('aa530000-0000-4000-8000-000000000003','authenticated','authenticated','qr050-employee@example.invalid','','now()','now()','now()');
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','aa530000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"aa530000-0000-4000-8000-000000000001"}',true);
SET LOCAL ROLE authenticated;
SELECT set_config('qr_test.owner_company',(
  SELECT company_id::text FROM public.create_first_company_for_current_user(
    'legal_entity','QR050 Owner A','QR050 synthetic A','SYN010101ABC','123 QA Street','RP-QR050-A'
  )),true);
SELECT set_config('qr_test.owner_membership',(
  SELECT id::text FROM public.company_memberships
   WHERE company_id=current_setting('qr_test.owner_company')::uuid
     AND user_id=(SELECT auth.uid()) AND active
),true);
RESET ROLE;

INSERT INTO public.companies(id,name,legal_name) VALUES
 ('aa500000-0000-4000-8000-000000000002','QR050 Owner B','QR050 synthetic B');
UPDATE public.companies SET require_employee_pin=true WHERE id=current_setting('qr_test.owner_company')::uuid;
INSERT INTO public.branches(id,company_id,name,timezone) VALUES
 ('aa510000-0000-4000-8000-000000000001',current_setting('qr_test.owner_company')::uuid,'A branch one','America/Mexico_City'),
 ('aa510000-0000-4000-8000-000000000002',current_setting('qr_test.owner_company')::uuid,'A branch two','America/Mexico_City'),
 ('aa510000-0000-4000-8000-000000000003','aa500000-0000-4000-8000-000000000002','B branch one','America/Mexico_City');
INSERT INTO public.employees(id,company_id,branch_id,employee_number,first_name,last_name) VALUES
 ('aa520000-0000-4000-8000-000000000001',current_setting('qr_test.owner_company')::uuid,'aa510000-0000-4000-8000-000000000001','QR050-A1','Synthetic','A1'),
 ('aa520000-0000-4000-8000-000000000002',current_setting('qr_test.owner_company')::uuid,'aa510000-0000-4000-8000-000000000002','QR050-A2','Synthetic','A2'),
 ('aa520000-0000-4000-8000-000000000003','aa500000-0000-4000-8000-000000000002','aa510000-0000-4000-8000-000000000003','QR050-B1','Synthetic','B1');
INSERT INTO private.employee_pin_credentials(company_id,employee_id,pin_hash) VALUES
 (current_setting('qr_test.owner_company')::uuid,'aa520000-0000-4000-8000-000000000001',extensions.crypt('123456',extensions.gen_salt('bf',4)));
SET LOCAL ROLE service_role;
INSERT INTO public.company_memberships(id,company_id,user_id,role,active) VALUES
 ('aa540000-0000-4000-8000-000000000002',current_setting('qr_test.owner_company')::uuid,'aa530000-0000-4000-8000-000000000002','supervisor',true),
 ('aa540000-0000-4000-8000-000000000003',current_setting('qr_test.owner_company')::uuid,'aa530000-0000-4000-8000-000000000003','employee',true);
INSERT INTO public.supervisors(company_id,membership_id) VALUES
 (current_setting('qr_test.owner_company')::uuid,'aa540000-0000-4000-8000-000000000002');
INSERT INTO public.supervisor_branches(company_id,membership_id,branch_id) VALUES
 (current_setting('qr_test.owner_company')::uuid,'aa540000-0000-4000-8000-000000000002','aa510000-0000-4000-8000-000000000001');
INSERT INTO public.authorized_devices(id,company_id,branch_id,membership_id,label) VALUES
 ('aa550000-0000-4000-8000-000000000001',current_setting('qr_test.owner_company')::uuid,'aa510000-0000-4000-8000-000000000001','aa540000-0000-4000-8000-000000000002','QR050 Supervisor browser');
RESET ROLE;
INSERT INTO private.device_token_hashes(device_id,token_hash) VALUES
 ('aa550000-0000-4000-8000-000000000001',extensions.digest(convert_to('qr050-supervisor-device-synthetic','UTF8'),'sha256'));
INSERT INTO private.employee_qr_tokens(employee_id,token_hash) VALUES
 ('aa520000-0000-4000-8000-000000000001',extensions.digest(convert_to('qr050-employee-qr-synthetic-A1','UTF8'),'sha256')),
 ('aa520000-0000-4000-8000-000000000002',extensions.digest(convert_to('qr050-employee-qr-synthetic-A2','UTF8'),'sha256')),
 ('aa520000-0000-4000-8000-000000000003',extensions.digest(convert_to('qr050-employee-qr-synthetic-B1','UTF8'),'sha256'));
SELECT ok((SELECT e.auth_user_id IS NULL AND e.email IS NULL
  FROM public.employees e WHERE e.id='aa520000-0000-4000-8000-000000000001')
  AND NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='employees' AND column_name='phone'),
  'physical badge fixture has no linked account or email and no phone requirement exists');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','aa530000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"aa530000-0000-4000-8000-000000000001"}',true);
SELECT set_config('qr_test.owner_device',(
  SELECT public.ensure_owner_scanner_device(current_setting('qr_test.owner_company')::uuid,'aa510000-0000-4000-8000-000000000001','Owner browser','QR050OwnerDeviceBranchOneSyntheticToken43')->>'deviceId'
),true);
SELECT ok(current_setting('qr_test.owner_device',true) is not null,
  'Owner enrollment is authorized only through its active Owner membership');
RESET ROLE;
SELECT ok((SELECT d.device_type='owner_scanner' AND d.membership_id IS NULL AND d.owner_membership_id=current_setting('qr_test.owner_membership')::uuid
  FROM public.authorized_devices d WHERE d.id=current_setting('qr_test.owner_device')::uuid),
  'Owner device is bound to the real Owner membership without a fabricated Supervisor');
SELECT is((SELECT count(*)::integer FROM public.supervisors WHERE membership_id=current_setting('qr_test.owner_membership')::uuid),0,
  'Owner enrollment does not create a Supervisor profile');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aa530000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"aa530000-0000-4000-8000-000000000001"}',true);
SELECT ok((public.get_owner_scanner_context(current_setting('qr_test.owner_company')::uuid,null,null)->>'branches')::jsonb @> '[{"id":"aa510000-0000-4000-8000-000000000001"},{"id":"aa510000-0000-4000-8000-000000000002"}]'::jsonb,
  'Owner context lists only active branches of its company for explicit selection');
SELECT ok((public.get_owner_scanner_context(current_setting('qr_test.owner_company')::uuid,'aa510000-0000-4000-8000-000000000001','QR050OwnerDeviceBranchOneSyntheticToken43')->>'authorized')::boolean,
  'selected branch context revalidates the Owner device');
SELECT is(public.scan_employee_attendance(current_setting('qr_test.owner_company')::uuid,'qr050-employee-qr-synthetic-A1','123456','QR050OwnerDeviceBranchOneSyntheticToken43')->>'employeeId','aa520000-0000-4000-8000-000000000001',
  'Owner preview reuses the existing QR and required employee PIN validation');
SELECT throws_ok($$SELECT public.scan_employee_attendance(current_setting('qr_test.owner_company')::uuid,'qr050-employee-qr-synthetic-A2','123456','QR050OwnerDeviceBranchOneSyntheticToken43')$$,'42501',NULL,
  'Owner device cannot scan an employee from another branch');
SELECT throws_ok($$SELECT public.scan_employee_attendance('aa500000-0000-4000-8000-000000000002','qr050-employee-qr-synthetic-B1','123456','QR050OwnerDeviceBranchOneSyntheticToken43')$$,'42501',NULL,
  'Owner device cannot change the tenant by supplying another company');
SELECT ok((public.confirm_employee_attendance(current_setting('qr_test.owner_company')::uuid,'qr050-employee-qr-synthetic-A1','123456','QR050OwnerDeviceBranchOneSyntheticToken43','clock_in','aa560000-0000-4000-8000-000000000001')->>'eventId') is not null,
  'Owner confirms attendance through the existing transition and PIN engine');
SELECT is((SELECT ev.recorded_by::text FROM public.attendance_events ev WHERE ev.company_id=current_setting('qr_test.owner_company')::uuid),
  'aa530000-0000-4000-8000-000000000001','Owner event preserves the authenticated actor identity');
RESET ROLE;
SELECT ok((SELECT d.device_type='owner_scanner' FROM public.attendance_events ev JOIN public.authorized_devices d ON d.company_id=ev.company_id AND d.id=ev.device_id
  WHERE ev.company_id=current_setting('qr_test.owner_company')::uuid),
  'attendance event retains the authorized Owner scanner provenance');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aa530000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"aa530000-0000-4000-8000-000000000001"}',true);
SELECT throws_ok($$SELECT public.get_owner_scanner_context('aa500000-0000-4000-8000-000000000002',null,null)$$,'42501',NULL,
  'Owner cannot load another company scanner context');

SELECT set_config('request.jwt.claim.sub','aa530000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"aa530000-0000-4000-8000-000000000003"}',true);
SELECT throws_ok($$SELECT public.scan_employee_attendance(current_setting('qr_test.owner_company')::uuid,'qr050-employee-qr-synthetic-A1','123456','QR050OwnerDeviceBranchOneSyntheticToken43')$$,'42501',NULL,
  'Employee cannot use the Owner scanner device or RPC');

SELECT set_config('request.jwt.claim.sub','aa530000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"aa530000-0000-4000-8000-000000000002"}',true);
SELECT is(public.scan_employee_attendance(current_setting('qr_test.owner_company')::uuid,'qr050-employee-qr-synthetic-A1','123456','qr050-supervisor-device-synthetic')->>'employeeId','aa520000-0000-4000-8000-000000000001',
  'Supervisor retains its existing assigned-branch scanner path');
SELECT is((SELECT count(*)::integer FROM public.attendance_events WHERE company_id=current_setting('qr_test.owner_company')::uuid),1,
  'only the accepted Owner confirmation persists an attendance event');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
