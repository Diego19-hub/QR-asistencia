BEGIN;
SELECT plan(50);

SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.authorized_devices'::regclass), 'terminal identity uses the existing RLS-protected device table');
SELECT has_column('public', 'authorized_devices', 'device_type', 'devices have an explicit identity type');
SELECT ok((SELECT is_nullable='YES' FROM information_schema.columns WHERE table_schema='public' AND table_name='authorized_devices' AND column_name='membership_id'), 'only supervisor devices require a membership link');
SELECT ok(has_function_privilege('authenticated','public.authorize_autonomous_attendance_terminal(uuid,uuid,text)','EXECUTE'), 'authenticated requests reach the guarded authorization RPC');
SELECT ok(NOT has_function_privilege('anon','public.authorize_autonomous_attendance_terminal(uuid,uuid,text)','EXECUTE'), 'anon cannot authorize terminals');
SELECT ok(NOT has_function_privilege('service_role','public.authorize_autonomous_attendance_terminal(uuid,uuid,text)','EXECUTE'), 'service_role is not granted terminal authorization');
SELECT ok(has_function_privilege('authenticated','public.list_autonomous_attendance_terminals(uuid)','EXECUTE'), 'authenticated requests reach the guarded terminal list RPC');
SELECT ok(has_function_privilege('authenticated','public.revoke_autonomous_attendance_terminal(uuid,uuid)','EXECUTE'), 'authenticated requests reach the guarded revocation RPC');
SELECT ok(NOT has_function_privilege('anon','public.revoke_autonomous_attendance_terminal(uuid,uuid)','EXECUTE'), 'anon cannot revoke terminals');
SELECT ok(NOT has_function_privilege('service_role','public.revoke_autonomous_attendance_terminal(uuid,uuid)','EXECUTE'), 'service_role is not granted terminal revocation');

INSERT INTO public.companies(id,name,legal_name) VALUES
 ('fa000000-0000-4000-8000-000000000001','Terminal synthetic A','Terminal synthetic A'),
 ('fa000000-0000-4000-8000-000000000002','Terminal synthetic B','Terminal synthetic B');
INSERT INTO public.branches(id,company_id,name,timezone) VALUES
 ('fa100000-0000-4000-8000-000000000001','fa000000-0000-4000-8000-000000000001','Terminal A active','America/Mexico_City'),
 ('fa100000-0000-4000-8000-000000000002','fa000000-0000-4000-8000-000000000002','Terminal B active','America/Mexico_City'),
 ('fa100000-0000-4000-8000-000000000003','fa000000-0000-4000-8000-000000000001','Terminal A inactive','America/Mexico_City');
UPDATE public.branches SET active=false WHERE id='fa100000-0000-4000-8000-000000000003';
INSERT INTO auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at) VALUES
 ('fa200000-0000-4000-8000-000000000001','authenticated','authenticated','terminal-owner-a@example.invalid','','now()','now()','now()'),
 ('fa200000-0000-4000-8000-000000000002','authenticated','authenticated','terminal-admin-b@example.invalid','','now()','now()','now()'),
 ('fa200000-0000-4000-8000-000000000003','authenticated','authenticated','terminal-supervisor-a@example.invalid','','now()','now()','now()'),
 ('fa200000-0000-4000-8000-000000000004','authenticated','authenticated','terminal-employee-a@example.invalid','','now()','now()','now()'),
 ('fa200000-0000-4000-8000-000000000005','authenticated','authenticated','terminal-inactive-admin-a@example.invalid','','now()','now()','now()');
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
INSERT INTO public.company_memberships(id,company_id,user_id,role,active) VALUES
 ('fa300000-0000-4000-8000-000000000001','fa000000-0000-4000-8000-000000000001','fa200000-0000-4000-8000-000000000001','owner',true),
 ('fa300000-0000-4000-8000-000000000002','fa000000-0000-4000-8000-000000000002','fa200000-0000-4000-8000-000000000002','owner',true),
 ('fa300000-0000-4000-8000-000000000003','fa000000-0000-4000-8000-000000000001','fa200000-0000-4000-8000-000000000003','supervisor',true),
 ('fa300000-0000-4000-8000-000000000004','fa000000-0000-4000-8000-000000000001','fa200000-0000-4000-8000-000000000004','employee',true),
 ('fa300000-0000-4000-8000-000000000005','fa000000-0000-4000-8000-000000000001','fa200000-0000-4000-8000-000000000005','owner',false);
INSERT INTO public.supervisors(company_id,membership_id) VALUES
 ('fa000000-0000-4000-8000-000000000001','fa300000-0000-4000-8000-000000000003');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"fa200000-0000-4000-8000-000000000001"}',true);
SELECT set_config('terminal.created', public.authorize_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000001','fa100000-0000-4000-8000-000000000001','Front desk A')::text, true);
SELECT ok((current_setting('terminal.created')::jsonb->>'credential') ~ '^[A-Za-z0-9_-]{43}$', 'authorized terminal receives one 256-bit URL-safe credential');
SELECT ok((current_setting('terminal.created')::jsonb->>'id') IS NOT NULL, 'terminal has a persistent device identity');
SELECT is(jsonb_array_length(public.list_autonomous_attendance_terminals('fa000000-0000-4000-8000-000000000001')),1,'owner can list terminal metadata in the authorized company');
SELECT ok(NOT ((public.list_autonomous_attendance_terminals('fa000000-0000-4000-8000-000000000001')->0) ? 'credential'), 'terminal listing never returns credentials');
RESET ROLE;
SELECT is((SELECT device_type FROM public.authorized_devices WHERE id=(current_setting('terminal.created')::jsonb->>'id')::uuid),'autonomous_terminal','terminal is distinguished from supervisor devices');
SELECT is((SELECT membership_id FROM public.authorized_devices WHERE id=(current_setting('terminal.created')::jsonb->>'id')::uuid),NULL::uuid,'terminal identity does not impersonate a supervisor membership');
SELECT is((SELECT branch_id FROM public.authorized_devices WHERE id=(current_setting('terminal.created')::jsonb->>'id')::uuid),'fa100000-0000-4000-8000-000000000001'::uuid,'terminal is bound to its requested branch');
SELECT is((SELECT token_hash FROM private.device_token_hashes WHERE device_id=(current_setting('terminal.created')::jsonb->>'id')::uuid),extensions.digest(convert_to(current_setting('terminal.created')::jsonb->>'credential','UTF8'),'sha256'),'database stores only the credential digest');
SELECT is((SELECT count(*)::integer FROM public.audit_log WHERE entity_table='authorized_devices' AND entity_id=(current_setting('terminal.created')::jsonb->>'id')::uuid AND actor_user_id='fa200000-0000-4000-8000-000000000001' AND after_data->>'device_type'='autonomous_terminal'),1,'authorization is attributed and audited without storing the secret');
SELECT ok(NOT (SELECT after_data ? 'credential' FROM public.audit_log WHERE entity_table='authorized_devices' AND entity_id=(current_setting('terminal.created')::jsonb->>'id')::uuid),'audit data contains no raw terminal credential');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"fa200000-0000-4000-8000-000000000001"}',true);
SELECT is((SELECT count(*)::integer FROM public.authorized_devices WHERE id=(current_setting('terminal.created')::jsonb->>'id')::uuid),0,'terminal metadata is hidden from direct table access');
SELECT throws_ok($$INSERT INTO public.authorized_devices(company_id,branch_id,membership_id,label,device_type) VALUES ('fa000000-0000-4000-8000-000000000001','fa100000-0000-4000-8000-000000000001',null,'direct insert','autonomous_terminal')$$,'42501',NULL,'direct terminal insertion is denied by RLS');
WITH changed AS (UPDATE public.authorized_devices SET active=false,revoked_at=now() WHERE id=(current_setting('terminal.created')::jsonb->>'id')::uuid RETURNING id)
SELECT is((SELECT count(*)::integer FROM changed),0,'direct terminal update cannot revoke or mutate it');
WITH deleted AS (DELETE FROM public.authorized_devices WHERE id=(current_setting('terminal.created')::jsonb->>'id')::uuid RETURNING id)
SELECT is((SELECT count(*)::integer FROM deleted),0,'direct terminal deletion is denied');
SELECT is((public.list_autonomous_attendance_terminals('fa000000-0000-4000-8000-000000000001')->0->>'active'),'true','direct update and delete attempts leave terminal active');
SELECT throws_ok($$SELECT public.authorize_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000002','fa100000-0000-4000-8000-000000000002','foreign')$$,'42501',NULL,'owner cannot authorize a terminal in another company');
SELECT throws_ok($$SELECT public.authorize_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000001','fa100000-0000-4000-8000-000000000002','foreign branch')$$,'P0002',NULL,'company and branch must match');
SELECT throws_ok($$SELECT public.authorize_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000001','fa100000-0000-4000-8000-000000000003','inactive branch')$$,'P0002',NULL,'inactive branches cannot receive terminals');
SELECT throws_ok($$SELECT public.authorize_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000001','fa100000-0000-4000-8000-000000000001','   ')$$,'22023',NULL,'blank terminal labels are rejected');
SELECT throws_ok($$SELECT public.list_autonomous_attendance_terminals('fa000000-0000-4000-8000-000000000002')$$,'42501',NULL,'cross-company terminal listing is denied');
SELECT is((SELECT count(*)::integer FROM public.authorized_devices WHERE company_id='fa000000-0000-4000-8000-000000000002'),0,'denied cross-company operations create no terminal');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"fa200000-0000-4000-8000-000000000003"}',true);
SELECT throws_ok($$SELECT public.authorize_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000001','fa100000-0000-4000-8000-000000000001','supervisor')$$,'42501',NULL,'supervisor cannot authorize terminals');
SELECT throws_ok($$SELECT public.revoke_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000001',(current_setting('terminal.created')::jsonb->>'id')::uuid)$$,'42501',NULL,'supervisor cannot revoke terminals');
SELECT throws_ok($$SELECT public.list_autonomous_attendance_terminals('fa000000-0000-4000-8000-000000000001')$$,'42501',NULL,'supervisor cannot inspect terminal administration');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"fa200000-0000-4000-8000-000000000004"}',true);
SELECT throws_ok($$SELECT public.authorize_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000001','fa100000-0000-4000-8000-000000000001','employee')$$,'42501',NULL,'employee cannot authorize terminals');
SELECT throws_ok($$SELECT public.list_autonomous_attendance_terminals('fa000000-0000-4000-8000-000000000001')$$,'42501',NULL,'employee cannot inspect terminal administration');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"fa200000-0000-4000-8000-000000000005"}',true);
SELECT throws_ok($$SELECT public.authorize_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000001','fa100000-0000-4000-8000-000000000001','inactive admin')$$,'42501',NULL,'inactive admin membership cannot authorize terminals');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"fa200000-0000-4000-8000-000000000002"}',true);
SELECT set_config('terminal.foreign_created', public.authorize_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000002','fa100000-0000-4000-8000-000000000002','Front desk B')::text, true);
SELECT ok((current_setting('terminal.foreign_created')::jsonb->>'id') IS NOT NULL,'admin can authorize terminal in their own company');
SELECT is(jsonb_array_length(public.list_autonomous_attendance_terminals('fa000000-0000-4000-8000-000000000002')),1,'admin listing stays within its company');
SELECT throws_ok($$SELECT public.revoke_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000001',(current_setting('terminal.created')::jsonb->>'id')::uuid)$$,'42501',NULL,'admin B cannot revoke a terminal in company A');
SELECT is((public.list_autonomous_attendance_terminals('fa000000-0000-4000-8000-000000000002')->0->>'active'),'true','cross-company revocation denial leaves own terminal active');
SELECT lives_ok($$SELECT public.revoke_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000002',(current_setting('terminal.foreign_created')::jsonb->>'id')::uuid)$$,'admin can revoke terminal in own company');
RESET ROLE;
SELECT is((SELECT active FROM public.authorized_devices WHERE id=(current_setting('terminal.foreign_created')::jsonb->>'id')::uuid),false,'revocation disables the terminal');
SELECT ok((SELECT revoked_at IS NOT NULL FROM public.authorized_devices WHERE id=(current_setting('terminal.foreign_created')::jsonb->>'id')::uuid),'revocation timestamp is retained');
SELECT is((SELECT count(*)::integer FROM public.audit_log WHERE entity_table='authorized_devices' AND entity_id=(current_setting('terminal.foreign_created')::jsonb->>'id')::uuid AND actor_user_id='fa200000-0000-4000-8000-000000000002' AND before_data->>'active'='true' AND after_data->>'active'='false'),1,'revocation is attributed and audited');
SELECT ok((SELECT count(*)=1 FROM private.device_token_hashes WHERE device_id=(current_setting('terminal.foreign_created')::jsonb->>'id')::uuid),'revoked credential remains a hash tombstone and cannot be reused');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"fa200000-0000-4000-8000-000000000002"}',true);
SELECT is((public.list_autonomous_attendance_terminals('fa000000-0000-4000-8000-000000000002')->0->>'active'),'false','admin listing reports revoked state without token');
SELECT throws_ok($$SELECT public.revoke_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000002','fa400000-0000-4000-8000-000000000099')$$,'P0002',NULL,'unknown terminal id cannot be revoked');
RESET ROLE;

SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT public.authorize_autonomous_attendance_terminal('fa000000-0000-4000-8000-000000000001','fa100000-0000-4000-8000-000000000001','anon')$$,'42501',NULL,'anon invocation is denied at the function ACL');
RESET ROLE;
SELECT is((SELECT count(*)::integer FROM public.authorized_devices WHERE device_type='autonomous_terminal'),2,'revoked terminal identity persists and no unauthorized terminal was created');

SELECT * FROM finish();
ROLLBACK;
