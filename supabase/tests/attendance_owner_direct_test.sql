BEGIN;
SELECT plan(24);

SELECT has_table('public','attendance_owner_direct_entries','direct Owner captures have an immutable provenance ledger');
SELECT has_table('public','attendance_owner_direct_acknowledgements','Employee conformity has a version-bound ledger');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.attendance_owner_direct_entries'::regclass), 'direct capture provenance is RLS protected');
SELECT ok((SELECT qual LIKE '%can_manage_branch%' AND qual NOT LIKE '%auth.uid%' FROM pg_policies
  WHERE schemaname='public' AND tablename='attendance_owner_direct_entries' AND policyname='attendance_owner_direct_entries_read'),
  'full ledger rows remain manager-scoped; Employee self-read uses the narrow status RPC');
SELECT ok((SELECT pg_get_function_result('public.owner_direct_acknowledgement_statuses(uuid,uuid[])'::regprocedure)=
  'TABLE(session_id uuid, record_version integer, record_hash text, captured_at timestamp with time zone)'
  AND prosecdef AND proconfig @> ARRAY['search_path=""']
  FROM pg_proc WHERE oid='public.owner_direct_acknowledgement_statuses(uuid,uuid[])'::regprocedure),
  'status projection exposes only the exact tuple needed for Employee acknowledgement');
SELECT ok(has_function_privilege('authenticated','public.owner_direct_acknowledgement_statuses(uuid,uuid[])','EXECUTE')
  AND NOT has_function_privilege('anon','public.owner_direct_acknowledgement_statuses(uuid,uuid[])','EXECUTE')
  AND NOT has_function_privilege('service_role','public.owner_direct_acknowledgement_statuses(uuid,uuid[])','EXECUTE'),
  'minimal status projection is available only to authenticated scoped callers');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.attendance_owner_direct_acknowledgements'::regclass), 'Employee acknowledgements are RLS protected');
SELECT ok(NOT has_table_privilege('authenticated','public.attendance_owner_direct_entries','INSERT')
  AND NOT has_table_privilege('authenticated','public.attendance_owner_direct_entries','UPDATE')
  AND NOT has_table_privilege('authenticated','public.attendance_owner_direct_entries','DELETE')
  AND NOT has_table_privilege('service_role','public.attendance_owner_direct_entries','SELECT'), 'clients cannot mutate or service-role-read direct evidence');
SELECT ok(NOT has_table_privilege('authenticated','public.attendance_owner_direct_acknowledgements','INSERT')
  AND NOT has_table_privilege('authenticated','public.attendance_owner_direct_acknowledgements','UPDATE')
  AND NOT has_table_privilege('authenticated','public.attendance_owner_direct_acknowledgements','DELETE')
  AND NOT has_table_privilege('service_role','public.attendance_owner_direct_acknowledgements','SELECT'), 'clients cannot forge or service-role-read Employee conformity');
SELECT ok((SELECT is_nullable='YES' FROM information_schema.columns WHERE table_schema='public' AND table_name='attendance_events' AND column_name='device_id'), 'device-less movements are structurally possible for direct capture');
SELECT ok((SELECT position('owner_direct' in pg_get_constraintdef(oid))>0 FROM pg_constraint WHERE conrelid='public.attendance_sessions'::regclass AND conname='attendance_sessions_origin_kind_check'), 'attendance source distinguishes owner_direct from QR');
SELECT ok((SELECT pg_get_function_result('public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb)'::regprocedure)='jsonb'), 'Owner capture exposes one batch RPC');
SELECT ok((SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid='public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb)'::regprocedure), 'batch RPC is SECURITY DEFINER with pinned search_path');
SELECT ok(has_function_privilege('authenticated','public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb)','EXECUTE')
  AND NOT has_function_privilege('anon','public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb)','EXECUTE'), 'only authenticated callers can attempt the Owner-checked batch RPC');
SELECT ok((SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid='public.acknowledge_owner_direct_attendance(uuid,integer,text)'::regprocedure), 'acknowledgement RPC pins its search_path');
SELECT ok(has_function_privilege('authenticated','public.acknowledge_owner_direct_attendance(uuid,integer,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.acknowledge_owner_direct_attendance(uuid,integer,text)','EXECUTE'), 'only authenticated Employees can attempt version-bound acknowledgement');
SELECT ok(NOT has_function_privilege('authenticated','private.guard_owner_direct_session_conflict()','EXECUTE')
  AND NOT has_function_privilege('anon','private.guard_owner_direct_session_conflict()','EXECUTE')
  AND NOT has_function_privilege('authenticated','private.reject_owner_direct_evidence_mutation()','EXECUTE'), 'trigger guards are not directly callable');
SELECT ok(EXISTS(SELECT 1 FROM public.role_permissions WHERE role='owner' AND permission_code='attendance.record_direct')
  AND NOT EXISTS(SELECT 1 FROM public.role_permissions WHERE role IN ('admin','supervisor','employee') AND permission_code='attendance.record_direct'), 'direct recording is assigned exclusively to Owner');
SELECT ok(EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND tablename='attendance_owner_direct_entries'
  AND indexdef LIKE 'CREATE UNIQUE INDEX% (company_id, employee_id, local_work_date)%'), 'one direct capture per tenant, employee and work date is enforced');
SELECT ok(position('pg_advisory_xact_lock' in pg_get_functiondef('private.guard_owner_direct_session_conflict()'::regprocedure))>0, 'QR/direct session races serialize before session insertion');
SELECT ok(position('owner_direct' in pg_get_viewdef('public.attendance_session_totals'::regclass))>0, 'direct evidence flows through the existing attendance totals projection');
SELECT ok(position('schedule_template_confirmed' in pg_get_functiondef('public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb)'::regprocedure))>0, 'a schedule remains a confirmed reference in the capture ledger');
SELECT ok(position('owner_direct_entry_id' in pg_get_functiondef('public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb)'::regprocedure))>0, 'each immutable movement points back to its direct capture entry');
SELECT ok(position('record_version' in pg_get_functiondef('public.acknowledge_owner_direct_attendance(uuid,integer,text)'::regprocedure))>0
  AND position('record_hash' in pg_get_functiondef('public.acknowledge_owner_direct_attendance(uuid,integer,text)'::regprocedure))>0, 'Employee acknowledgement must match an exact version and digest');

SELECT * FROM finish();
ROLLBACK;
