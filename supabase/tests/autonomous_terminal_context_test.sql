BEGIN;
SELECT plan(9);

SELECT ok(has_function_privilege('anon','public.get_autonomous_attendance_terminal_context(text)','EXECUTE'), 'anon can validate a terminal pairing credential');
SELECT ok(NOT has_function_privilege('authenticated','public.get_autonomous_attendance_terminal_context(text)','EXECUTE'), 'authenticated users cannot use the terminal context RPC');
SELECT ok(NOT has_function_privilege('service_role','public.get_autonomous_attendance_terminal_context(text)','EXECUTE'), 'service_role receives no context RPC grant');

INSERT INTO public.companies(id,name,legal_name,require_employee_pin)
VALUES ('fc600000-0000-4000-8000-000000000001','QR042 context','QR042 context',true);
INSERT INTO public.branches(id,company_id,name,timezone)
VALUES ('fc610000-0000-4000-8000-000000000001','fc600000-0000-4000-8000-000000000001','QR042 branch','America/Mexico_City');
INSERT INTO public.authorized_devices(id,company_id,branch_id,membership_id,label,device_type)
VALUES ('fc620000-0000-4000-8000-000000000001','fc600000-0000-4000-8000-000000000001','fc610000-0000-4000-8000-000000000001',NULL,'QR042 kiosk','autonomous_terminal');
INSERT INTO private.device_token_hashes(device_id,token_hash)
VALUES ('fc620000-0000-4000-8000-000000000001',extensions.digest(convert_to(repeat('K',43),'UTF8'),'sha256'));

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT is(public.get_autonomous_attendance_terminal_context(repeat('K',43))->>'label','QR042 kiosk','valid credential returns authorized terminal metadata');
SELECT is(public.get_autonomous_attendance_terminal_context(repeat('K',43))->>'branchName','QR042 branch','context is scoped to its assigned branch');
SELECT is(public.get_autonomous_attendance_terminal_context(repeat('K',43))->>'requireEmployeePin','true','context communicates the existing company PIN requirement');
SELECT ok(NOT (public.get_autonomous_attendance_terminal_context(repeat('K',43)) ? 'credential'), 'context response never includes the bearer credential');
SELECT is(public.get_autonomous_attendance_terminal_context(repeat('X',43)),NULL,'unknown credential receives no terminal metadata');
RESET ROLE;
UPDATE public.authorized_devices SET active=false,revoked_at=clock_timestamp() WHERE id='fc620000-0000-4000-8000-000000000001';
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT is(public.get_autonomous_attendance_terminal_context(repeat('K',43)),NULL,'revoked credential receives no terminal metadata');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
