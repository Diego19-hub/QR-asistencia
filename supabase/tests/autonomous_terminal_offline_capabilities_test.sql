BEGIN;
SELECT plan(13);

SELECT ok(NOT has_function_privilege('anon','public.get_autonomous_terminal_offline_manifest(text)','EXECUTE'), 'anon cannot request an offline manifest while capture is suspended');
SELECT ok(NOT has_function_privilege('authenticated','public.get_autonomous_terminal_offline_manifest(text)','EXECUTE'), 'authenticated users cannot request a terminal manifest');
SELECT ok(NOT has_function_privilege('service_role','public.get_autonomous_terminal_offline_manifest(text)','EXECUTE'), 'service_role has no manifest RPC grant');
SELECT ok(NOT EXISTS (
  SELECT 1
    FROM pg_catalog.pg_proc p
    CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
   WHERE p.oid = 'public.get_autonomous_terminal_offline_manifest(text)'::regprocedure
     AND acl.grantee = 0
     AND acl.privilege_type = 'EXECUTE'
), 'PUBLIC has no inherited manifest EXECUTE grant');

INSERT INTO public.companies(id,name,legal_name,require_employee_pin) VALUES
 ('fd600000-0000-4000-8000-000000000001','QR046 offline A','QR046 offline A',false),
 ('fd600000-0000-4000-8000-000000000002','QR046 offline B','QR046 offline B',true);
INSERT INTO public.branches(id,company_id,name,timezone) VALUES
 ('fd610000-0000-4000-8000-000000000001','fd600000-0000-4000-8000-000000000001','QR046 branch A1','America/Mexico_City'),
 ('fd610000-0000-4000-8000-000000000002','fd600000-0000-4000-8000-000000000001','QR046 branch A2','America/Mexico_City'),
 ('fd610000-0000-4000-8000-000000000003','fd600000-0000-4000-8000-000000000002','QR046 branch B','America/Mexico_City');
INSERT INTO public.employees(id,company_id,branch_id,employee_number,first_name,last_name,active) VALUES
 ('fd620000-0000-4000-8000-000000000001','fd600000-0000-4000-8000-000000000001','fd610000-0000-4000-8000-000000000001','A-1','Synthetic','Active A1',true),
 ('fd620000-0000-4000-8000-000000000002','fd600000-0000-4000-8000-000000000001','fd610000-0000-4000-8000-000000000002','A-2','Synthetic','Active A2',true),
 ('fd620000-0000-4000-8000-000000000003','fd600000-0000-4000-8000-000000000002','fd610000-0000-4000-8000-000000000003','B-1','Synthetic','Active B',true),
 ('fd620000-0000-4000-8000-000000000004','fd600000-0000-4000-8000-000000000001','fd610000-0000-4000-8000-000000000001','A-I','Synthetic','Inactive',false);
INSERT INTO private.employee_qr_tokens(employee_id,token_hash) VALUES
 ('fd620000-0000-4000-8000-000000000001',extensions.digest(convert_to(repeat('A',43),'UTF8'),'sha256')),
 ('fd620000-0000-4000-8000-000000000002',extensions.digest(convert_to(repeat('B',43),'UTF8'),'sha256')),
 ('fd620000-0000-4000-8000-000000000003',extensions.digest(convert_to(repeat('C',43),'UTF8'),'sha256')),
 ('fd620000-0000-4000-8000-000000000004',extensions.digest(convert_to(repeat('D',43),'UTF8'),'sha256'));
INSERT INTO public.authorized_devices(id,company_id,branch_id,membership_id,label,device_type) VALUES
 ('fd630000-0000-4000-8000-000000000001','fd600000-0000-4000-8000-000000000001','fd610000-0000-4000-8000-000000000001',NULL,'QR046 terminal A','autonomous_terminal'),
 ('fd630000-0000-4000-8000-000000000002','fd600000-0000-4000-8000-000000000002','fd610000-0000-4000-8000-000000000003',NULL,'QR046 terminal B PIN','autonomous_terminal');
INSERT INTO private.device_token_hashes(device_id,token_hash) VALUES
 ('fd630000-0000-4000-8000-000000000001',extensions.digest(convert_to(repeat('T',43),'UTF8'),'sha256')),
 ('fd630000-0000-4000-8000-000000000002',extensions.digest(convert_to(repeat('U',43),'UTF8'),'sha256'));

SELECT set_config('qr046.manifest_a', public.get_autonomous_terminal_offline_manifest(repeat('T',43))::text, true);
SELECT is(jsonb_array_length(current_setting('qr046.manifest_a')::jsonb->'employees'),1,'manifest includes only active QR credentials from the assigned company and branch');
SELECT ok(NOT ((current_setting('qr046.manifest_a')::jsonb->'employees'->0) ? 'employeeId') AND NOT ((current_setting('qr046.manifest_a')::jsonb->'employees'->0) ? 'name'), 'manifest excludes employee identity and personal details');
SELECT is(current_setting('qr046.manifest_a')::jsonb->'employees'->0->>'qrHash', encode(extensions.digest(convert_to(repeat('A',43),'UTF8'),'sha256'),'hex'), 'manifest contains only the stored QR verifier digest');
SELECT ok(extensions.digest(convert_to(current_setting('qr046.manifest_a')::jsonb->'employees'->0->>'qrHash','UTF8'),'sha256') <> extensions.digest(convert_to(repeat('A',43),'UTF8'),'sha256'), 'manifest digest cannot be replayed as the original QR bearer');
SELECT throws_ok($$SELECT public.get_autonomous_terminal_offline_manifest(repeat('U',43))$$,'55000',NULL,'PIN-required companies cannot obtain offline authorization');
SELECT throws_ok($$SELECT public.get_autonomous_terminal_offline_manifest(repeat('X',43))$$,'42501',NULL,'unknown terminal credentials cannot obtain a manifest');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok($$SELECT public.get_autonomous_terminal_offline_manifest(repeat('T',43))$$,'42501',NULL,'direct anon invocation is denied even for a valid terminal credential');
RESET ROLE;

INSERT INTO public.employees(id,company_id,branch_id,employee_number,first_name,last_name,active)
SELECT md5('qr046-capacity-'||n)::uuid,'fd600000-0000-4000-8000-000000000001','fd610000-0000-4000-8000-000000000001','CAP-'||n,'Synthetic','Capacity',true
  FROM generate_series(1,1000) n;
INSERT INTO private.employee_qr_tokens(employee_id,token_hash)
SELECT id,extensions.digest(convert_to(rpad('Q'||employee_number,43,'Q'),'UTF8'),'sha256')
  FROM public.employees WHERE company_id='fd600000-0000-4000-8000-000000000001' AND employee_number LIKE 'CAP-%';
INSERT INTO public.authorized_devices(id,company_id,branch_id,membership_id,label,device_type)
VALUES ('fd630000-0000-4000-8000-000000000003','fd600000-0000-4000-8000-000000000001','fd610000-0000-4000-8000-000000000001',NULL,'QR046 capacity terminal','autonomous_terminal');
INSERT INTO private.device_token_hashes(device_id,token_hash)
VALUES ('fd630000-0000-4000-8000-000000000003',extensions.digest(convert_to(repeat('V',43),'UTF8'),'sha256'));
SELECT throws_ok($$SELECT public.get_autonomous_terminal_offline_manifest(repeat('V',43))$$,'54000',NULL,'manifest above 1000 eligible employees is rejected without truncation');

UPDATE public.authorized_devices SET active=false,revoked_at=clock_timestamp() WHERE id='fd630000-0000-4000-8000-000000000001';
SELECT throws_ok($$SELECT public.get_autonomous_terminal_offline_manifest(repeat('T',43))$$,'42501',NULL,'revoked terminal cannot renew or issue a manifest');

SELECT * FROM finish();
ROLLBACK;
