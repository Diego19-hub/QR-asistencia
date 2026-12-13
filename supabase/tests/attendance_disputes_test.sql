-- Authenticated worker disputes: identity, append-only statements, RLS and audit.
-- Run only in the repository's disposable local Supabase runner.
BEGIN;
SELECT plan(65);

SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.attendance_disputes'::regclass),'disputes have RLS enabled');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.attendance_dispute_statements'::regclass),'dispute statements have RLS enabled');
SELECT ok(NOT has_table_privilege('anon','public.attendance_disputes','SELECT') AND NOT has_table_privilege('anon','public.attendance_dispute_statements','SELECT'),'anon has no dispute table access');
SELECT ok(NOT has_table_privilege('authenticated','public.attendance_disputes','SELECT,INSERT,UPDATE,DELETE')
  AND NOT has_table_privilege('authenticated','public.attendance_dispute_statements','SELECT,INSERT,UPDATE,DELETE'),'authenticated clients cannot read raw snapshots or directly mutate dispute tables');
SELECT ok(has_function_privilege('authenticated','public.submit_attendance_dispute(uuid,text,uuid)','EXECUTE')
  AND has_function_privilege('authenticated','public.add_attendance_dispute_statement(uuid,text,uuid)','EXECUTE')
  AND has_function_privilege('authenticated','public.get_attendance_dispute(uuid)','EXECUTE'),'authenticated role can use only the dispute submission, clarification, and read RPCs');
SELECT ok(NOT has_function_privilege('anon','public.submit_attendance_dispute(uuid,text,uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.add_attendance_dispute_statement(uuid,text,uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.get_attendance_dispute(uuid)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.submit_attendance_dispute(uuid,text,uuid)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.add_attendance_dispute_statement(uuid,text,uuid)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.get_attendance_dispute(uuid)','EXECUTE'),'anon and service_role lack dispute RPC execution');
SELECT ok(has_function_privilege('authenticated','public.list_my_attendance_adjustments(uuid,integer,integer)','EXECUTE'),'authenticated worker can call the identity-bound adjustment list');
SELECT ok(NOT has_function_privilege('anon','public.list_my_attendance_adjustments(uuid,integer,integer)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.list_my_attendance_adjustments(uuid,integer,integer)','EXECUTE'),'anon and service_role cannot call the worker adjustment list');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.attendance_notifications'::regclass),'notification inbox has RLS enabled');
SELECT ok(NOT has_table_privilege('anon','public.attendance_notifications','SELECT,UPDATE,INSERT,DELETE')
  AND NOT has_table_privilege('service_role','public.attendance_notifications','SELECT,UPDATE,INSERT,DELETE'),'anon and service_role have no notification table privileges');
SELECT ok(has_table_privilege('authenticated','public.attendance_notifications','SELECT,UPDATE')
  AND NOT has_table_privilege('authenticated','public.attendance_notifications','INSERT,DELETE'),'authenticated can read and update but cannot insert or delete notifications');
SELECT ok(EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND tablename='attendance_notifications'
  AND indexdef LIKE '%UNIQUE%' AND indexdef LIKE '%recipient_user_id%' AND indexdef LIKE '%source_id%'),'notification source uniqueness prevents duplicate delivery');
SELECT ok((SELECT pg_get_constraintdef(oid) LIKE '%agreement_accepted%' AND pg_get_constraintdef(oid) LIKE '%agreement_rejected%'
  AND pg_get_constraintdef(oid) LIKE '%correction_applied%' AND pg_get_constraintdef(oid) LIKE '%proposal_superseded%'
  FROM pg_constraint WHERE conrelid='public.attendance_notifications'::regclass AND conname='attendance_notifications_event_type_check'),
  'existing notification event contract includes agreement lifecycle states');
SELECT ok(NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='attendance_notifications'
  AND column_name IN ('statement','reason','proposed_events','secret')),'notification rows do not duplicate statements, reasons, proposals or secrets');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.role','anon',true);
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok($$SELECT public.submit_attendance_dispute('b0000000-0000-4000-8000-000000000001','Anonymous statement','b9100000-0000-4000-8000-000000000001')$$,'42501',NULL,'anonymous direct dispute RPC invocation is denied');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SELECT throws_ok($$SELECT public.add_attendance_dispute_statement('b0000000-0000-4000-8000-000000000001','Privileged statement','b9100000-0000-4000-8000-000000000001')$$,'42501',NULL,'service_role direct statement RPC invocation is denied');
RESET ROLE;

INSERT INTO public.companies(id,name,legal_name) VALUES
 ('b2100000-0000-4000-8000-000000000001','Dispute A','Synthetic A'),('b2100000-0000-4000-8000-000000000002','Dispute B','Synthetic B');
INSERT INTO public.branches(id,company_id,name,timezone) VALUES
 ('b3100000-0000-4000-8000-000000000001','b2100000-0000-4000-8000-000000000001','A branch','UTC'),
 ('b3100000-0000-4000-8000-000000000002','b2100000-0000-4000-8000-000000000001','A other branch','UTC'),
 ('b3100000-0000-4000-8000-000000000003','b2100000-0000-4000-8000-000000000002','B branch','UTC');
INSERT INTO auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at) VALUES
 ('b5100000-0000-4000-8000-000000000001','authenticated','authenticated','dispute-owner@example.invalid','','now()','now()','now()'),
 ('b5100000-0000-4000-8000-000000000002','authenticated','authenticated','dispute-admin@example.invalid','','now()','now()','now()'),
 ('b5100000-0000-4000-8000-000000000003','authenticated','authenticated','dispute-supervisor@example.invalid','','now()','now()','now()'),
 ('b5100000-0000-4000-8000-000000000004','authenticated','authenticated','dispute-worker@example.invalid','','now()','now()','now()'),
 ('b5100000-0000-4000-8000-000000000005','authenticated','authenticated','dispute-other-worker@example.invalid','','now()','now()','now()'),
 ('b5100000-0000-4000-8000-000000000006','authenticated','authenticated','dispute-foreign-worker@example.invalid','','now()','now()','now()'),
 ('b5100000-0000-4000-8000-000000000007','authenticated','authenticated','dispute-foreign-admin@example.invalid','','now()','now()','now()');
INSERT INTO public.employees(id,company_id,branch_id,employee_number,first_name,last_name,auth_user_id) VALUES
 ('b4100000-0000-4000-8000-000000000001','b2100000-0000-4000-8000-000000000001','b3100000-0000-4000-8000-000000000001','DIS-A','Synthetic','Worker','b5100000-0000-4000-8000-000000000004'),
 ('b4100000-0000-4000-8000-000000000002','b2100000-0000-4000-8000-000000000001','b3100000-0000-4000-8000-000000000002','DIS-A2','Synthetic','Other','b5100000-0000-4000-8000-000000000005'),
 ('b4100000-0000-4000-8000-000000000003','b2100000-0000-4000-8000-000000000002','b3100000-0000-4000-8000-000000000003','DIS-B','Synthetic','Foreign','b5100000-0000-4000-8000-000000000006');
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
INSERT INTO public.company_memberships(id,company_id,user_id,role,active) VALUES
 ('b6100000-0000-4000-8000-000000000001','b2100000-0000-4000-8000-000000000001','b5100000-0000-4000-8000-000000000001','owner',true),
 ('b6100000-0000-4000-8000-000000000002','b2100000-0000-4000-8000-000000000001','b5100000-0000-4000-8000-000000000002','owner',true),
 ('b6100000-0000-4000-8000-000000000003','b2100000-0000-4000-8000-000000000001','b5100000-0000-4000-8000-000000000003','supervisor',true),
 ('b6100000-0000-4000-8000-000000000004','b2100000-0000-4000-8000-000000000001','b5100000-0000-4000-8000-000000000004','employee',true),
 ('b6100000-0000-4000-8000-000000000005','b2100000-0000-4000-8000-000000000001','b5100000-0000-4000-8000-000000000005','employee',true),
 ('b6100000-0000-4000-8000-000000000006','b2100000-0000-4000-8000-000000000002','b5100000-0000-4000-8000-000000000006','employee',true),
 ('b6100000-0000-4000-8000-000000000007','b2100000-0000-4000-8000-000000000002','b5100000-0000-4000-8000-000000000007','owner',true);
INSERT INTO public.supervisors(company_id,membership_id) VALUES ('b2100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000003');
INSERT INTO public.supervisor_branches(company_id,membership_id,branch_id) VALUES ('b2100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000003','b3100000-0000-4000-8000-000000000001');
INSERT INTO public.authorized_devices(id,company_id,branch_id,membership_id,label) VALUES
 ('b7100000-0000-4000-8000-000000000001','b2100000-0000-4000-8000-000000000001','b3100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000003','Synthetic dispute device');
INSERT INTO public.attendance_sessions(id,company_id,employee_id,branch_id,local_work_date,timezone,status,started_at,ended_at,scheduled_minutes) VALUES
 ('b8200000-0000-4000-8000-000000000001','b2100000-0000-4000-8000-000000000001','b4100000-0000-4000-8000-000000000001','b3100000-0000-4000-8000-000000000001',current_date,'UTC','open',clock_timestamp()-interval '8 hours',null,480),
 ('b8200000-0000-4000-8000-000000000002','b2100000-0000-4000-8000-000000000001','b4100000-0000-4000-8000-000000000002','b3100000-0000-4000-8000-000000000002',current_date,'UTC','closed',clock_timestamp()-interval '8 hours',clock_timestamp(),480),
 ('b8200000-0000-4000-8000-000000000003','b2100000-0000-4000-8000-000000000002','b4100000-0000-4000-8000-000000000003','b3100000-0000-4000-8000-000000000003',current_date,'UTC','closed',clock_timestamp()-interval '8 hours',clock_timestamp(),480);
INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,idempotency_key) VALUES
 ('b8100000-0000-4000-8000-000000000001','b2100000-0000-4000-8000-000000000001','b8200000-0000-4000-8000-000000000001','clock_in',1,clock_timestamp()-interval '8 hours','b5100000-0000-4000-8000-000000000003','b7100000-0000-4000-8000-000000000001','b8100000-0000-4000-8000-000000000011');
RESET ROLE;
UPDATE public.attendance_sessions SET status='closed',ended_at=clock_timestamp() WHERE id='b8200000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
INSERT INTO public.break_rules(id,company_id,code,name,effective_from,counts_as_work,required) VALUES
 ('b9100000-0000-4000-8000-000000000001','b2100000-0000-4000-8000-000000000001','dispute-break','Synthetic break',current_date,false,false);
INSERT INTO public.attendance_breaks(id,company_id,session_id,start_event_id,break_rule_id,counts_as_work,started_at,ended_at) VALUES
 ('b8300000-0000-4000-8000-000000000001','b2100000-0000-4000-8000-000000000001','b8200000-0000-4000-8000-000000000001','b8100000-0000-4000-8000-000000000001','b9100000-0000-4000-8000-000000000001',false,clock_timestamp()-interval '4 hours',clock_timestamp()-interval '3 hours');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"b5100000-0000-4000-8000-000000000002"}',true);
WITH request AS (INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('b2100000-0000-4000-8000-000000000001','b8200000-0000-4000-8000-000000000001',(select auth.uid()),'Synthetic worker dispute correction','[]'::jsonb) RETURNING id)
SELECT set_config('test.dispute_adjustment_id',(SELECT id::text FROM request),true);
WITH request AS (INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('b2100000-0000-4000-8000-000000000001','b8200000-0000-4000-8000-000000000002',(select auth.uid()),'Synthetic other branch correction',
    jsonb_build_array(jsonb_build_object('event_type','clock_in','occurred_at',to_char(clock_timestamp()-interval '8 hours','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
      jsonb_build_object('event_type','clock_out','occurred_at',to_char(clock_timestamp(),'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))) ) RETURNING id)
SELECT set_config('test.other_branch_adjustment_id',(SELECT id::text FROM request),true);
SELECT set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000007',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"b5100000-0000-4000-8000-000000000007"}',true);
WITH request AS (INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('b2100000-0000-4000-8000-000000000002','b8200000-0000-4000-8000-000000000003',(select auth.uid()),'Synthetic foreign correction',
    jsonb_build_array(jsonb_build_object('event_type','clock_in','occurred_at',to_char(clock_timestamp()-interval '8 hours','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
      jsonb_build_object('event_type','clock_out','occurred_at',to_char(clock_timestamp(),'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))) ) RETURNING id)
SELECT set_config('test.foreign_adjustment_id',(SELECT id::text FROM request),true);
RESET ROLE;

-- A previously delivered notification becomes invisible after the relevant permission is revoked.
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
INSERT INTO public.membership_permission_overrides(company_id,membership_id,permission_code,allowed)
VALUES ('b2100000-0000-4000-8000-000000000001','b6100000-0000-4000-8000-000000000001','attendance.review_adjustments',false);
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"b5100000-0000-4000-8000-000000000001"}',true);
SELECT is((SELECT count(*)::integer FROM public.attendance_notifications WHERE event_type='request_created'),0,'revoked review permission hides previously delivered correction notifications');
RESET ROLE;
SET LOCAL ROLE service_role;
DELETE FROM public.membership_permission_overrides WHERE membership_id='b6100000-0000-4000-8000-000000000001' AND permission_code='attendance.review_adjustments';
RESET ROLE;

-- An Owner without an employee link cannot impersonate the affected worker.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"b5100000-0000-4000-8000-000000000001"}',true);
SELECT throws_ok(format('SELECT public.submit_attendance_dispute(%L::uuid,%L,%L::uuid)',current_setting('test.dispute_adjustment_id'),'Forged worker statement','b9100000-0000-4000-8000-000000000099'),'42501',NULL,'Owner cannot submit as the linked worker');
SELECT ok(public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid) IS NOT NULL
  AND public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'dispute' = 'null'::jsonb,'authorized Owner can consult correction evidence before a dispute exists');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000004',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"b5100000-0000-4000-8000-000000000004"}',true);
SELECT ok(public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'dispute' = 'null'::jsonb
  AND public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'evidence'->'original_values'->'events'->0->>'event_type'='clock_in',
  'worker can consult their own correction and original evidence before deciding to dispute');
SELECT ok(public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'agreement'->>'proposalVersion' IS NOT NULL
  AND public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'agreement'->>'proposalHash' IS NOT NULL
  AND public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'agreement'->>'superseded'='false',
  'authorized detail includes current agreement version and superseded state before the employee responds');
SELECT is((SELECT count(*)::integer FROM public.attendance_notifications WHERE event_type='request_created'),1,'worker inbox exposes only their own request notification');
SELECT lives_ok($$UPDATE public.attendance_notifications SET read_at=clock_timestamp() WHERE event_type='request_created' AND read_at IS NULL$$,'worker can mark their own notification as read');
SELECT ok((SELECT read_at IS NOT NULL FROM public.attendance_notifications WHERE recipient_user_id=(select auth.uid()) AND event_type='request_created'),'worker read status is stored');
WITH attempted AS (UPDATE public.attendance_notifications SET read_at=clock_timestamp() WHERE recipient_user_id='b5100000-0000-4000-8000-000000000001' RETURNING id)
SELECT is((SELECT count(*)::integer FROM attempted),0,'worker cannot update another account notification');
SELECT ok((public.list_my_attendance_adjustments('b2100000-0000-4000-8000-000000000001',20,0)->>'total')::integer=1
  AND public.list_my_attendance_adjustments('b2100000-0000-4000-8000-000000000001',20,0)->'items'->0->>'adjustmentId'=current_setting('test.dispute_adjustment_id'),
  'worker lists the own linked adjustment without supplying an employee identifier');
SELECT is(public.list_my_attendance_adjustments('b2100000-0000-4000-8000-000000000001',20,0)->'items'->0->'agreement'->>'superseded','false',
  'employee agreement list returns the current-version marker');
SELECT ok((public.list_my_attendance_adjustments('b2100000-0000-4000-8000-000000000002',20,0)->>'total')::integer=0
  AND jsonb_array_length(public.list_my_attendance_adjustments('b2100000-0000-4000-8000-000000000002',20,0)->'items')=0,
  'requesting another company returns no adjustments even when company id is supplied');
SELECT set_config('test.dispute_id',public.submit_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid,'No estoy de acuerdo con la corrección.','b9100000-0000-4000-8000-000000000001')::text,true);
SELECT is((SELECT count(*)::integer FROM public.attendance_notifications WHERE event_type='dispute_opened' AND source_id=current_setting('test.dispute_id')::uuid AND recipient_user_id=(select auth.uid())),0,'worker does not receive an administrative dispute notification for their own action');
SELECT ok(public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'dispute'->>'status'='open'
  AND public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'dispute'->>'employeeId'='b4100000-0000-4000-8000-000000000001'
  AND public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'evidence'->'original_values'->'events'->0->>'id'='b8100000-0000-4000-8000-000000000001',
  'worker creates an open dispute with server-bound identity and original evidence');
SELECT ok((SELECT value->>'kind'='initial' AND value->>'statement'='No estoy de acuerdo con la corrección.'
  AND (value->>'createdAt')::timestamptz > '2000-01-02'::timestamptz
  FROM jsonb_array_elements(public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'statements') value),
  'initial declaration records server time and is returned through the authorized projection');
SELECT ok((public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'evidence'->'original_values'->'events'->0->>'event_type')='clock_in','worker can consult their immutable original event evidence');
SELECT is(public.get_attendance_dispute(current_setting('test.foreign_adjustment_id')::uuid),NULL::jsonb,'worker cannot query another company correction by identifier');
SELECT throws_ok(format('SELECT public.submit_attendance_dispute(%L::uuid,%L,%L::uuid)',current_setting('test.foreign_adjustment_id'),'Foreign declaration','b9100000-0000-4000-8000-000000000002'),'42501',NULL,'worker cannot dispute another company correction');
SELECT is(jsonb_array_length(public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'statements'),1,'one initial statement exists');
SELECT set_config('test.clarification_statement_id',public.add_attendance_dispute_statement(current_setting('test.dispute_id')::uuid,'Añado esta aclaración.','b9100000-0000-4000-8000-000000000003')::text,true);
SELECT ok(EXISTS(SELECT 1 FROM jsonb_array_elements(public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'statements') item
  WHERE item->>'id'=current_setting('test.clarification_statement_id') AND item->>'kind'='clarification' AND item->>'statement'='Añado esta aclaración.'),'clarification is appended as a distinct record');
SELECT is(public.add_attendance_dispute_statement(current_setting('test.dispute_id')::uuid,'ignored retry body','b9100000-0000-4000-8000-000000000003')::text,current_setting('test.clarification_statement_id'),'same request identifier retries idempotently without overwriting declaration');
SELECT is(jsonb_array_length(public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid)->'statements'),2,'idempotent clarification retry creates no duplicate statement');
DO $$
DECLARE
  i integer;
BEGIN
  FOR i IN 1..8 LOOP
    PERFORM public.add_attendance_dispute_statement(current_setting('test.dispute_id')::uuid,
      'Synthetic rate limit statement ' || i, gen_random_uuid());
  END LOOP;
END;
$$;
SELECT throws_ok(format('SELECT public.add_attendance_dispute_statement(%L::uuid,%L,%L::uuid)',current_setting('test.dispute_id'),'Rate limit exceeded','b9100000-0000-4000-8000-000000000020'),'P0001','dispute_statement_rate_limited','worker declaration rate is limited per authenticated account');
SELECT throws_ok(format('SELECT public.submit_attendance_dispute(%L::uuid,%L,%L::uuid)',current_setting('test.dispute_adjustment_id'),'Duplicate initial declaration','b9100000-0000-4000-8000-000000000004'),'23505',NULL,'duplicate dispute for one correction is rejected');
SELECT throws_ok(format('UPDATE public.attendance_disputes SET status=''closed'' WHERE id=%L::uuid',current_setting('test.dispute_id')),'42501',NULL,'worker cannot close dispute');
SELECT throws_ok(format('DELETE FROM public.attendance_disputes WHERE id=%L::uuid',current_setting('test.dispute_id')),'42501',NULL,'worker cannot delete dispute');
SELECT throws_ok(format('UPDATE public.attendance_dispute_statements SET statement=''forged'' WHERE id=%L::uuid',current_setting('test.clarification_statement_id')),'42501',NULL,'worker cannot overwrite any declaration');
SELECT throws_ok(format('DELETE FROM public.attendance_dispute_statements WHERE id=%L::uuid',current_setting('test.clarification_statement_id')),'42501',NULL,'worker cannot delete declarations');
SELECT throws_ok($$SELECT public.add_attendance_dispute_statement('b0000000-0000-4000-8000-000000000099','forged','b9100000-0000-4000-8000-000000000005')$$,'42501',NULL,'direct clarification RPC cannot target an unrelated dispute');
RESET ROLE;

-- Supervisor branch scope sees only branch A; Owner sees company A but cannot mutate.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"b5100000-0000-4000-8000-000000000003"}',true);
SELECT is((SELECT count(*)::integer FROM public.attendance_notifications WHERE branch_id='b3100000-0000-4000-8000-000000000002'),0,'supervisor RLS hides notifications from an unassigned branch');
SELECT is((SELECT count(*)::integer FROM public.attendance_notifications WHERE company_id='b2100000-0000-4000-8000-000000000002'),0,'supervisor RLS hides notifications from another company');
SELECT ok(public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid) IS NOT NULL,'supervisor with branch attendance.read may consult an in-scope dispute');
SELECT is(public.get_attendance_dispute(current_setting('test.other_branch_adjustment_id')::uuid),NULL::jsonb,'supervisor cannot read a correction in an unassigned branch');
SELECT throws_ok(format('UPDATE public.attendance_disputes SET status=''closed'' WHERE id=%L::uuid',current_setting('test.dispute_id')),'42501',NULL,'supervisor cannot close dispute');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"b5100000-0000-4000-8000-000000000001"}',true);
SELECT is((SELECT count(*)::integer FROM public.attendance_notifications WHERE company_id='b2100000-0000-4000-8000-000000000002'),0,'Owner cannot read another company notification without membership');
SELECT ok(public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid) IS NOT NULL,'Owner can consult within company scope');
SELECT ok(public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid) IS NOT NULL,'authorized Owner RPC read returns in-scope worker dispute evidence');
SELECT throws_ok(format('UPDATE public.attendance_dispute_statements SET statement=''admin changed'' WHERE dispute_id=%L::uuid',current_setting('test.dispute_id')),'42501',NULL,'Owner cannot modify a worker declaration');
SELECT throws_ok(format('DELETE FROM public.attendance_disputes WHERE id=%L::uuid',current_setting('test.dispute_id')),'42501',NULL,'Owner cannot delete dispute');
SELECT throws_ok(format('UPDATE public.attendance_disputes SET status=''closed'' WHERE id=%L::uuid',current_setting('test.dispute_id')),'42501',NULL,'Owner cannot close a dispute unilaterally');
SELECT throws_ok(format('UPDATE public.attendance_dispute_statements SET actor_user_id=(select auth.uid()) WHERE dispute_id=%L::uuid',current_setting('test.dispute_id')),'42501',NULL,'admin cannot change statement actor');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"b5100000-0000-4000-8000-000000000002"}',true);
SELECT throws_ok(format('UPDATE public.attendance_disputes SET status=''closed'' WHERE id=%L::uuid',current_setting('test.dispute_id')),'42501',NULL,'Admin cannot unilaterally close a dispute');
SELECT throws_ok(format('UPDATE public.attendance_dispute_statements SET statement=''admin changed'' WHERE dispute_id=%L::uuid',current_setting('test.dispute_id')),'42501',NULL,'Admin cannot modify a worker declaration');
SELECT throws_ok(format('SELECT public.add_attendance_dispute_statement(%L::uuid,%L,%L::uuid)',current_setting('test.dispute_id'),'Admin impersonation attempt','b9100000-0000-4000-8000-000000000021'),'42501',NULL,'Admin cannot add a statement in the worker identity');
RESET ROLE;

-- The dispute survives employee deactivation, and its evidence does not alter labor data.
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
UPDATE public.employees SET active=false WHERE id='b4100000-0000-4000-8000-000000000001';
RESET ROLE;
SELECT ok((SELECT count(*)=1 FROM public.attendance_disputes WHERE id=current_setting('test.dispute_id')::uuid)
  AND (SELECT evidence_snapshot->'original_values'->'events'->0->>'id'='b8100000-0000-4000-8000-000000000001'
    FROM public.attendance_disputes WHERE id=current_setting('test.dispute_id')::uuid),'logical deactivation preserves dispute and original evidence');
SELECT ok((SELECT count(*)=1 FROM public.attendance_events WHERE session_id='b8200000-0000-4000-8000-000000000001')
  AND (SELECT count(*)=1 FROM public.attendance_breaks WHERE session_id='b8200000-0000-4000-8000-000000000001')
  AND (SELECT status='closed' FROM public.attendance_sessions WHERE id='b8200000-0000-4000-8000-000000000001'),'dispute and deactivation preserve original events, finalized session and break');
SELECT ok((SELECT count(*)=11 FROM public.audit_log WHERE entity_table in ('attendance_disputes','attendance_dispute_statements')
  AND (entity_id=current_setting('test.dispute_id')::uuid OR entity_id IN
    (SELECT id FROM public.attendance_dispute_statements WHERE dispute_id=current_setting('test.dispute_id')::uuid)))
  AND EXISTS(SELECT 1 FROM public.audit_log WHERE entity_table='attendance_dispute_statements'
    AND actor_user_id='b5100000-0000-4000-8000-000000000004'),'dispute creation and statements are audited with authenticated worker actor');
SELECT ok(NOT EXISTS(SELECT 1 FROM public.audit_log WHERE entity_table='attendance_dispute_statements'
  AND after_data ? 'statement'),'audit entries never duplicate statement text');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','b5100000-0000-4000-8000-000000000004',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"b5100000-0000-4000-8000-000000000004"}',true);
SELECT is(public.get_attendance_dispute(current_setting('test.dispute_adjustment_id')::uuid),NULL::jsonb,'former worker cannot access dispute through an inactive employee account; secure post-termination access remains pending');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
