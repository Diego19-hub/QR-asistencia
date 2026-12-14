BEGIN;
SELECT plan(54);

-- Static audit of the effective application SECURITY DEFINER catalog in the
-- current isolated schema, including the reviewed scanner auto-authorization RPC.
-- Attendance and PIN RPCs are inspected here only.
SELECT is((SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE p.prosecdef AND p.prokind='f' AND n.nspname IN ('public','private')),127,
  'effective application catalog contains 127 SECURITY DEFINER functions including QR-073.19 overtime authorization guard');
SELECT ok(NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE p.prosecdef AND p.prokind='f' AND n.nspname IN ('public','private')
    AND pg_get_userbyid(p.proowner)<>'postgres'),
  'all application SECURITY DEFINER functions are owned by postgres');
SELECT ok(NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE p.prosecdef AND p.prokind='f' AND n.nspname IN ('public','private')
    AND NOT coalesce(p.proconfig,'{}'::text[]) @> ARRAY['search_path=""']),
  'all application SECURITY DEFINER functions pin an empty search_path');
SELECT ok((SELECT count(*)=4 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE p.prosecdef AND p.prokind='f' AND n.nspname='public' AND has_function_privilege('anon',p.oid,'EXECUTE'))
  AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE p.prosecdef AND p.prokind='f' AND n.nspname IN ('public','private')
      AND has_function_privilege('anon',p.oid,'EXECUTE')
      AND p.proname NOT IN ('scan_autonomous_attendance_terminal','confirm_autonomous_attendance_terminal',
        'get_autonomous_attendance_terminal_context','preview_company_user_share_invitation'))
  AND NOT has_function_privilege('anon','public.get_autonomous_terminal_offline_manifest(text)','EXECUTE'),
  'anon EXECUTE is limited to scan, confirm, terminal context and validated share preview; the offline manifest stays blocked');
SELECT ok(NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  WHERE p.prosecdef AND p.prokind='f' AND n.nspname IN ('public','private')
    AND a.grantee=0 AND a.privilege_type='EXECUTE'),
  'PUBLIC has no direct EXECUTE grant on application SECURITY DEFINER functions');
SELECT ok(NOT has_function_privilege('authenticated','private.attendance_correction_application_pending_reason(uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','private.attendance_correction_application_pending_reason(uuid)','EXECUTE')
  AND NOT has_function_privilege('service_role','private.attendance_correction_application_pending_reason(uuid)','EXECUTE')
  AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
    WHERE n.nspname='private' AND p.proname='attendance_correction_application_pending_reason'
      AND p.prosecdef AND acl.grantee=0 AND acl.privilege_type='EXECUTE')
  AND NOT has_function_privilege('authenticated','private.notify_owner_direct_attendance()','EXECUTE')
  AND NOT has_function_privilege('anon','private.notify_owner_direct_attendance()','EXECUTE')
  AND NOT has_function_privilege('service_role','private.notify_owner_direct_attendance()','EXECUTE')
  AND (SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] AND pg_get_userbyid(proowner)='postgres'
    FROM pg_proc WHERE oid='private.notify_owner_direct_attendance()'::regprocedure),
  'bilateral detail helper and direct-attendance notification trigger cannot be called directly and the trigger pins its SECURITY DEFINER boundary');
SELECT is((SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE p.prosecdef AND p.prokind='f' AND n.nspname='public'
    AND has_function_privilege('authenticated',p.oid,'EXECUTE')),67,
  'the 67 authenticated public RPCs include Owner capture, exact acknowledgement and minimal status projection');
SELECT ok((SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid='public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb)'::regprocedure)
  AND (SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid='public.acknowledge_owner_direct_attendance(uuid,integer,text)'::regprocedure)
  AND (SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid='public.owner_direct_acknowledgement_statuses(uuid,uuid[])'::regprocedure)
  AND NOT has_function_privilege('anon','public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb)','EXECUTE')
  AND NOT has_function_privilege('anon','public.acknowledge_owner_direct_attendance(uuid,integer,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.owner_direct_acknowledgement_statuses(uuid,uuid[])','EXECUTE')
  AND NOT has_function_privilege('service_role','public.owner_direct_acknowledgement_statuses(uuid,uuid[])','EXECUTE'),
  'Owner capture, Employee acknowledgement and the narrow status projection pin search_path and require authenticated callers');
SELECT ok((SELECT count(*)=8 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE p.prosecdef AND p.prokind='f' AND n.nspname='private'
    AND has_function_privilege('authenticated',p.oid,'EXECUTE')
    AND p.proname IN ('can_access_branch','can_manage_branch','has_company_permission','is_company_owner','review_attendance_adjustment',
      'user_can_access_attendance_notification','attendance_labor_day_classifications','respond_to_attendance_correction'))
  AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE p.prosecdef AND p.prokind='f' AND n.nspname='private'
      AND has_function_privilege('authenticated',p.oid,'EXECUTE')
      AND p.proname NOT IN ('can_access_branch','can_manage_branch','has_company_permission','is_company_owner','review_attendance_adjustment',
        'user_can_access_attendance_notification','attendance_labor_day_classifications','respond_to_attendance_correction')),
  'authenticated EXECUTE in private is limited to policy helpers and explicitly scoped notification, classification, review, and correction-response RPCs');
SELECT ok(has_function_privilege('service_role','private.bootstrap_first_company(uuid,uuid,text,text,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','private.bootstrap_first_company(uuid,uuid,text,text,text)','EXECUTE'),
  'initial company bootstrap is service_role-only');
SELECT ok(NOT has_function_privilege('anon','private.verify_employee_pin(uuid,uuid,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','private.verify_employee_pin(uuid,uuid,text)','EXECUTE')
  AND NOT has_function_privilege('service_role','private.verify_employee_pin(uuid,uuid,text)','EXECUTE'),
  'PIN verifier has no direct client or service-role EXECUTE grant (static inspection only)');
SELECT ok(NOT has_function_privilege('authenticated','private.record_attendance_event(uuid,text,text,public.attendance_event_type,uuid,uuid)','EXECUTE'),
  'internal attendance event writer has no direct authenticated EXECUTE grant (static inspection only)');
SELECT ok((SELECT has_schema_privilege('authenticated','private','USAGE'))
  AND NOT has_schema_privilege('anon','private','USAGE'),
  'private schema is usable only by authenticated/service-side roles, not anonymous users');
SELECT ok((SELECT count(*)=0 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind='v'
    AND NOT coalesce(c.reloptions,'{}'::text[]) @> ARRAY['security_invoker=true']),
  'all public views use security_invoker semantics');
SELECT ok(NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind='r' AND NOT c.relrowsecurity),
  'every public table has RLS enabled');
SELECT ok(NOT has_function_privilege('anon','public.consume_report_export_quota(uuid)','EXECUTE'),
  'anonymous role cannot call the stateful report-quota RPC');

INSERT INTO public.companies(id,name,legal_name) VALUES
 ('f8100000-0000-4000-8000-000000000001','QR8 synthetic company A','QA legal name - QR8 synthetic company A'),
 ('f8100000-0000-4000-8000-000000000002','QR8 synthetic company B','QA legal name - QR8 synthetic company B');
INSERT INTO auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at) VALUES
 ('f8200000-0000-4000-8000-000000000001','authenticated','authenticated','qr8-admin-a@example.invalid','','now()','now()','now()'),
 ('f8200000-0000-4000-8000-000000000002','authenticated','authenticated','qr8-admin-b@example.invalid','','now()','now()','now()'),
 ('f8200000-0000-4000-8000-000000000003','authenticated','authenticated','qr8-employee-a@example.invalid','','now()','now()','now()'),
 ('f8200000-0000-4000-8000-000000000004','authenticated','authenticated','qr8-inactive-admin-a@example.invalid','','now()','now()','now()'),
 ('f8200000-0000-4000-8000-000000000005','authenticated','authenticated','qr8-multi-admin@example.invalid','','now()','now()','now()'),
 ('f8200000-0000-4000-8000-000000000006','authenticated','authenticated','qr8-owner-a@example.invalid','','now()','now()','now()'),
 ('f8200000-0000-4000-8000-000000000007','authenticated','authenticated','qr8-supervisor-a@example.invalid','','now()','now()','now()');
SELECT set_config('request.jwt.claims','{"role":"service_role","sub":"f8200000-0000-4000-8000-000000000006"}',true);
INSERT INTO public.company_memberships(id,company_id,user_id,role,active) VALUES
 ('f8300000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000001','f8200000-0000-4000-8000-000000000001','owner',true),
 ('f8300000-0000-4000-8000-000000000002','f8100000-0000-4000-8000-000000000002','f8200000-0000-4000-8000-000000000002','owner',true),
 ('f8300000-0000-4000-8000-000000000003','f8100000-0000-4000-8000-000000000001','f8200000-0000-4000-8000-000000000003','employee',true),
 ('f8300000-0000-4000-8000-000000000004','f8100000-0000-4000-8000-000000000001','f8200000-0000-4000-8000-000000000004','owner',false),
 ('f8300000-0000-4000-8000-000000000005','f8100000-0000-4000-8000-000000000001','f8200000-0000-4000-8000-000000000005','owner',true),
 ('f8300000-0000-4000-8000-000000000006','f8100000-0000-4000-8000-000000000002','f8200000-0000-4000-8000-000000000005','owner',true),
 ('f8300000-0000-4000-8000-000000000007','f8100000-0000-4000-8000-000000000001','f8200000-0000-4000-8000-000000000006','owner',true),
 ('f8300000-0000-4000-8000-000000000008','f8100000-0000-4000-8000-000000000001','f8200000-0000-4000-8000-000000000007','supervisor',true);
UPDATE public.company_memberships SET active=false WHERE id='f8300000-0000-4000-8000-000000000004';
SELECT set_config('request.jwt.claims','{}',true);
INSERT INTO public.branches(id,company_id,name,timezone,active) VALUES
 ('f8400000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000001','QR8 synthetic branch A','America/Mexico_City',true),
 ('f8400000-0000-4000-8000-000000000002','f8100000-0000-4000-8000-000000000002','QR8 synthetic branch B','America/Mexico_City',true);
INSERT INTO public.employees(id,company_id,branch_id,employee_number,first_name,last_name,auth_user_id,active)
VALUES ('f8500000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','QR8-DIRECT-1','Synthetic','Employee','f8200000-0000-4000-8000-000000000003',true),
 ('f8500000-0000-4000-8000-000000000002','f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','QR8-DIRECT-2','Synthetic','Employee 2',null,true);
INSERT INTO public.schedule_assignments(id,company_id,employee_id,template_id,branch_id,starts_on,ends_on,timezone,kind,planned_start_local,planned_end_local,planned_minutes)
VALUES ('f8700000-0000-4000-8000-000000000003','f8100000-0000-4000-8000-000000000001',
  'f8500000-0000-4000-8000-000000000002',NULL,'f8400000-0000-4000-8000-000000000001',
  '2026-01-05','2026-01-05','America/Los_Angeles','fixed','22:00','06:00',480);
INSERT INTO public.supervisors(company_id,membership_id) VALUES
 ('f8100000-0000-4000-8000-000000000001','f8300000-0000-4000-8000-000000000008');
INSERT INTO public.supervisor_branches(company_id,membership_id,branch_id) VALUES
 ('f8100000-0000-4000-8000-000000000001','f8300000-0000-4000-8000-000000000008','f8400000-0000-4000-8000-000000000001');
INSERT INTO public.membership_permission_overrides(company_id,membership_id,permission_code,allowed)
 VALUES ('f8100000-0000-4000-8000-000000000001','f8300000-0000-4000-8000-000000000001','reports.read',false),
 ('f8100000-0000-4000-8000-000000000001','f8300000-0000-4000-8000-000000000001','attendance.record_direct',false);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000006"}',true);
SELECT is(public.current_user_has_company_permission('f8100000-0000-4000-8000-000000000001','attendance.record_direct'),true,
  'active Owner without a denying override has the direct attendance permission used by the preview route');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000001"}',true);
SELECT is(public.current_user_has_company_permission('f8100000-0000-4000-8000-000000000001','attendance.record_direct'),false,
  'active Owner with an explicit denying override is rejected by the same effective permission check');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000007"}',true);
SELECT is(public.current_user_has_company_permission('f8100000-0000-4000-8000-000000000001','attendance.record_direct'),false,
  'active Supervisor cannot prepare or register direct attendance');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000003"}',true);
SELECT is(public.current_user_has_company_permission('f8100000-0000-4000-8000-000000000001','attendance.record_direct'),false,
  'active Employee cannot prepare or register direct attendance');
RESET ROLE;

-- Fixture rows are seeded locally; RPC calls below execute as anon or
-- authenticated with synthetic JWT claims. Denials are checked before the
-- quota table changes; the transaction is rolled back.
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok($$SELECT * FROM public.consume_report_export_quota('f8100000-0000-4000-8000-000000000001')$$,'42501',NULL,
  'anonymous invocation is rejected');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000001"}',true);
SELECT throws_ok($$SELECT * FROM public.consume_report_export_quota('f8100000-0000-4000-8000-000000000001')$$,'42501',NULL,
  'company A admin with reports.read explicitly revoked is rejected');
RESET ROLE;
SELECT is((SELECT count(*)::integer FROM private.report_export_rate_limits WHERE user_id='f8200000-0000-4000-8000-000000000001'),0,
  'explicit permission denial creates no quota row');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000002"}',true);
SELECT throws_ok($$SELECT * FROM public.consume_report_export_quota('f8100000-0000-4000-8000-000000000001')$$,'42501',NULL,
  'company B admin cannot consume company A quota');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000003"}',true);
SELECT throws_ok($$SELECT * FROM public.consume_report_export_quota('f8100000-0000-4000-8000-000000000001')$$,'42501',NULL,
  'employee role cannot consume report-export quota');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000004"}',true);
SELECT throws_ok($$SELECT * FROM public.consume_report_export_quota('f8100000-0000-4000-8000-000000000001')$$,'42501',NULL,
  'inactive admin membership cannot consume report-export quota');
RESET ROLE;
SELECT is((SELECT count(*)::integer FROM private.report_export_rate_limits
  WHERE user_id IN ('f8200000-0000-4000-8000-000000000002','f8200000-0000-4000-8000-000000000003','f8200000-0000-4000-8000-000000000004')),0,
  'cross-company, wrong-role, and inactive-membership denials create no quota rows');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000005"}',true);
SELECT is((SELECT allowed FROM public.consume_report_export_quota('f8100000-0000-4000-8000-000000000001')),true,
  'multi-company admin can consume quota in company A with active authorization');
SELECT is((SELECT allowed FROM public.consume_report_export_quota('f8100000-0000-4000-8000-000000000002')),true,
  'same user can independently consume quota in company B with active authorization');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000006"}',true);
SELECT is((SELECT allowed FROM public.consume_report_export_quota('f8100000-0000-4000-8000-000000000001')),true,
  'owner A retains authorized access to its company quota');
RESET ROLE;
SELECT is((SELECT count(*)::integer FROM private.report_export_rate_limits WHERE user_id='f8200000-0000-4000-8000-000000000005'),2,
  'authorized multi-company calls create one isolated quota row per company');
SELECT is((SELECT count(*)::integer FROM private.report_export_rate_limits WHERE user_id='f8200000-0000-4000-8000-000000000006'),1,
  'owner quota access creates only its authorized company row');

-- Owner-direct records use the same immutable event pipeline as QR while
-- keeping their actor/source and exact Employee acknowledgement version.
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000006"}',true);
SELECT lives_ok($$SELECT public.create_owner_direct_attendance_batch(
 'f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','f8600000-0000-4000-8000-000000000001',
 '[{"employeeId":"f8500000-0000-4000-8000-000000000001","workDate":"2026-01-05","ownerConfirmed":true,"scheduleTemplateConfirmed":false,"events":[{"eventType":"clock_in","occurredAt":"2026-01-05T09:00:00-06:00"},{"eventType":"clock_out","occurredAt":"2026-01-05T17:00:00-06:00"}]}]'::jsonb)$$,
 'active Owner with direct-record permission creates explicit completed movements');
RESET ROLE;
SELECT ok((SELECT count(*)=1 FROM public.attendance_owner_direct_entries x WHERE x.employee_id='f8500000-0000-4000-8000-000000000001'
  AND x.created_by='f8200000-0000-4000-8000-000000000006' AND NOT x.schedule_template_confirmed)
  AND (SELECT count(*)=2 FROM public.attendance_events e JOIN public.attendance_sessions s ON s.company_id=e.company_id AND s.id=e.session_id
    WHERE s.employee_id='f8500000-0000-4000-8000-000000000001' AND s.origin_kind='owner_direct' AND e.device_id IS NULL
      AND e.recorded_by='f8200000-0000-4000-8000-000000000006' AND e.metadata->>'source_kind'='owner_direct'), 'captured movements retain Owner attribution and do not masquerade as QR device events');
SELECT is((SELECT effective_work_minutes FROM public.attendance_session_totals WHERE employee_id='f8500000-0000-4000-8000-000000000001'),480,
  'direct capture flows through the ordinary attendance totals calculation');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000006"}',true);
SELECT lives_ok($$SELECT public.create_owner_direct_attendance_batch(
 'f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','f8600000-0000-4000-8000-000000000010',
 '[{"employeeId":"f8500000-0000-4000-8000-000000000002","workDate":"2026-01-05","ownerConfirmed":true,"scheduleTemplateConfirmed":true,"events":[{"eventType":"clock_in","occurredAt":"2026-01-05T22:00:00-08:00"},{"eventType":"clock_out","occurredAt":"2026-01-06T06:00:00-08:00"}]}]'::jsonb)$$,
 'historical assignment timezone governs an overnight direct capture across the branch-local date boundary');
RESET ROLE;
SELECT ok((SELECT s.timezone='America/Los_Angeles'
      AND s.local_work_date='2026-01-05'
      AND s.scheduled_start_at='2026-01-06 06:00:00+00'::timestamptz
      AND s.scheduled_end_at='2026-01-06 14:00:00+00'::timestamptz
      AND t.effective_work_minutes=480
    FROM public.attendance_sessions s
    JOIN public.attendance_session_totals t ON t.company_id=s.company_id AND t.session_id=s.id
    WHERE s.employee_id='f8500000-0000-4000-8000-000000000002' AND s.local_work_date='2026-01-05'),
  'stored timezone, work date, planned overnight bounds and effective time use the historical assignment zone');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000006"}',true);
SELECT lives_ok($$SELECT public.create_owner_direct_attendance_batch(
 'f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','f8600000-0000-4000-8000-000000000001',
 '[{"employeeId":"f8500000-0000-4000-8000-000000000001","workDate":"2026-01-05","ownerConfirmed":true,"scheduleTemplateConfirmed":false,"events":[{"eventType":"clock_in","occurredAt":"2026-01-05T09:00:00-06:00"},{"eventType":"clock_out","occurredAt":"2026-01-05T17:00:00-06:00"}]}]'::jsonb)$$,
 'same idempotency request and exact payload safely replays');
SELECT throws_ok($$SELECT public.create_owner_direct_attendance_batch(
 'f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','f8600000-0000-4000-8000-000000000002',
 '[{"employeeId":"f8500000-0000-4000-8000-000000000001","workDate":"2026-01-05","ownerConfirmed":true,"scheduleTemplateConfirmed":false,"events":[{"eventType":"clock_in","occurredAt":"2026-01-05T09:00:00-06:00"},{"eventType":"clock_out","occurredAt":"2026-01-05T17:00:00-06:00"}]}]'::jsonb)$$,'23505',NULL,
 'different request cannot create a duplicate employee/day');
SELECT throws_ok($$SELECT public.create_owner_direct_attendance_batch(
 'f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000002','f8600000-0000-4000-8000-000000000003',
 '[{"employeeId":"f8500000-0000-4000-8000-000000000001","workDate":"2026-01-05","ownerConfirmed":true,"scheduleTemplateConfirmed":false,"events":[{"eventType":"clock_in","occurredAt":"2026-01-05T09:00:00-06:00"},{"eventType":"clock_out","occurredAt":"2026-01-05T17:00:00-06:00"}]}]'::jsonb)$$,'42501',NULL,
 'Owner cannot cross into a branch belonging to another company');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000007"}',true);
SELECT throws_ok($$SELECT public.create_owner_direct_attendance_batch(
 'f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','f8600000-0000-4000-8000-000000000004',
 '[{"employeeId":"f8500000-0000-4000-8000-000000000002","workDate":"2026-01-06","ownerConfirmed":true,"scheduleTemplateConfirmed":false,"events":[{"eventType":"clock_in","occurredAt":"2026-01-06T09:00:00-06:00"},{"eventType":"clock_out","occurredAt":"2026-01-06T17:00:00-06:00"}]}]'::jsonb)$$,'42501',NULL,
 'Supervisor membership cannot use the Owner-only direct capture');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000003"}',true);
SELECT throws_ok($$SELECT public.create_owner_direct_attendance_batch(
 'f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','f8600000-0000-4000-8000-000000000005',
 '[{"employeeId":"f8500000-0000-4000-8000-000000000002","workDate":"2026-01-06","ownerConfirmed":true,"scheduleTemplateConfirmed":false,"events":[{"eventType":"clock_in","occurredAt":"2026-01-06T09:00:00-06:00"},{"eventType":"clock_out","occurredAt":"2026-01-06T17:00:00-06:00"}]}]'::jsonb)$$,'42501',NULL,
 'Employee membership cannot use the Owner-only direct capture');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000001"}',true);
SELECT throws_ok($$SELECT public.create_owner_direct_attendance_batch(
 'f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','f8600000-0000-4000-8000-000000000006',
 '[{"employeeId":"f8500000-0000-4000-8000-000000000002","workDate":"2026-01-06","ownerConfirmed":true,"scheduleTemplateConfirmed":false,"events":[{"eventType":"clock_in","occurredAt":"2026-01-06T09:00:00-06:00"},{"eventType":"clock_out","occurredAt":"2026-01-06T17:00:00-06:00"}]}]'::jsonb)$$,'42501',NULL,
 'Owner permission override is enforced even for an active Owner membership');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000006"}',true);
SELECT throws_ok($$SELECT public.create_owner_direct_attendance_batch(
 'f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','f8600000-0000-4000-8000-000000000009',
 '[{"employeeId":"f8500000-0000-4000-8000-000000000002","workDate":"2026-01-06","ownerConfirmed":true,"scheduleTemplateConfirmed":true,"events":[{"eventType":"clock_in","occurredAt":"2026-01-06T09:00:00-06:00"},{"eventType":"clock_out","occurredAt":"2026-01-06T17:00:00-06:00"}]}]'::jsonb)$$,'22023',NULL,
 'Owner cannot claim a confirmed historical template when the employee has no assignment');
RESET ROLE;
SELECT is((SELECT count(*)::integer FROM public.attendance_sessions WHERE origin_kind='owner_direct'),1,
  'duplicate and unauthorized attempts create no attendance sessions');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000003"}',true);
SELECT ok((SELECT count(*)=1 FROM public.owner_direct_acknowledgement_statuses(
    'f8100000-0000-4000-8000-000000000001',ARRAY[(SELECT session_id FROM public.attendance_session_totals
      WHERE employee_id='f8500000-0000-4000-8000-000000000001' AND origin_kind='owner_direct')]))
  AND (SELECT count(*)=0 FROM public.attendance_owner_direct_entries WHERE employee_id='f8500000-0000-4000-8000-000000000001')
  AND (SELECT count(*)=0 FROM public.owner_direct_acknowledgement_statuses(
    'f8100000-0000-4000-8000-000000000002',ARRAY[(SELECT session_id FROM public.attendance_session_totals
      WHERE employee_id='f8500000-0000-4000-8000-000000000001' AND origin_kind='owner_direct')])),
  'Employee receives only its own minimal acknowledgement tuple and cannot query the full ledger or another company');
SELECT lives_ok($$SELECT public.acknowledge_owner_direct_attendance(
 (SELECT session_id FROM public.attendance_session_totals WHERE employee_id='f8500000-0000-4000-8000-000000000001' AND origin_kind='owner_direct'),1,
 (SELECT record_hash FROM public.owner_direct_acknowledgement_statuses('f8100000-0000-4000-8000-000000000001',
   ARRAY[(SELECT session_id FROM public.attendance_session_totals WHERE employee_id='f8500000-0000-4000-8000-000000000001' AND origin_kind='owner_direct')]))$$,
 'the associated Employee can acknowledge the exact direct record version');
SELECT throws_ok($$SELECT public.acknowledge_owner_direct_attendance(
 (SELECT session_id FROM public.attendance_owner_direct_entries WHERE employee_id='f8500000-0000-4000-8000-000000000001'),1,repeat('0',64))$$,'40001',NULL,
 'Employee acknowledgement rejects a stale or mismatched hash');
RESET ROLE;
SELECT is((SELECT count(*)::integer FROM public.attendance_notifications n
  JOIN public.attendance_owner_direct_entries e ON e.company_id=n.company_id AND e.id=n.source_id
  WHERE e.employee_id='f8500000-0000-4000-8000-000000000001' AND n.recipient_user_id='f8200000-0000-4000-8000-000000000003'
    AND n.source_table='attendance_owner_direct_entries' AND n.event_type='owner_direct_recorded'
    AND n.adjustment_id IS NULL AND n.session_id=e.session_id AND n.required_permission='employee.self'),1,
  'direct Owner capture creates one actionable Employee inbox record linked to its session');
SELECT is((SELECT count(*)::integer FROM public.attendance_notifications n
  JOIN public.attendance_owner_direct_acknowledgements a ON a.company_id=n.company_id AND a.id=n.source_id
  WHERE a.session_id=(SELECT session_id FROM public.attendance_owner_direct_entries WHERE employee_id='f8500000-0000-4000-8000-000000000001')
    AND n.recipient_user_id='f8200000-0000-4000-8000-000000000006'
    AND n.source_table='attendance_owner_direct_acknowledgements' AND n.event_type='owner_direct_acknowledged'
    AND n.adjustment_id IS NULL AND n.session_id=a.session_id AND n.required_permission='attendance.read'),1,
  'Employee acknowledgement notifies the authorized Owner and links the exact acknowledged session');
SELECT is((SELECT count(*)::integer FROM public.attendance_owner_direct_acknowledgements a JOIN public.attendance_owner_direct_entries x
  ON x.company_id=a.company_id AND x.session_id=a.session_id WHERE x.employee_id='f8500000-0000-4000-8000-000000000001'
  AND a.record_version=x.record_version AND a.record_hash=x.record_hash),1,'acknowledgement persists against the same version and digest');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000006"}',true);
SELECT throws_ok($$SELECT public.create_owner_direct_attendance_batch(
 'f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','f8600000-0000-4000-8000-000000000007',
 jsonb_build_array(jsonb_build_object('employeeId','f8500000-0000-4000-8000-000000000002','workDate',((statement_timestamp() at time zone 'America/Mexico_City')::date+1)::text,'ownerConfirmed',true,'scheduleTemplateConfirmed',false,'events',jsonb_build_array(jsonb_build_object('eventType','clock_in','occurredAt',to_char((statement_timestamp() at time zone 'America/Mexico_City')::date+1,'YYYY-MM-DD')||'T09:00:00-06:00'),jsonb_build_object('eventType','clock_out','occurredAt',to_char((statement_timestamp() at time zone 'America/Mexico_City')::date+1,'YYYY-MM-DD')||'T17:00:00-06:00')))))$$,'22023',NULL,
 'future labor dates are rejected before creating evidence');
RESET ROLE;
SELECT throws_ok($$INSERT INTO public.attendance_sessions(company_id,employee_id,branch_id,local_work_date,timezone,status,started_at,ended_at,origin_kind)
  VALUES ('f8100000-0000-4000-8000-000000000001','f8500000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','2026-01-05','America/Mexico_City','closed','2026-01-05 09:00-06','2026-01-05 17:00-06','qr_scan')$$,'23505',NULL,
  'new QR session is rejected for a date already captured directly by Owner');
INSERT INTO public.attendance_sessions(company_id,employee_id,branch_id,local_work_date,timezone,status,started_at,ended_at)
VALUES ('f8100000-0000-4000-8000-000000000001','f8500000-0000-4000-8000-000000000002','f8400000-0000-4000-8000-000000000001','2026-01-06','America/Mexico_City','closed','2026-01-06 09:00-06','2026-01-06 17:00-06');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"f8200000-0000-4000-8000-000000000006"}',true);
SELECT throws_ok($$SELECT public.create_owner_direct_attendance_batch(
 'f8100000-0000-4000-8000-000000000001','f8400000-0000-4000-8000-000000000001','f8600000-0000-4000-8000-000000000008',
 '[{"employeeId":"f8500000-0000-4000-8000-000000000002","workDate":"2026-01-06","ownerConfirmed":true,"scheduleTemplateConfirmed":false,"events":[{"eventType":"clock_in","occurredAt":"2026-01-06T09:00:00-06:00"},{"eventType":"clock_out","occurredAt":"2026-01-06T17:00:00-06:00"}]}]'::jsonb)$$,'23505',NULL,
 'direct capture conflicts with an existing QR session for that work date');
RESET ROLE;

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
