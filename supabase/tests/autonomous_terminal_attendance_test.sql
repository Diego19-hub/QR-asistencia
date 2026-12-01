BEGIN;
SELECT plan(29);

SELECT ok(has_function_privilege('anon','public.scan_autonomous_attendance_terminal(text,text,text)','EXECUTE'), 'anon can call only the credential-scoped terminal scan RPC');
SELECT ok(has_function_privilege('anon','public.confirm_autonomous_attendance_terminal(text,text,text,public.attendance_event_type,uuid,uuid)','EXECUTE'), 'anon can call only the credential-scoped terminal confirmation RPC');
SELECT ok(NOT has_function_privilege('authenticated','public.scan_autonomous_attendance_terminal(text,text,text)','EXECUTE'), 'authenticated application users cannot use the terminal-only entry point');
SELECT ok(NOT has_function_privilege('service_role','public.confirm_autonomous_attendance_terminal(text,text,text,public.attendance_event_type,uuid,uuid)','EXECUTE'), 'service_role receives no terminal scanner grant');
SELECT ok(NOT has_function_privilege('anon','public.scan_employee_attendance(uuid,text,text,text)','EXECUTE'), 'anon cannot call the supervisor scanner RPC directly');
SELECT ok(NOT has_function_privilege('anon','public.confirm_employee_attendance(uuid,text,text,text,public.attendance_event_type,uuid,uuid)','EXECUTE'), 'anon cannot call the supervisor confirmation RPC directly');
SELECT ok(NOT has_function_privilege('anon','private.record_attendance_event(uuid,text,text,public.attendance_event_type,uuid,uuid)','EXECUTE'), 'anon cannot call the internal event writer');
SELECT ok((SELECT is_nullable='YES' FROM information_schema.columns WHERE table_schema='public' AND table_name='attendance_events' AND column_name='recorded_by'), 'event actor can be null for a device-originated event');

INSERT INTO public.companies(id,name,legal_name) VALUES
 ('fc000000-0000-4000-8000-000000000001','QR040 A','QR040 A'),
 ('fc000000-0000-4000-8000-000000000002','QR040 B','QR040 B');
INSERT INTO public.branches(id,company_id,name,timezone) VALUES
 ('fc100000-0000-4000-8000-000000000001','fc000000-0000-4000-8000-000000000001','Terminal A','America/Mexico_City'),
 ('fc100000-0000-4000-8000-000000000002','fc000000-0000-4000-8000-000000000001','Other branch A','America/Mexico_City'),
 ('fc100000-0000-4000-8000-000000000003','fc000000-0000-4000-8000-000000000002','Terminal B','America/Mexico_City');
INSERT INTO public.authorized_devices(id,company_id,branch_id,membership_id,label,device_type) VALUES
 ('fc200000-0000-4000-8000-000000000001','fc000000-0000-4000-8000-000000000001','fc100000-0000-4000-8000-000000000001',NULL,'QR040 active terminal','autonomous_terminal'),
 ('fc200000-0000-4000-8000-000000000002','fc000000-0000-4000-8000-000000000001','fc100000-0000-4000-8000-000000000001',NULL,'QR040 revoked terminal','autonomous_terminal');
INSERT INTO private.device_token_hashes(device_id,token_hash) VALUES
 ('fc200000-0000-4000-8000-000000000001',extensions.digest(convert_to(repeat('T',43),'UTF8'),'sha256')),
 ('fc200000-0000-4000-8000-000000000002',extensions.digest(convert_to(repeat('R',43),'UTF8'),'sha256'));
UPDATE public.authorized_devices SET active=false,revoked_at=clock_timestamp() WHERE id='fc200000-0000-4000-8000-000000000002';
INSERT INTO public.employees(id,company_id,branch_id,employee_number,first_name,last_name) VALUES
 ('fc300000-0000-4000-8000-000000000001','fc000000-0000-4000-8000-000000000001','fc100000-0000-4000-8000-000000000001','QR040-A','Empleado','Terminal'),
 ('fc300000-0000-4000-8000-000000000002','fc000000-0000-4000-8000-000000000001','fc100000-0000-4000-8000-000000000002','QR040-OTHER','Empleado','Otra sucursal'),
 ('fc300000-0000-4000-8000-000000000003','fc000000-0000-4000-8000-000000000002','fc100000-0000-4000-8000-000000000003','QR040-B','Empleado','Otra empresa');
INSERT INTO private.employee_qr_tokens(employee_id,token_hash) VALUES
 ('fc300000-0000-4000-8000-000000000001',extensions.digest(convert_to('qr040-employee-a','UTF8'),'sha256')),
 ('fc300000-0000-4000-8000-000000000002',extensions.digest(convert_to('qr040-employee-other-branch','UTF8'),'sha256')),
 ('fc300000-0000-4000-8000-000000000003',extensions.digest(convert_to('qr040-employee-b','UTF8'),'sha256'));
INSERT INTO public.break_rules(id,company_id,code,name,effective_from,counts_as_work,required)
 VALUES('fc500000-0000-4000-8000-000000000001','fc000000-0000-4000-8000-000000000001','QR040-MEAL','Comida',current_date-30,false,false);

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT is(public.scan_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-a',NULL)->'allowedActions'->0->>'type','clock_in','terminal QR scan returns the existing clock-in transition');
SELECT throws_ok($$SELECT public.confirm_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-a',NULL,'break_end','fc400000-0000-4000-8000-000000000001',NULL)$$,'23514',NULL,'terminal cannot skip the existing attendance transition sequence');
SELECT is(public.confirm_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-a',NULL,'clock_in','fc400000-0000-4000-8000-000000000002',NULL)->>'duplicate','false','terminal creates a valid clock-in using the existing engine');
SELECT is(public.confirm_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-a',NULL,'clock_in','fc400000-0000-4000-8000-000000000002',NULL)->>'duplicate','true','terminal retries return the original event idempotently');
SELECT throws_ok($$SELECT public.confirm_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-a',NULL,'break_end','fc400000-0000-4000-8000-000000000003',NULL)$$,'23514',NULL,'terminal cannot perform a break-end without a break-start');
SELECT is(public.confirm_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-a',NULL,'break_start','fc400000-0000-4000-8000-000000000004','fc500000-0000-4000-8000-000000000001')->>'duplicate','false','terminal uses the existing break-rule and break-start transition');
SELECT is(public.confirm_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-a',NULL,'break_end','fc400000-0000-4000-8000-000000000005',NULL)->>'duplicate','false','terminal can complete the authorized break transition');
SELECT is(public.confirm_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-a',NULL,'clock_out','fc400000-0000-4000-8000-000000000006',NULL)->>'duplicate','false','terminal can complete the existing clock-out transition');
SELECT throws_ok($$SELECT public.scan_autonomous_attendance_terminal(repeat('R',43),'qr040-employee-a',NULL)$$,'42501',NULL,'revoked terminal credential is rejected');
SELECT throws_ok($$SELECT public.confirm_autonomous_attendance_terminal(repeat('X',43),'qr040-employee-a',NULL,'clock_in','fc400000-0000-4000-8000-000000000007',NULL)$$,'42501',NULL,'unknown terminal credentials are rejected');
SELECT throws_ok($$SELECT public.scan_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-other-branch',NULL)$$,'42501',NULL,'employee QR from another branch is rejected');
SELECT throws_ok($$SELECT public.scan_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-b',NULL)$$,'P0002',NULL,'QR belonging to another company is not disclosed to the terminal');
RESET ROLE;
UPDATE public.branches SET active=false WHERE id='fc100000-0000-4000-8000-000000000001';
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok($$SELECT public.scan_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-a',NULL)$$,'42501',NULL,'terminal credential is rejected when its assigned branch becomes inactive');
RESET ROLE;
UPDATE public.branches SET active=true WHERE id='fc100000-0000-4000-8000-000000000001';

SELECT is((SELECT count(*)::integer FROM public.attendance_events WHERE company_id='fc000000-0000-4000-8000-000000000001'),4,'valid flow records exactly four original events');
SELECT is((SELECT count(*)::integer FROM public.attendance_events WHERE company_id='fc000000-0000-4000-8000-000000000001' AND recorded_by IS NULL),4,'terminal events are not falsely attributed to a human');
SELECT is((SELECT count(*)::integer FROM public.attendance_events WHERE company_id='fc000000-0000-4000-8000-000000000001' AND device_id='fc200000-0000-4000-8000-000000000001'),4,'every original event preserves terminal device provenance');
SELECT is((SELECT status::text FROM public.attendance_sessions WHERE company_id='fc000000-0000-4000-8000-000000000001' AND employee_id='fc300000-0000-4000-8000-000000000001'), 'closed','terminal flow updates the normal session state');
SELECT is((SELECT count(*)::integer FROM public.attendance_breaks WHERE company_id='fc000000-0000-4000-8000-000000000001'),1,'terminal break transitions reuse the normal attendance_breaks projection');
SELECT is((SELECT count(*)::integer FROM public.attendance_events WHERE company_id='fc000000-0000-4000-8000-000000000001' AND idempotency_key='fc400000-0000-4000-8000-000000000002'),1,'idempotent retry did not duplicate the original event');

RESET ROLE;
UPDATE public.companies SET require_employee_pin=true WHERE id='fc000000-0000-4000-8000-000000000001';
RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT is(public.scan_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-a',NULL)->>'pinError','pin_not_configured','terminal honors the existing company PIN requirement and does not bypass it');
RESET ROLE;
RESET ROLE;
UPDATE public.companies SET require_employee_pin=false WHERE id='fc000000-0000-4000-8000-000000000001';
UPDATE private.employee_qr_tokens SET revoked_at=clock_timestamp() WHERE employee_id='fc300000-0000-4000-8000-000000000001';
RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok($$SELECT public.scan_autonomous_attendance_terminal(repeat('T',43),'qr040-employee-a',NULL)$$,'P0002',NULL,'revoked employee QR credential is rejected');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
