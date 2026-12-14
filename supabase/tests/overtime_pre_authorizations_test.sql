BEGIN;
SELECT plan(18);

SELECT has_table('public','overtime_pre_authorizations','advance overtime is recorded separately from attendance evidence');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.overtime_pre_authorizations'::regclass), 'advance authorizations are RLS protected');
SELECT ok(NOT has_table_privilege('authenticated','public.overtime_pre_authorizations','INSERT')
  AND NOT has_table_privilege('authenticated','public.overtime_pre_authorizations','UPDATE')
  AND NOT has_table_privilege('authenticated','public.overtime_pre_authorizations','DELETE'),
  'clients cannot directly create or alter advance authorization records');
SELECT ok(has_table_privilege('authenticated','public.overtime_pre_authorizations','SELECT'), 'authenticated reads still pass through RLS');
SELECT ok((SELECT count(*)=2 FROM pg_policies WHERE schemaname='public' AND tablename='overtime_pre_authorizations'
  AND policyname IN ('overtime_pre_authorizations_manager_read','overtime_pre_authorizations_employee_read')),
  'Owner and the affected Employee have separate row-scoped read paths');
SELECT ok((SELECT pg_get_function_result('public.create_overtime_pre_authorizations(uuid,uuid,date,uuid[],integer,text)'::regprocedure)='jsonb'
  AND prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc
  WHERE oid='public.create_overtime_pre_authorizations(uuid,uuid,date,uuid[],integer,text)'::regprocedure),
  'collective authorization is one transaction in a pinned SECURITY DEFINER RPC');
SELECT ok(has_function_privilege('authenticated','public.create_overtime_pre_authorizations(uuid,uuid,date,uuid[],integer,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.create_overtime_pre_authorizations(uuid,uuid,date,uuid[],integer,text)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.create_overtime_pre_authorizations(uuid,uuid,date,uuid[],integer,text)','EXECUTE'),
  'collective RPC is restricted to authenticated callers and rechecks the effective permission');
SELECT ok((SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc
  WHERE oid='public.review_overtime_pre_authorization(uuid,uuid,uuid)'::regprocedure),
  'post-work review is transactionally linked to a closed session');
SELECT ok(has_function_privilege('authenticated','public.review_overtime_pre_authorization(uuid,uuid,uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.review_overtime_pre_authorization(uuid,uuid,uuid)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.review_overtime_pre_authorization(uuid,uuid,uuid)','EXECUTE'),
  'post-work review RPC is not directly available to anonymous or service-role clients');
SELECT ok(NOT has_function_privilege('authenticated','private.notify_overtime_pre_authorization()','EXECUTE')
  AND NOT has_function_privilege('anon','private.notify_overtime_pre_authorization()','EXECUTE')
  AND NOT has_function_privilege('service_role','private.notify_overtime_pre_authorization()','EXECUTE'),
  'notification trigger helper cannot be called directly by API roles');
SELECT ok((SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] AND pg_get_userbyid(proowner)='postgres'
  FROM pg_proc WHERE oid='private.guard_overtime_authorization_pre_authorization_conflict()'::regprocedure)
  AND NOT has_function_privilege('authenticated','private.guard_overtime_authorization_pre_authorization_conflict()','EXECUTE')
  AND NOT has_function_privilege('anon','private.guard_overtime_authorization_pre_authorization_conflict()','EXECUTE')
  AND NOT has_function_privilege('service_role','private.guard_overtime_authorization_pre_authorization_conflict()','EXECUTE'),
  'legacy-write guard pins SECURITY DEFINER and denies direct API execution');
SELECT ok((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.overtime_authorizations'::regclass
  AND tgname='overtime_authorization_pre_authorization_guard' AND NOT tgisinternal),
  'legacy writes serialize with review and cannot duplicate an already reviewed authorization');
SELECT ok((SELECT count(*)=1 FROM pg_indexes WHERE schemaname='public' AND indexname='overtime_pre_authorizations_one_active_day'),
  'one active authorization per employee and local work date is enforced');
SELECT ok((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.overtime_pre_authorizations'::regclass
  AND tgname='audit_overtime_pre_authorizations' AND NOT tgisinternal), 'authorization transitions are audited');
SELECT ok((SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='public.overtime_pre_authorizations'::regclass
  AND tgname='overtime_pre_authorization_notify' AND NOT tgisinternal), 'Employee notifications are emitted from committed authorization state');
SELECT ok((SELECT position('overtime_pre_authorizations' in pg_get_constraintdef(oid))>0 FROM pg_constraint
  WHERE conrelid='public.attendance_notifications'::regclass AND conname='attendance_notifications_source_table_check')
  AND (SELECT position('overtime_authorized' in pg_get_constraintdef(oid))>0 FROM pg_constraint
  WHERE conrelid='public.attendance_notifications'::regclass AND conname='attendance_notifications_event_type_check'),
  'attendance inbox accepts only the new overtime source and event values');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
SELECT throws_ok($$SELECT public.create_overtime_pre_authorizations(
  '00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003',date '2030-01-01',
  array['00000000-0000-0000-0000-000000000004'::uuid],30,'synthetic reason')$$,
  '42501','permission denied','collective authorization rejects a caller without the effective tenant permission');
SELECT throws_ok($$SELECT public.review_overtime_pre_authorization(
  '00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003',
  '00000000-0000-0000-0000-000000000004')$$,
  '42501','permission denied','post-work review rejects a caller without the effective tenant permission');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
