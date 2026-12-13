-- Direct DML and effective-privilege checks. Run only through the isolated
-- tests/qr004-auth-matrix.local.integration.mjs runner.
BEGIN;
SELECT plan(199);

-- Effective ACL matrix (application actors share PostgreSQL authenticated).
SELECT ok(NOT has_table_privilege(r,t,p), format('%s lacks %s on %s',r,p,t))
FROM (VALUES ('anon'),('authenticated')) roles(r)
CROSS JOIN (VALUES ('public.attendance_events'),('public.audit_log'),('public.attendance_sessions'),('public.attendance_breaks')) tabs(t)
CROSS JOIN (VALUES ('INSERT'),('UPDATE'),('DELETE')) privs(p);
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.attendance_events'::regclass), 'events RLS enabled');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.audit_log'::regclass), 'audit RLS enabled');
SELECT ok(NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid='public.attendance_events'::regclass AND p.polcmd IN ('*','a','w','d') AND (0=ANY(p.polroles) OR 'authenticated'::regrole::oid=ANY(p.polroles))), 'events have no authenticated DML RLS policies');
SELECT ok(NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid='public.audit_log'::regclass AND p.polcmd IN ('*','a','w','d') AND (0=ANY(p.polroles) OR 'authenticated'::regrole::oid=ANY(p.polroles))), 'audit log has no authenticated DML RLS policies');
SELECT ok(NOT has_function_privilege('anon','public.record_attendance_event(uuid,text,text,public.attendance_event_type,uuid,uuid)','EXECUTE'), 'anon cannot invoke legacy event RPC');
SELECT ok(NOT has_function_privilege('authenticated','public.record_attendance_event(uuid,text,text,public.attendance_event_type,uuid,uuid)','EXECUTE'), 'authenticated cannot invoke legacy event RPC');
SELECT ok(NOT has_function_privilege('anon','private.record_attendance_event(uuid,text,text,public.attendance_event_type,uuid,uuid)','EXECUTE'), 'anon cannot invoke private event writer');
SELECT ok(NOT has_function_privilege('authenticated','private.record_attendance_event(uuid,text,text,public.attendance_event_type,uuid,uuid)','EXECUTE'), 'authenticated cannot invoke private event writer');

INSERT INTO public.companies(id,name,legal_name,require_employee_pin) VALUES
 ('a2100000-0000-4000-8000-000000000001','Immutability test A','Synthetic tenant A',false),
 ('a2100000-0000-4000-8000-000000000002','Immutability test B','Synthetic tenant B',false);
INSERT INTO public.branches(id,company_id,name,timezone) VALUES
 ('a3100000-0000-4000-8000-000000000001','a2100000-0000-4000-8000-000000000001','A branch','UTC'),
 ('a3100000-0000-4000-8000-000000000003','a2100000-0000-4000-8000-000000000001','A unassigned branch','UTC'),
 ('a3100000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000002','B branch','UTC');
INSERT INTO auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at) VALUES
 ('a5100000-0000-4000-8000-000000000001','authenticated','authenticated','imm-owner@example.invalid','','now()','now()','now()'),
 ('a5100000-0000-4000-8000-000000000002','authenticated','authenticated','imm-admin@example.invalid','','now()','now()','now()'),
 ('a5100000-0000-4000-8000-000000000003','authenticated','authenticated','imm-supervisor@example.invalid','','now()','now()','now()'),
 ('a5100000-0000-4000-8000-000000000004','authenticated','authenticated','imm-employee@example.invalid','','now()','now()','now()'),
 ('a5100000-0000-4000-8000-000000000005','authenticated','authenticated','imm-foreign-employee@example.invalid','','now()','now()','now()');
INSERT INTO public.employees(id,company_id,branch_id,employee_number,first_name,last_name,auth_user_id) VALUES
 ('a4100000-0000-4000-8000-000000000001','a2100000-0000-4000-8000-000000000001','a3100000-0000-4000-8000-000000000001','IMM-A','Synthetic','Employee','a5100000-0000-4000-8000-000000000004'),
 ('a4100000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000002','a3100000-0000-4000-8000-000000000002','IMM-B','Synthetic','Employee','a5100000-0000-4000-8000-000000000005');
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
INSERT INTO public.company_memberships(id,company_id,user_id,role,active) VALUES
 ('a6100000-0000-4000-8000-000000000001','a2100000-0000-4000-8000-000000000001','a5100000-0000-4000-8000-000000000001','owner',true),
 ('a6100000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000001','a5100000-0000-4000-8000-000000000002','owner',true),
 ('a6100000-0000-4000-8000-000000000003','a2100000-0000-4000-8000-000000000001','a5100000-0000-4000-8000-000000000003','supervisor',true),
 ('a6100000-0000-4000-8000-000000000004','a2100000-0000-4000-8000-000000000001','a5100000-0000-4000-8000-000000000004','employee',true),
 ('a6100000-0000-4000-8000-000000000005','a2100000-0000-4000-8000-000000000002','a5100000-0000-4000-8000-000000000005','employee',true);
INSERT INTO public.membership_permission_overrides(company_id,membership_id,permission_code,allowed)
 VALUES ('a2100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000003','attendance.review_adjustments',true);
INSERT INTO public.attendance_sessions(id,company_id,employee_id,branch_id,local_work_date,timezone,status,started_at,ended_at,scheduled_minutes) VALUES
 ('a8200000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000001','a3100000-0000-4000-8000-000000000003',current_date,'UTC','closed',clock_timestamp()-interval '8 hours',clock_timestamp(),480),
 ('a8200000-0000-4000-8000-000000000003','a2100000-0000-4000-8000-000000000002','a4100000-0000-4000-8000-000000000002','a3100000-0000-4000-8000-000000000002',current_date,'UTC','closed',clock_timestamp()-interval '8 hours',clock_timestamp(),480);
INSERT INTO public.attendance_sessions(id,company_id,employee_id,branch_id,local_work_date,timezone,status,started_at,scheduled_end_at,scheduled_minutes) VALUES
 ('a8200000-0000-4000-8000-000000000005','a2100000-0000-4000-8000-000000000002','a4100000-0000-4000-8000-000000000002','a3100000-0000-4000-8000-000000000002',current_date-1,'UTC','open',clock_timestamp()-interval '48 hours',clock_timestamp()-interval '40 hours',480);
-- Inspect this cross-company synthetic fixture as the local test database owner;
-- service_role intentionally has no direct grant on the protected resolution ledger.
RESET ROLE;
SELECT ok((SELECT effective_work_minutes IS NULL AND schedule_delta_minutes IS NULL AND detected_overtime_minutes IS NULL
  FROM public.attendance_session_totals WHERE session_id='a8200000-0000-4000-8000-000000000005'),
  'open sessions do not expose accumulating time as finalized work or overtime');
SELECT ok((SELECT presence_minutes>=2879 AND status='open' FROM public.attendance_session_totals
  WHERE session_id='a8200000-0000-4000-8000-000000000005'),
  'elapsed presence remains distinguishable from unavailable finalized work');
SET LOCAL ROLE service_role;
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SELECT throws_ok($$INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events) VALUES ('a2100000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000002','a5100000-0000-4000-8000-000000000001','Synthetic privileged bypass','[]'::jsonb)$$,'42501',NULL,'service_role without an authenticated user cannot forge a request');
SELECT throws_ok($$SELECT public.review_attendance_adjustment('a0000000-0000-4000-8000-000000000001',true,'Synthetic privileged review')$$,'42501',NULL,'service_role RPC call is rejected without an authenticated user identity');
RESET ROLE;
INSERT INTO public.supervisors(company_id,membership_id) VALUES ('a2100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000003');
INSERT INTO public.supervisor_branches(company_id,membership_id,branch_id) VALUES ('a2100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000003','a3100000-0000-4000-8000-000000000001');
INSERT INTO public.schedule_templates(id,company_id,branch_id,name,kind) VALUES
 ('a9200000-0000-4000-8000-000000000001','a2100000-0000-4000-8000-000000000001','a3100000-0000-4000-8000-000000000001','Synthetic immutable schedule','fixed');
INSERT INTO public.schedule_template_days(id,company_id,template_id,iso_weekday,start_local,end_local,scheduled_minutes) VALUES
 ('a9300000-0000-4000-8000-000000000001','a2100000-0000-4000-8000-000000000001','a9200000-0000-4000-8000-000000000001',extract(isodow from current_date)::smallint,'09:00','17:00',480);
INSERT INTO public.break_rules(id,company_id,code,name,effective_from,counts_as_work,required) VALUES
 ('a9100000-0000-4000-8000-000000000001','a2100000-0000-4000-8000-000000000001','immutability-break','Synthetic break',current_date,false,false);
INSERT INTO public.schedule_template_breaks(id,company_id,template_day_id,break_rule_id,planned_start_local,planned_end_local,planned_minutes) VALUES
 ('a9400000-0000-4000-8000-000000000001','a2100000-0000-4000-8000-000000000001','a9300000-0000-4000-8000-000000000001','a9100000-0000-4000-8000-000000000001','12:00','12:30',30);
INSERT INTO public.schedule_assignments(company_id,employee_id,template_id,branch_id,starts_on,timezone,kind,planned_start_local,planned_end_local,planned_minutes) VALUES
 ('a2100000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000001','a9200000-0000-4000-8000-000000000001','a3100000-0000-4000-8000-000000000001',current_date,'UTC','fixed','09:00','17:00',480);
INSERT INTO public.authorized_devices(id,company_id,branch_id,membership_id,label) VALUES
 ('a7100000-0000-4000-8000-000000000001','a2100000-0000-4000-8000-000000000001','a3100000-0000-4000-8000-000000000001','a6100000-0000-4000-8000-000000000003','Synthetic authorized device');
INSERT INTO private.device_token_hashes(device_id,token_hash) VALUES
 ('a7100000-0000-4000-8000-000000000001',extensions.digest(convert_to('synthetic-device-token-immutability','UTF8'),'sha256'));
INSERT INTO private.employee_qr_tokens(employee_id,token_hash) VALUES
 ('a4100000-0000-4000-8000-000000000001',extensions.digest(convert_to('synthetic-qr-token-immutability','UTF8'),'sha256'));
DO $$
DECLARE
  clock_in_at timestamptz := clock_timestamp() - interval '4 hours';
  clock_out_at timestamptz := clock_in_at + interval '130 minutes';
BEGIN
  INSERT INTO public.attendance_sessions(id,company_id,employee_id,branch_id,local_work_date,timezone,
    scheduled_start_at,scheduled_end_at,scheduled_minutes,late_tolerance_minutes,early_departure_tolerance_minutes,
    status,started_at)
  VALUES ('a8200000-0000-4000-8000-000000000004','a2100000-0000-4000-8000-000000000001',
    'a4100000-0000-4000-8000-000000000001','a3100000-0000-4000-8000-000000000001',current_date,'UTC',
    clock_in_at,clock_in_at+interval '60 minutes',60,0,0,'open',clock_in_at);
  INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,idempotency_key) VALUES
    ('a8100000-0000-4000-8000-000000000010','a2100000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000004','clock_in',1,clock_in_at,'a5100000-0000-4000-8000-000000000003','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000020');
  INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,idempotency_key,metadata) VALUES
    ('a8100000-0000-4000-8000-000000000012','a2100000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000004','break_start',2,clock_in_at+interval '60 minutes','a5100000-0000-4000-8000-000000000003','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000022','{"break_rule_id":"a9100000-0000-4000-8000-000000000001"}');
  INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,idempotency_key) VALUES
    ('a8100000-0000-4000-8000-000000000013','a2100000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000004','break_end',3,clock_in_at+interval '70 minutes','a5100000-0000-4000-8000-000000000003','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000023');
  INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,idempotency_key) VALUES
    ('a8100000-0000-4000-8000-000000000011','a2100000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000004','clock_out',4,clock_out_at,'a5100000-0000-4000-8000-000000000003','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000021');
  INSERT INTO public.overtime_authorizations(company_id,session_id,minutes,status,requested_by,decided_by,reason,requested_at,decided_at)
  VALUES ('a2100000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000004',30,'approved',
    'a5100000-0000-4000-8000-000000000002','a5100000-0000-4000-8000-000000000001','Synthetic approved overtime',clock_in_at,clock_in_at+interval '1 minute');
END;
$$;
SELECT set_config('test.impact_session_id','a8200000-0000-4000-8000-000000000004',true);
CREATE TEMP TABLE impact_baseline AS
SELECT (SELECT to_jsonb(s) FROM public.attendance_sessions s WHERE s.id=current_setting('test.impact_session_id')::uuid) session_row,
       (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.sequence_no) FROM public.attendance_events e WHERE e.session_id=current_setting('test.impact_session_id')::uuid) event_rows,
       (SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.started_at),'[]'::jsonb) FROM public.attendance_breaks b WHERE b.session_id=current_setting('test.impact_session_id')::uuid) break_rows,
       (SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM public.overtime_authorizations o WHERE o.session_id=current_setting('test.impact_session_id')::uuid) overtime_rows,
       (SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb) FROM public.audit_log a
         WHERE a.entity_id IN (current_setting('test.impact_session_id')::uuid,
           'a8100000-0000-4000-8000-000000000010'::uuid,'a8100000-0000-4000-8000-000000000011'::uuid,
           'a8100000-0000-4000-8000-000000000012'::uuid,'a8100000-0000-4000-8000-000000000013'::uuid)
           OR (a.entity_table='overtime_authorizations' AND a.company_id='a2100000-0000-4000-8000-000000000001')) audit_rows;

-- Positive path: a real authenticated supervisor calls the supported RPC.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000003"}',true);
SELECT set_config('test.event_id', public.confirm_employee_attendance('a2100000-0000-4000-8000-000000000001','synthetic-qr-token-immutability','',
 'synthetic-device-token-immutability','clock_in','a8100000-0000-4000-8000-000000000001',null)->>'eventId', true);
SELECT ok(current_setting('test.event_id')::uuid IS NOT NULL, 'authorized supervisor RPC records legitimate clock-in');
SELECT set_config('test.replay_result', public.confirm_employee_attendance('a2100000-0000-4000-8000-000000000001','synthetic-qr-token-immutability','',
 'synthetic-device-token-immutability','clock_in','a8100000-0000-4000-8000-000000000001',null)::text, true);
SELECT set_config('test.break_start_result', public.confirm_employee_attendance('a2100000-0000-4000-8000-000000000001','synthetic-qr-token-immutability','',
 'synthetic-device-token-immutability','break_start','a8100000-0000-4000-8000-000000000005','a9100000-0000-4000-8000-000000000001')::text, true);
SELECT set_config('test.break_end_result', public.confirm_employee_attendance('a2100000-0000-4000-8000-000000000001','synthetic-qr-token-immutability','',
 'synthetic-device-token-immutability','break_end','a8100000-0000-4000-8000-000000000006',null)::text, true);
SELECT set_config('test.clock_out_result', public.confirm_employee_attendance('a2100000-0000-4000-8000-000000000001','synthetic-qr-token-immutability','',
 'synthetic-device-token-immutability','clock_out','a8100000-0000-4000-8000-000000000007',null)::text, true);
SELECT ok((current_setting('test.replay_result')::jsonb->>'duplicate')::boolean
  AND current_setting('test.replay_result')::jsonb->>'eventId'=current_setting('test.event_id')
  AND (current_setting('test.replay_result')::jsonb->>'occurredAt')::timestamptz=(SELECT occurred_at FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid),
  'same idempotency key replays the original event and timestamp');
SELECT ok((SELECT array_agg(event_type::text ORDER BY sequence_no)=ARRAY['clock_in','break_start','break_end','clock_out'] AND count(*)=4
             FROM public.attendance_events WHERE session_id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid))
  AND (SELECT status='closed' AND ended_at IS NOT NULL FROM public.attendance_sessions WHERE id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid))
  AND (SELECT ended_at IS NOT NULL FROM public.attendance_breaks WHERE session_id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid)),
  'authorized RPCs complete the full attendance and break sequence and close calculated state');
RESET ROLE;
INSERT INTO public.audit_log(company_id,actor_user_id,action,entity_table,entity_id,before_data,after_data)
VALUES ('a2100000-0000-4000-8000-000000000001','a5100000-0000-4000-8000-000000000003','TEST_BASELINE','attendance_events',current_setting('test.event_id')::uuid,'{}','{"synthetic":true}');
CREATE TEMP TABLE immutability_baseline AS
 SELECT (SELECT to_jsonb(e) FROM public.attendance_events e WHERE e.id=current_setting('test.event_id')::uuid) AS event_row,
        (SELECT to_jsonb(a) FROM public.audit_log a WHERE a.action='TEST_BASELINE' AND a.entity_id=current_setting('test.event_id')::uuid) AS audit_row,
        (SELECT jsonb_agg(to_jsonb(e) ORDER BY sequence_no) FROM public.attendance_events e WHERE session_id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid)) AS events_rows,
        (SELECT to_jsonb(s) FROM public.attendance_sessions s WHERE id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid)) AS session_row,
        (SELECT jsonb_agg(to_jsonb(b) ORDER BY started_at) FROM public.attendance_breaks b WHERE session_id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid)) AS break_rows;
CREATE FUNCTION pg_temp.immutability_intact() RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_temp,public,pg_catalog AS $$
 SELECT b.event_row=(SELECT to_jsonb(e) FROM public.attendance_events e WHERE e.id=current_setting('test.event_id')::uuid)
    AND b.audit_row=(SELECT to_jsonb(a) FROM public.audit_log a WHERE a.action='TEST_BASELINE' AND a.entity_id=current_setting('test.event_id')::uuid)
    AND b.events_rows=(SELECT jsonb_agg(to_jsonb(e) ORDER BY sequence_no) FROM public.attendance_events e WHERE session_id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid))
    AND b.session_row=(SELECT to_jsonb(s) FROM public.attendance_sessions s WHERE id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid))
    AND b.break_rows=(SELECT jsonb_agg(to_jsonb(br) ORDER BY started_at) FROM public.attendance_breaks br WHERE session_id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid))
 FROM pg_temp.immutability_baseline b
$$;
CREATE FUNCTION pg_temp.impact_proposal(p_session_id uuid,p_clock_in_delta integer,p_clock_out_delta integer)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_temp,public,pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('event_type',e.event_type,
   'occurred_at',e.occurred_at + case when e.event_type='clock_in' then make_interval(mins=>p_clock_in_delta) else make_interval(mins=>p_clock_out_delta) end)
   order by e.sequence_no),'[]'::jsonb)
 FROM public.attendance_events e WHERE e.session_id=p_session_id
$$;
CREATE FUNCTION pg_temp.impact_break_proposal(p_session_id uuid,p_break_end_delta integer)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_temp,public,pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('event_type',e.event_type,
   'occurred_at',e.occurred_at + case when e.event_type='break_end' then make_interval(mins=>p_break_end_delta) else interval '0' end)
   order by e.sequence_no),'[]'::jsonb)
 FROM public.attendance_events e WHERE e.session_id=p_session_id
$$;
CREATE FUNCTION pg_temp.employee_request_state(p_adjustment_id uuid,p_request_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_temp,public,pg_catalog AS $$
 SELECT jsonb_build_object(
   'item',(SELECT to_jsonb(a) FROM public.attendance_adjustments a WHERE a.id=p_adjustment_id),
   'request_rows',(SELECT count(*) FROM public.attendance_adjustments a WHERE a.requested_by='a5100000-0000-4000-8000-000000000004'::uuid AND a.client_request_id=p_request_id),
   'audit_rows',(SELECT count(*) FROM public.audit_log l WHERE l.entity_table='attendance_adjustments' AND l.entity_id=p_adjustment_id)
 )
$$;
CREATE FUNCTION pg_temp.impact_baseline_intact() RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_temp,public,pg_catalog AS $$
 SELECT b.session_row=(SELECT to_jsonb(s) FROM public.attendance_sessions s WHERE s.id=current_setting('test.impact_session_id')::uuid)
    AND b.event_rows=(SELECT jsonb_agg(to_jsonb(e) ORDER BY e.sequence_no) FROM public.attendance_events e WHERE e.session_id=current_setting('test.impact_session_id')::uuid)
    AND b.break_rows=(SELECT coalesce(jsonb_agg(to_jsonb(br) ORDER BY br.started_at),'[]'::jsonb) FROM public.attendance_breaks br WHERE br.session_id=current_setting('test.impact_session_id')::uuid)
    AND b.overtime_rows=(SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM public.overtime_authorizations o WHERE o.session_id=current_setting('test.impact_session_id')::uuid)
    AND b.audit_rows=(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb) FROM public.audit_log a
      WHERE a.entity_id IN (current_setting('test.impact_session_id')::uuid,
        'a8100000-0000-4000-8000-000000000010'::uuid,'a8100000-0000-4000-8000-000000000011'::uuid,
        'a8100000-0000-4000-8000-000000000012'::uuid,'a8100000-0000-4000-8000-000000000013'::uuid)
        OR (a.entity_table='overtime_authorizations' AND a.company_id='a2100000-0000-4000-8000-000000000001'))
 FROM pg_temp.impact_baseline b
$$;
SELECT ok(pg_temp.immutability_intact(),'positive RPC sequence created stable full event, session, break and audit baseline');

-- Each application role is exercised through the authenticated database role
-- with its real JWT uid/company membership claims. Compare full evidence after
-- every rejected operation, not just the statement's row count.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000001"}',true);
RESET ROLE;
SELECT is(private.classify_attendance_adjustment_impact('{}','[]',NULL)->>'classification','indeterminada','legacy evidence without a capture timestamp is never retroactively classified');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000001"}',true);
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events,
    evidence_captured_at,impact_classification,impact_reasons,impact_rules_version,impact_evidence,impact_classified_at)
  VALUES ('a2100000-0000-4000-8000-000000000001',current_setting('test.impact_session_id')::uuid,(select auth.uid()),
    'Synthetic neutral request',pg_temp.impact_proposal(current_setting('test.impact_session_id')::uuid,-1,-1),
    '2000-01-01T00:00:00Z','perjudicial','["forged"]','client-v99','{"forged":true}','2000-01-01T00:00:00Z')
  RETURNING id
)
SELECT set_config('test.impact_neutral_id',(SELECT id::text FROM request),true);
SELECT is((SELECT impact_classification FROM public.attendance_adjustments WHERE id=current_setting('test.impact_neutral_id')::uuid),'neutral','a changed event timeline with unchanged labor indicators is classified as neutral');
SELECT ok((SELECT impact_rules_version='qr021-v1' AND impact_reasons<>'["forged"]'::jsonb AND evidence_captured_at>'2000-01-02'::timestamptz
  AND impact_evidence->'original'->>'authorized_overtime_minutes'='30'
  AND impact_evidence->'proposed'->>'authorized_overtime_minutes'='30'
  FROM public.attendance_adjustments WHERE id=current_setting('test.impact_neutral_id')::uuid),'classification, reasons, evidence time, and overtime evidence are server-derived');
SELECT is((SELECT after_data->>'impact_classification' FROM public.audit_log WHERE entity_table='attendance_adjustments' AND entity_id=current_setting('test.impact_neutral_id')::uuid AND action='INSERT'),'neutral','classification is included in the protected request audit record');
SELECT throws_ok(format('INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events,
    evidence_captured_at,impact_classification,impact_reasons,impact_rules_version,impact_evidence,impact_classified_at)
  VALUES (%L::uuid,current_setting(''test.impact_session_id'')::uuid,(select auth.uid()),%L,pg_temp.impact_proposal(current_setting(''test.impact_session_id'')::uuid,0,0),
    %L::timestamptz,%L,%L::jsonb,%L,%L::jsonb,%L::timestamptz)',
  'a2100000-0000-4000-8000-000000000001','Synthetic no-op request','2000-01-01T00:00:00Z','perjudicial','["forged"]','client-v99','{"forged":true}','2000-01-01T00:00:00Z'),
  '23514','correction_proposal_no_effective_changes','an identical event replacement cannot create an agreement, and rejected input has no side effects');
SELECT is((SELECT count(*)::integer FROM public.attendance_adjustments WHERE company_id='a2100000-0000-4000-8000-000000000001'
  AND session_id=current_setting('test.impact_session_id')::uuid AND reason='Synthetic no-op request'),0,
  'rejected no-op proposal creates no request row');
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('a2100000-0000-4000-8000-000000000001',current_setting('test.impact_session_id')::uuid,(select auth.uid()),
    'Synthetic work reduction',pg_temp.impact_proposal(current_setting('test.impact_session_id')::uuid,0,-30)) RETURNING id
)
SELECT set_config('test.impact_harm_id',(SELECT id::text FROM request),true);
SELECT is((SELECT impact_classification FROM public.attendance_adjustments WHERE id=current_setting('test.impact_harm_id')::uuid),'perjudicial','reducing recognized work and detected overtime is harmful');
SELECT ok((SELECT impact_reasons @> '["reduce_horas_trabajadas_reconocidas","reduce_horas_extra_detectadas"]'::jsonb
  FROM public.attendance_adjustments WHERE id=current_setting('test.impact_harm_id')::uuid),'harmful work and detected overtime reasons are retained');
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('a2100000-0000-4000-8000-000000000001',current_setting('test.impact_session_id')::uuid,(select auth.uid()),
    'Synthetic work increase',pg_temp.impact_proposal(current_setting('test.impact_session_id')::uuid,0,30)) RETURNING id
)
SELECT set_config('test.impact_favorable_id',(SELECT id::text FROM request),true);
SELECT is((SELECT impact_classification FROM public.attendance_adjustments WHERE id=current_setting('test.impact_favorable_id')::uuid),'favorable','increasing verified work and detected overtime is favorable');
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('a2100000-0000-4000-8000-000000000001',current_setting('test.impact_session_id')::uuid,(select auth.uid()),
    'Synthetic rest reduction',pg_temp.impact_break_proposal(current_setting('test.impact_session_id')::uuid,-5)) RETURNING id
)
SELECT set_config('test.impact_break_id',(SELECT id::text FROM request),true);
SELECT ok((SELECT impact_classification='perjudicial' AND impact_reasons @> '["reduce_horas_de_descanso_registradas"]'::jsonb
  FROM public.attendance_adjustments WHERE id=current_setting('test.impact_break_id')::uuid),'reducing recorded rest is harmful even if work minutes increase');
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('a2100000-0000-4000-8000-000000000001',current_setting('test.impact_session_id')::uuid,(select auth.uid()),
    'Synthetic attendance removal','[]'::jsonb) RETURNING id
)
SELECT set_config('test.impact_removed_id',(SELECT id::text FROM request),true);
SELECT is((SELECT impact_classification FROM public.attendance_adjustments WHERE id=current_setting('test.impact_removed_id')::uuid),'perjudicial','removing all original attendance events is harmful');
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('a2100000-0000-4000-8000-000000000001',current_setting('test.impact_session_id')::uuid,(select auth.uid()),
    'Synthetic lateness request',pg_temp.impact_proposal(current_setting('test.impact_session_id')::uuid,15,15)) RETURNING id
)
SELECT set_config('test.impact_late_id',(SELECT id::text FROM request),true);
SELECT ok((SELECT impact_classification='perjudicial' AND impact_reasons @> '["genera_o_incrementa_retardo"]'::jsonb
  FROM public.attendance_adjustments WHERE id=current_setting('test.impact_late_id')::uuid),'generating a historically verifiable lateness is harmful');
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('a2100000-0000-4000-8000-000000000001',current_setting('test.impact_session_id')::uuid,(select auth.uid()),
    'Synthetic mixed impact',pg_temp.impact_proposal(current_setting('test.impact_session_id')::uuid,15,30)) RETURNING id
)
SELECT set_config('test.impact_mixed_id',(SELECT id::text FROM request),true);
SELECT ok((SELECT impact_classification='perjudicial'
  AND impact_reasons @> '["aumenta_horas_trabajadas_reconocidas","genera_o_incrementa_retardo"]'::jsonb
  FROM public.attendance_adjustments WHERE id=current_setting('test.impact_mixed_id')::uuid),'a known adverse effect dominates a simultaneous favorable effect');
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('a2100000-0000-4000-8000-000000000001',current_setting('test.impact_session_id')::uuid,(select auth.uid()),
    'Synthetic unmodeled field', '[{"event_type":"clock_in","occurred_at":"2030-01-01T09:00:00Z","authorized_overtime_minutes":0}]'::jsonb) RETURNING id
)
SELECT set_config('test.impact_unknown_id',(SELECT id::text FROM request),true);
SELECT is((SELECT impact_classification FROM public.attendance_adjustments WHERE id=current_setting('test.impact_unknown_id')::uuid),'indeterminada','unknown proposed fields are not trusted or guessed');
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('a2100000-0000-4000-8000-000000000001',current_setting('test.impact_session_id')::uuid,(select auth.uid()),
    'Synthetic invalid event', '[{"event_type":"unknown","occurred_at":"2030-01-01T09:00:00Z"}]'::jsonb) RETURNING id
)
SELECT set_config('test.impact_invalid_id',(SELECT id::text FROM request),true);
SELECT is((SELECT impact_classification FROM public.attendance_adjustments WHERE id=current_setting('test.impact_invalid_id')::uuid),'indeterminada','invalid event proposals fail closed as indeterminate');
SELECT throws_ok(format('UPDATE public.attendance_adjustments SET impact_classification=''favorable'' WHERE id=%L::uuid',current_setting('test.impact_harm_id')),'42501',NULL,'application requester cannot forge or edit the impact classification');
SELECT ok(pg_temp.immutability_intact() AND (SELECT impact_classification='perjudicial' AND status='pending' FROM public.attendance_adjustments WHERE id=current_setting('test.impact_harm_id')::uuid),'classification tampering denial leaves original attendance and harmful request evidence intact');
SELECT ok(pg_temp.impact_baseline_intact(),'classification requests preserve the synthetic original session, events, breaks, overtime authorizations, and their audit rows');
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,created_at,status,reviewed_by,reason,proposed_events)
  VALUES ('a2100000-0000-4000-8000-000000000001',
    (SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid),
    'a5100000-0000-4000-8000-000000000002','2000-01-01T00:00:00Z','approved','a5100000-0000-4000-8000-000000000002',
    'Synthetic adverse absence request','[{"effect":"remove_attendance","outcome":"absence"}]'::jsonb)
  RETURNING id
)
SELECT set_config('test.absence_adjustment_id',(SELECT id::text FROM request),true);
SELECT is((SELECT status FROM public.attendance_adjustments WHERE id=current_setting('test.absence_adjustment_id')::uuid),'pending'::text,'owner proposal to convert attendance to absence is forced pending');
SELECT is((SELECT requested_by::text FROM public.attendance_adjustments WHERE id=current_setting('test.absence_adjustment_id')::uuid),'a5100000-0000-4000-8000-000000000001','requester is derived from authenticated owner, ignoring submitted identity');
SELECT is((SELECT reviewed_by FROM public.attendance_adjustments WHERE id=current_setting('test.absence_adjustment_id')::uuid),NULL::uuid,'new request clears submitted reviewer');
SELECT ok((SELECT created_at>'2000-01-02'::timestamptz FROM public.attendance_adjustments WHERE id=current_setting('test.absence_adjustment_id')::uuid),'request time is generated on the database server');
SELECT is((SELECT employee_id::text FROM public.attendance_adjustments WHERE id=current_setting('test.absence_adjustment_id')::uuid),'a4100000-0000-4000-8000-000000000001','employee identity is derived from the original session');
SELECT ok((SELECT a.evidence_event_ids=(SELECT array_agg(e.id ORDER BY e.sequence_no,e.id) FROM public.attendance_events e WHERE e.session_id=a.session_id)
  AND jsonb_array_length(a.original_values->'events')=(SELECT count(*) FROM public.attendance_events e WHERE e.session_id=a.session_id)
  AND (a.original_values->'session'->>'started_at')::timestamptz=(SELECT started_at FROM public.attendance_sessions WHERE id=a.session_id)
  FROM public.attendance_adjustments a WHERE a.id=current_setting('test.absence_adjustment_id')::uuid),'request stores evidence event references and original session/event values');
SELECT ok((SELECT jsonb_array_length(original_values->'breaks')=(SELECT count(*) FROM public.attendance_breaks WHERE session_id=a.session_id)
  AND original_values->'totals' IS NOT NULL FROM public.attendance_adjustments a WHERE id=current_setting('test.absence_adjustment_id')::uuid),'request snapshot includes original breaks and calculated totals');
SELECT throws_ok($$INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events) VALUES ('a2100000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000003',(select auth.uid()),'Synthetic cross-company request','[]'::jsonb)$$,'23503',NULL,'owner cannot submit a request against another company session');
SELECT throws_ok(format('SELECT public.review_attendance_adjustment(%L::uuid,true,%L)',current_setting('test.absence_adjustment_id'),'Synthetic self review'),'42501',NULL,'owner cannot approve own adverse absence request');
SELECT throws_ok(format('UPDATE public.attendance_adjustments SET status=''rejected'',reviewed_by=(select auth.uid()),reviewed_at=clock_timestamp() WHERE id=%L::uuid',current_setting('test.absence_adjustment_id')),'42501',NULL,'owner cannot directly forge request state');
SELECT throws_ok(format('UPDATE public.attendance_adjustments SET original_values=''{}''::jsonb WHERE id=%L::uuid',current_setting('test.absence_adjustment_id')),'42501',NULL,'owner cannot modify original evidence snapshot');
SELECT ok(pg_temp.immutability_intact() AND (SELECT status='pending' FROM public.attendance_adjustments WHERE id=current_setting('test.absence_adjustment_id')::uuid),'denied self-review and direct writes preserve originals and pending request');
RESET ROLE;
-- A previous calendar day with no verified schedule is pending evidence,
-- not an operational session. A separate open overnight session remains live
-- until its verified scheduled end.
INSERT INTO public.employees(id,company_id,branch_id,employee_number,first_name,last_name) VALUES
 ('a4100000-0000-4000-8000-000000000006','a2100000-0000-4000-8000-000000000001','a3100000-0000-4000-8000-000000000001','IMM-PENDING','Synthetic','Pending'),
 ('a4100000-0000-4000-8000-000000000007','a2100000-0000-4000-8000-000000000001','a3100000-0000-4000-8000-000000000001','IMM-NIGHT','Synthetic','Night'),
 ('a4100000-0000-4000-8000-000000000008','a2100000-0000-4000-8000-000000000001','a3100000-0000-4000-8000-000000000001','IMM-TERMINAL','Synthetic','Terminal');
INSERT INTO public.break_rules(id,company_id,code,name,effective_from,counts_as_work,required) VALUES
 ('a9100000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000001','immutability-break-old','Synthetic prior break rule',(clock_timestamp() at time zone 'UTC')::date-30,false,false);
INSERT INTO private.employee_qr_tokens(employee_id,token_hash) VALUES
 ('a4100000-0000-4000-8000-000000000006',extensions.digest(convert_to('synthetic-qr-pending','UTF8'),'sha256')),
 ('a4100000-0000-4000-8000-000000000007',extensions.digest(convert_to('synthetic-qr-night','UTF8'),'sha256')),
 ('a4100000-0000-4000-8000-000000000008',extensions.digest(convert_to('synthetic-qr-terminal','UTF8'),'sha256')),
 ('a4100000-0000-4000-8000-000000000002',extensions.digest(convert_to('synthetic-qr-foreign','UTF8'),'sha256'));
INSERT INTO public.attendance_sessions(id,company_id,employee_id,branch_id,local_work_date,timezone,status,started_at) VALUES
 ('a8200000-0000-4000-8000-000000000006','a2100000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000006','a3100000-0000-4000-8000-000000000001',(clock_timestamp() at time zone 'UTC')::date-2,'UTC','pending_review',clock_timestamp()-interval '30 hours');
INSERT INTO public.attendance_sessions(id,company_id,employee_id,branch_id,local_work_date,timezone,status,started_at) VALUES
 ('a8200000-0000-4000-8000-000000000007','a2100000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000006','a3100000-0000-4000-8000-000000000001',(clock_timestamp() at time zone 'UTC')::date-1,'UTC','open',clock_timestamp()-interval '12 hours');
INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,idempotency_key,metadata) VALUES
 ('a8100000-0000-4000-8000-000000000024','a2100000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000007','clock_in',1,clock_timestamp()-interval '12 hours','a5100000-0000-4000-8000-000000000003','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000024','{}'),
 ('a8100000-0000-4000-8000-000000000025','a2100000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000007','break_start',2,clock_timestamp()-interval '11 hours','a5100000-0000-4000-8000-000000000003','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000025','{"break_rule_id":"a9100000-0000-4000-8000-000000000002"}');
INSERT INTO public.attendance_sessions(id,company_id,employee_id,branch_id,local_work_date,timezone,status,started_at,scheduled_start_at,scheduled_end_at,scheduled_minutes)
 VALUES ('a8200000-0000-4000-8000-000000000008','a2100000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000007','a3100000-0000-4000-8000-000000000001',(clock_timestamp() at time zone 'UTC')::date-1,'UTC','open',clock_timestamp()-interval '6 hours',clock_timestamp()-interval '6 hours',clock_timestamp()+interval '2 hours',480);
INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,idempotency_key)
 VALUES ('a8100000-0000-4000-8000-000000000026','a2100000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000008','clock_in',1,clock_timestamp()-interval '6 hours','a5100000-0000-4000-8000-000000000003','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000026');
INSERT INTO public.attendance_sessions(id,company_id,employee_id,branch_id,local_work_date,timezone,status,started_at)
 VALUES ('a8200000-0000-4000-8000-000000000009','a2100000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000008','a3100000-0000-4000-8000-000000000001',(clock_timestamp() at time zone 'UTC')::date-1,'UTC','open',clock_timestamp()-interval '12 hours');
INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,idempotency_key)
 VALUES ('a8100000-0000-4000-8000-000000000027','a2100000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000009','clock_in',1,clock_timestamp()-interval '12 hours','a5100000-0000-4000-8000-000000000003','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000027');
INSERT INTO public.authorized_devices(id,company_id,branch_id,membership_id,label,device_type)
 VALUES ('a7100000-0000-4000-8000-000000000003','a2100000-0000-4000-8000-000000000001','a3100000-0000-4000-8000-000000000001',NULL,'Synthetic autonomous rotation terminal','autonomous_terminal');
INSERT INTO private.device_token_hashes(device_id,token_hash)
 VALUES ('a7100000-0000-4000-8000-000000000003',extensions.digest(convert_to('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA','UTF8'),'sha256'));

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000003"}',true);
SELECT set_config('test.rotation_preview',public.scan_employee_attendance('a2100000-0000-4000-8000-000000000001','synthetic-qr-pending','',
  'synthetic-device-token-immutability')::text,true);
SELECT ok(current_setting('test.rotation_preview')::jsonb->'allowedActions' @> '[{"type":"clock_in"}]'::jsonb
  AND current_setting('test.rotation_preview')::jsonb->'allowedActions' @> '[{"type":"break_end"}]'::jsonb
  AND current_setting('test.rotation_preview')::jsonb->>'sessionId'='a8200000-0000-4000-8000-000000000007'
  AND (current_setting('test.rotation_preview')::jsonb->'openSessionWarning'->>'pendingReview')::boolean,
  'next-day scan explicitly offers both the pending movement and a separate clock-in without losing the prior session context');
SELECT set_config('test.rotation_result',public.confirm_employee_attendance('a2100000-0000-4000-8000-000000000001','synthetic-qr-pending','',
  'synthetic-device-token-immutability','clock_in','a8100000-0000-4000-8000-000000000030',NULL)::text,true);
SELECT ok((current_setting('test.rotation_result')::jsonb->>'eventId')::uuid IS NOT NULL,
  'supervisor scanner starts the new operational session through the existing RPC');
SELECT ok((SELECT status='pending_review' AND ended_at IS NULL FROM public.attendance_sessions WHERE id='a8200000-0000-4000-8000-000000000007')
  AND (SELECT count(*)=2 FROM public.attendance_sessions WHERE employee_id='a4100000-0000-4000-8000-000000000006' AND status='pending_review')
  AND (SELECT count(*)=2 FROM public.attendance_events WHERE session_id='a8200000-0000-4000-8000-000000000007')
  AND (SELECT ended_at IS NULL FROM public.attendance_breaks WHERE session_id='a8200000-0000-4000-8000-000000000007'),
  'rotation preserves both prior sessions, original movements, open break and timestamps without an inferred exit');
SELECT ok((SELECT pending_review AND effective_work_minutes IS NULL AND schedule_delta_minutes IS NULL AND detected_overtime_minutes IS NULL
  FROM public.attendance_session_totals WHERE session_id='a8200000-0000-4000-8000-000000000007'),
  'pending session remains excluded from finalized labor totals');
SELECT ok((SELECT status='open' AND ended_at IS NULL AND local_work_date=(clock_timestamp() at time zone 'UTC')::date
  FROM public.attendance_sessions WHERE id=(SELECT session_id FROM public.attendance_events WHERE id=(current_setting('test.rotation_result')::jsonb->>'eventId')::uuid))
  AND (SELECT event_type='clock_in' AND sequence_no=1 FROM public.attendance_events WHERE id=(current_setting('test.rotation_result')::jsonb->>'eventId')::uuid),
  'new clock-in is associated only with a new operational session on the current local work date');
SELECT ok((SELECT scheduled_start_at IS NULL AND scheduled_end_at IS NULL AND scheduled_minutes IS NULL
  FROM public.attendance_sessions WHERE id=(SELECT session_id FROM public.attendance_events WHERE id=(current_setting('test.rotation_result')::jsonb->>'eventId')::uuid)),
  'employee without a schedule receives no fabricated schedule values');
SELECT ok((SELECT scheduled_start_at IS NULL AND scheduled_end_at IS NULL AND scheduled_minutes IS NULL
  FROM public.attendance_sessions WHERE id=(SELECT session_id FROM public.attendance_events WHERE id=(current_setting('test.rotation_result')::jsonb->>'eventId')::uuid)),
  'employees without an assigned schedule receive no invented schedule snapshot during rotation');
SELECT set_config('test.new_break',public.confirm_employee_attendance('a2100000-0000-4000-8000-000000000001','synthetic-qr-pending','',
  'synthetic-device-token-immutability','break_start','a8100000-0000-4000-8000-000000000031','a9100000-0000-4000-8000-000000000001')::text,true);
SELECT ok((SELECT b.session_id<> 'a8200000-0000-4000-8000-000000000007' AND b.session_id=(SELECT session_id FROM public.attendance_events WHERE id=(current_setting('test.new_break')::jsonb->>'eventId')::uuid)
  AND b.ended_at IS NULL FROM public.attendance_breaks b WHERE b.start_event_id=(current_setting('test.new_break')::jsonb->>'eventId')::uuid)
  AND (SELECT ended_at IS NULL FROM public.attendance_breaks WHERE session_id='a8200000-0000-4000-8000-000000000007'),
  'new-session break is never attached to the prior incomplete break');
SELECT set_config('test.night_preview',public.scan_employee_attendance('a2100000-0000-4000-8000-000000000001','synthetic-qr-night','',
  'synthetic-device-token-immutability')::text,true);
SELECT ok(current_setting('test.night_preview')::jsonb->'allowedActions'->0->>'type'='clock_out'
  AND current_setting('test.night_preview')::jsonb->>'openSessionWarning' IS NULL,
  'verified night shift remains the operational session across a local-date change before scheduled end');
SELECT throws_ok($$SELECT public.confirm_employee_attendance('a2100000-0000-4000-8000-000000000001','synthetic-qr-night','',
  'synthetic-device-token-immutability','clock_in','a8100000-0000-4000-8000-000000000032',NULL)$$,
  '23514',NULL,'a second operational session cannot overlap a verified overnight shift');
SELECT ok((SELECT count(*)=1 FROM pg_indexes WHERE schemaname='public' AND indexname='attendance_one_open_session_per_employee' AND indexdef ILIKE '%UNIQUE%'),
  'existing unique index still permits only one operational open session per employee');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.role','anon',true);
SELECT set_config('request.jwt.claim.sub','',true);
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT set_config('test.terminal_preview',public.scan_autonomous_attendance_terminal('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA','synthetic-qr-terminal',NULL)::text,true);
SELECT ok(current_setting('test.terminal_preview')::jsonb->'allowedActions' @> '[{"type":"clock_in"}]'::jsonb
  AND current_setting('test.terminal_preview')::jsonb->'allowedActions' @> '[{"type":"clock_out"}]'::jsonb
  AND current_setting('test.terminal_preview')::jsonb->>'sessionId'='a8200000-0000-4000-8000-000000000009'
  AND (current_setting('test.terminal_preview')::jsonb->'openSessionWarning'->>'pendingReview')::boolean,
  'autonomous terminal exposes the same explicit new-shift and prior-session actions');
SELECT set_config('test.terminal_result',public.confirm_autonomous_attendance_terminal('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA','synthetic-qr-terminal',NULL,
  'clock_in','a8100000-0000-4000-8000-000000000033',NULL)::text,true);
RESET ROLE;
SELECT ok((SELECT ev.device_id='a7100000-0000-4000-8000-000000000003' AND ev.recorded_by IS NULL AND s.status='open'
  FROM public.attendance_events ev JOIN public.attendance_sessions s ON s.company_id=ev.company_id AND s.id=ev.session_id
  WHERE ev.id=(current_setting('test.terminal_result')::jsonb->>'eventId')::uuid)
  AND (SELECT status='pending_review' AND ended_at IS NULL FROM public.attendance_sessions WHERE id='a8200000-0000-4000-8000-000000000009')
  AND (SELECT count(*)=1 FROM public.attendance_events WHERE session_id='a8200000-0000-4000-8000-000000000009'),
  'autonomous terminal rotates the stale session and records a separate new session without a human actor');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.role','anon',true);
SELECT set_config('request.jwt.claim.sub','',true);
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok($$SELECT public.scan_autonomous_attendance_terminal('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA','synthetic-qr-foreign',NULL)$$,
  'P0002',NULL,'terminal cannot scan an employee credential from another company');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000004',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000004"}',true);
SELECT throws_ok(format('INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events) VALUES (%L::uuid,(SELECT session_id FROM public.attendance_events WHERE id=%L::uuid),(select auth.uid()),%L,%L::jsonb)', 'a2100000-0000-4000-8000-000000000001',current_setting('test.event_id'),'Synthetic employee request','[]'),'42501',NULL,'employee without attendance.adjust cannot submit a correction');
SELECT ok(pg_temp.immutability_intact() AND NOT EXISTS(SELECT 1 FROM public.attendance_adjustments WHERE requested_by='a5100000-0000-4000-8000-000000000004'),'employee request denial leaves original evidence intact and creates no request');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000001"}',true);
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  SELECT 'a2100000-0000-4000-8000-000000000001',s.id,(select auth.uid()),
    'Synthetic reduce recognized hours','[{"effect":"reduce_work_minutes","minutes":120}]'::jsonb
  FROM public.attendance_sessions s WHERE s.id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid)
  RETURNING id
)
SELECT set_config('test.hours_adjustment_id',(SELECT id::text FROM request),true);
SELECT is((SELECT status FROM public.attendance_adjustments WHERE id=current_setting('test.hours_adjustment_id')::uuid),'pending'::text,'owner work-hour reduction request is stored without application');
SELECT ok(pg_temp.immutability_intact(),'work-hour proposal leaves original session, events, breaks, and audit baseline intact');
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('a2100000-0000-4000-8000-000000000001','a8200000-0000-4000-8000-000000000002',(select auth.uid()),
    'Synthetic unassigned-branch review request','[{"effect":"remove_attendance"}]'::jsonb)
  RETURNING id
)
SELECT set_config('test.foreign_branch_adjustment_id',(SELECT id::text FROM request),true);
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000003"}',true);
SELECT throws_ok(format('SELECT public.review_attendance_adjustment(%L::uuid,true,%L)',current_setting('test.foreign_branch_adjustment_id'),'Synthetic wrong branch review'),'42501',NULL,'review permission override still cannot cross supervisor branch scope');
SELECT is((SELECT count(*)::integer FROM public.attendance_adjustments WHERE id=current_setting('test.foreign_branch_adjustment_id')::uuid),0,'supervisor cannot read unassigned branch request');
RESET ROLE;
SELECT is((SELECT status::text FROM public.attendance_adjustments WHERE id=current_setting('test.foreign_branch_adjustment_id')::uuid),'pending','denied cross-branch review leaves request pending');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000001"}',true);
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000002"}',true);
SELECT is(public.review_attendance_adjustment(current_setting('test.absence_adjustment_id')::uuid,true,'Synthetic review only')::text,current_setting('test.absence_adjustment_id'),'separate administrator may record approval of the adverse proposal');
SELECT is((SELECT status::text||':'||reviewed_by::text FROM public.attendance_adjustments WHERE id=current_setting('test.absence_adjustment_id')::uuid),'approved:a5100000-0000-4000-8000-000000000002','approval records reviewer but is not an attendance mutation');
SELECT is((SELECT impact_classification FROM public.attendance_adjustments WHERE id=current_setting('test.absence_adjustment_id')::uuid),'perjudicial','administrative approval does not downgrade the harmful classification');
SELECT ok(pg_temp.immutability_intact(),'second company-controlled account cannot apply the adverse proposal to original attendance');
SELECT ok((SELECT original_values IS NOT NULL AND impact_evidence IS NOT NULL FROM public.attendance_adjustments WHERE id=current_setting('test.absence_adjustment_id')::uuid),'approval preserves the harmful request snapshots and evidence');
SELECT is((SELECT count(*)::integer FROM public.audit_log WHERE entity_table='attendance_adjustments' AND entity_id=current_setting('test.absence_adjustment_id')::uuid),2,'request and approval transitions each create an audit entry');
WITH request AS (
  INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  SELECT 'a2100000-0000-4000-8000-000000000001',s.id,(select auth.uid()),
    'Synthetic legitimate admin request','[{"effect":"clarify_clock_out"}]'::jsonb
  FROM public.attendance_sessions s WHERE s.id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid)
  RETURNING id
)
SELECT set_config('test.admin_adjustment_id',(SELECT id::text FROM request),true);
SELECT is((SELECT status::text FROM public.attendance_adjustments WHERE id=current_setting('test.admin_adjustment_id')::uuid),'pending','administrator request for a legitimate correction remains pending');
SELECT ok(pg_temp.immutability_intact(),'administrator proposal leaves original labor result unchanged');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000001"}',true);
SELECT is(public.review_attendance_adjustment(current_setting('test.admin_adjustment_id')::uuid,false,'Synthetic rejection')::text,current_setting('test.admin_adjustment_id'),'owner may reject a different administrator request');
SELECT is((SELECT status::text FROM public.attendance_adjustments WHERE id=current_setting('test.admin_adjustment_id')::uuid),'rejected','rejection is recorded as state only');
SELECT ok(pg_temp.immutability_intact(),'admin request rejection preserves original attendance');
SELECT is((SELECT count(*)::integer FROM public.audit_log WHERE entity_table='attendance_adjustments' AND entity_id=current_setting('test.admin_adjustment_id')::uuid),2,'administrator submission and owner rejection are audited');
SELECT throws_ok($$SELECT public.record_attendance_event('a2100000-0000-4000-8000-000000000001','synthetic-qr-token-immutability','synthetic-device-token-immutability','clock_in','a8100000-0000-4000-8000-000000000003',null)$$,'42501',NULL,'direct call to inherited public writer is denied'); SELECT ok(pg_temp.immutability_intact(),'legacy writer call preserves existing evidence');
SELECT throws_ok($$SELECT private.record_attendance_event('a2100000-0000-4000-8000-000000000001','synthetic-qr-token-immutability','synthetic-device-token-immutability','clock_in','a8100000-0000-4000-8000-000000000004',null)$$,'42501',NULL,'direct call to private event writer is denied'); SELECT ok(pg_temp.immutability_intact(),'private writer call preserves existing evidence');
SELECT throws_ok($$INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,recorded_by,device_id,idempotency_key) VALUES ('a8100000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000001',(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid),'clock_out',2,'a5100000-0000-4000-8000-000000000001','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000002')$$,'42501',NULL,'owner direct event INSERT denied'); SELECT ok(pg_temp.immutability_intact(),'owner event INSERT preserves evidence');
SELECT throws_ok($$UPDATE public.attendance_events SET occurred_at=occurred_at-interval '1 day' WHERE id=current_setting('test.event_id')::uuid$$,'42501',NULL,'owner direct event UPDATE denied'); SELECT ok(pg_temp.immutability_intact(),'owner event UPDATE preserves evidence');
SELECT throws_ok($$DELETE FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid$$,'42501',NULL,'owner direct event DELETE denied'); SELECT ok(pg_temp.immutability_intact(),'owner event DELETE preserves evidence');
SELECT throws_ok($$INSERT INTO public.audit_log(company_id,action,entity_table) VALUES ('a2100000-0000-4000-8000-000000000001','FORGED','companies')$$,'42501',NULL,'owner direct audit INSERT denied'); SELECT ok(pg_temp.immutability_intact(),'owner audit INSERT preserves evidence');
SELECT throws_ok($$UPDATE public.audit_log SET action='FORGED' WHERE action='TEST_BASELINE'$$,'42501',NULL,'owner direct audit UPDATE denied'); SELECT ok(pg_temp.immutability_intact(),'owner audit UPDATE preserves evidence');
SELECT throws_ok($$DELETE FROM public.audit_log WHERE action='TEST_BASELINE'$$,'42501',NULL,'owner direct audit DELETE denied'); SELECT ok(pg_temp.immutability_intact(),'owner audit DELETE preserves evidence');

SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000002"}',true);
SELECT throws_ok($$INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,recorded_by,device_id,idempotency_key) VALUES ('a8100000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000001',(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid),'clock_out',2,'a5100000-0000-4000-8000-000000000002','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000002')$$,'42501',NULL,'admin direct event INSERT denied'); SELECT ok(pg_temp.immutability_intact(),'admin event INSERT preserves evidence');
SELECT throws_ok($$UPDATE public.attendance_events SET occurred_at=occurred_at-interval '1 day' WHERE id=current_setting('test.event_id')::uuid$$,'42501',NULL,'admin direct event UPDATE denied'); SELECT ok(pg_temp.immutability_intact(),'admin event UPDATE preserves evidence');
SELECT throws_ok($$DELETE FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid$$,'42501',NULL,'admin direct event DELETE denied'); SELECT ok(pg_temp.immutability_intact(),'admin event DELETE preserves evidence');
SELECT throws_ok($$INSERT INTO public.audit_log(company_id,action,entity_table) VALUES ('a2100000-0000-4000-8000-000000000001','FORGED','companies')$$,'42501',NULL,'admin direct audit INSERT denied'); SELECT ok(pg_temp.immutability_intact(),'admin audit INSERT preserves evidence');
SELECT throws_ok($$UPDATE public.audit_log SET action='FORGED' WHERE action='TEST_BASELINE'$$,'42501',NULL,'admin direct audit UPDATE denied'); SELECT ok(pg_temp.immutability_intact(),'admin audit UPDATE preserves evidence');
SELECT throws_ok($$DELETE FROM public.audit_log WHERE action='TEST_BASELINE'$$,'42501',NULL,'admin direct audit DELETE denied'); SELECT ok(pg_temp.immutability_intact(),'admin audit DELETE preserves evidence');

SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000003"}',true);
SELECT throws_ok($$INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,recorded_by,device_id,idempotency_key) VALUES ('a8100000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000001',(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid),'clock_out',2,'a5100000-0000-4000-8000-000000000003','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000002')$$,'42501',NULL,'supervisor direct event INSERT denied'); SELECT ok(pg_temp.immutability_intact(),'supervisor event INSERT preserves evidence');
SELECT throws_ok($$UPDATE public.attendance_events SET occurred_at=occurred_at-interval '1 day' WHERE id=current_setting('test.event_id')::uuid$$,'42501',NULL,'supervisor direct event UPDATE denied'); SELECT ok(pg_temp.immutability_intact(),'supervisor event UPDATE preserves evidence');
SELECT throws_ok($$DELETE FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid$$,'42501',NULL,'supervisor direct event DELETE denied'); SELECT ok(pg_temp.immutability_intact(),'supervisor event DELETE preserves evidence');
SELECT throws_ok($$INSERT INTO public.audit_log(company_id,action,entity_table) VALUES ('a2100000-0000-4000-8000-000000000001','FORGED','companies')$$,'42501',NULL,'supervisor direct audit INSERT denied'); SELECT ok(pg_temp.immutability_intact(),'supervisor audit INSERT preserves evidence');
SELECT throws_ok($$UPDATE public.audit_log SET action='FORGED' WHERE action='TEST_BASELINE'$$,'42501',NULL,'supervisor direct audit UPDATE denied'); SELECT ok(pg_temp.immutability_intact(),'supervisor audit UPDATE preserves evidence');
SELECT throws_ok($$DELETE FROM public.audit_log WHERE action='TEST_BASELINE'$$,'42501',NULL,'supervisor direct audit DELETE denied'); SELECT ok(pg_temp.immutability_intact(),'supervisor audit DELETE preserves evidence');

SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000004',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000004"}',true);
SELECT throws_ok($$INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,recorded_by,device_id,idempotency_key) VALUES ('a8100000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000001',(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid),'clock_out',2,'a5100000-0000-4000-8000-000000000004','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000002')$$,'42501',NULL,'employee direct event INSERT denied'); SELECT ok(pg_temp.immutability_intact(),'employee event INSERT preserves evidence');
SELECT throws_ok($$UPDATE public.attendance_events SET occurred_at=occurred_at-interval '1 day' WHERE id=current_setting('test.event_id')::uuid$$,'42501',NULL,'employee direct event UPDATE denied'); SELECT ok(pg_temp.immutability_intact(),'employee event UPDATE preserves evidence');
SELECT throws_ok($$DELETE FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid$$,'42501',NULL,'employee direct event DELETE denied'); SELECT ok(pg_temp.immutability_intact(),'employee event DELETE preserves evidence');
SELECT throws_ok($$INSERT INTO public.audit_log(company_id,action,entity_table) VALUES ('a2100000-0000-4000-8000-000000000001','FORGED','companies')$$,'42501',NULL,'employee direct audit INSERT denied'); SELECT ok(pg_temp.immutability_intact(),'employee audit INSERT preserves evidence');
SELECT throws_ok($$UPDATE public.audit_log SET action='FORGED' WHERE action='TEST_BASELINE'$$,'42501',NULL,'employee direct audit UPDATE denied'); SELECT ok(pg_temp.immutability_intact(),'employee audit UPDATE preserves evidence');
SELECT throws_ok($$DELETE FROM public.audit_log WHERE action='TEST_BASELINE'$$,'42501',NULL,'employee direct audit DELETE denied'); SELECT ok(pg_temp.immutability_intact(),'employee audit DELETE preserves evidence');

RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.role','anon',true);
SELECT set_config('request.jwt.claims','{"role":"anon"}',true);
SELECT throws_ok($$INSERT INTO public.attendance_events(id,company_id,session_id,event_type,sequence_no,recorded_by,device_id,idempotency_key) VALUES ('a8100000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000001',(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid),'clock_out',2,'a5100000-0000-4000-8000-000000000001','a7100000-0000-4000-8000-000000000001','a8100000-0000-4000-8000-000000000002')$$,'42501',NULL,'anon direct event INSERT denied'); SELECT ok(pg_temp.immutability_intact(),'anon event INSERT preserves evidence');
SELECT throws_ok($$UPDATE public.attendance_events SET occurred_at=occurred_at-interval '1 day' WHERE id=current_setting('test.event_id')::uuid$$,'42501',NULL,'anon direct event UPDATE denied'); SELECT ok(pg_temp.immutability_intact(),'anon event UPDATE preserves evidence');
SELECT throws_ok($$DELETE FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid$$,'42501',NULL,'anon direct event DELETE denied'); SELECT ok(pg_temp.immutability_intact(),'anon event DELETE preserves evidence');
SELECT throws_ok($$INSERT INTO public.audit_log(company_id,action,entity_table) VALUES ('a2100000-0000-4000-8000-000000000001','FORGED','companies')$$,'42501',NULL,'anon direct audit INSERT denied'); SELECT ok(pg_temp.immutability_intact(),'anon audit INSERT preserves evidence');
SELECT throws_ok($$UPDATE public.audit_log SET action='FORGED' WHERE action='TEST_BASELINE'$$,'42501',NULL,'anon direct audit UPDATE denied'); SELECT ok(pg_temp.immutability_intact(),'anon audit UPDATE preserves evidence');
SELECT throws_ok($$DELETE FROM public.audit_log WHERE action='TEST_BASELINE'$$,'42501',NULL,'anon direct audit DELETE denied'); SELECT ok(pg_temp.immutability_intact(),'anon audit DELETE preserves evidence');
RESET ROLE;

-- No direct mutation of calculated session/break state; administrative
-- deactivation is allowed and must retain the original event and timestamp.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000002"}',true);
SELECT throws_ok($$INSERT INTO public.schedule_template_days(id,company_id,template_id,iso_weekday,start_local,end_local,scheduled_minutes) VALUES ('a9300000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000001','a9200000-0000-4000-8000-000000000001',((extract(isodow from current_date)::integer % 7)+1)::smallint,'10:00','18:00',480)$$,'23514',NULL,'administrator cannot add a new scheduled day to an assigned template');
SELECT throws_ok($$INSERT INTO public.schedule_template_breaks(id,company_id,template_day_id,break_rule_id,planned_start_local,planned_end_local,planned_minutes) VALUES ('a9400000-0000-4000-8000-000000000002','a2100000-0000-4000-8000-000000000001','a9300000-0000-4000-8000-000000000001','a9100000-0000-4000-8000-000000000001','13:00','13:30',30)$$,'23514',NULL,'administrator cannot add a planned break to an assigned template');
SELECT ok((SELECT count(*)=1 FROM public.schedule_template_days WHERE template_id='a9200000-0000-4000-8000-000000000001') AND (SELECT count(*)=1 FROM public.schedule_template_breaks WHERE template_day_id='a9300000-0000-4000-8000-000000000001'),'denied additions leave assigned weekday and planned break evidence unchanged');
SELECT throws_ok($$UPDATE public.schedule_assignments SET planned_start_local='10:00' WHERE company_id='a2100000-0000-4000-8000-000000000001' AND employee_id='a4100000-0000-4000-8000-000000000001'$$,'42501',NULL,'administrator cannot directly rewrite an assigned schedule retroactively');
SELECT ok(pg_temp.immutability_intact() AND (SELECT planned_start_local='09:00'::time FROM public.schedule_assignments WHERE employee_id='a4100000-0000-4000-8000-000000000001')
  AND (SELECT scheduled_start_at=((local_work_date + time '09:00') AT TIME ZONE timezone) FROM public.attendance_sessions WHERE id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid)),
  'denied assignment rewrite preserves schedule source and attendance snapshot');
SELECT throws_ok($$UPDATE public.schedule_template_days SET start_local='10:00' WHERE id='a9300000-0000-4000-8000-000000000001'$$,'23514',NULL,'administrator cannot rewrite an assigned template day retroactively');
SELECT ok(pg_temp.immutability_intact() AND (SELECT start_local='09:00'::time FROM public.schedule_template_days WHERE id='a9300000-0000-4000-8000-000000000001'),
  'denied template edit preserves historical schedule and attendance evidence');
SELECT throws_ok($$UPDATE public.break_rules SET counts_as_work=true WHERE id='a9100000-0000-4000-8000-000000000001'$$,'23514',NULL,'administrator cannot rewrite a break rule referenced by an assigned schedule');
SELECT ok((SELECT counts_as_work=false FROM public.break_rules WHERE id='a9100000-0000-4000-8000-000000000001') AND EXISTS (SELECT 1 FROM public.schedule_template_breaks WHERE id='a9400000-0000-4000-8000-000000000001'),
  'denied break-rule edit preserves the assigned schedule break evidence');
SELECT throws_ok($$UPDATE public.attendance_sessions SET ended_at=clock_timestamp(),status='closed' WHERE employee_id='a4100000-0000-4000-8000-000000000001'$$,'42501',NULL,'admin cannot alter session calculated outcome directly');
SELECT throws_ok($$UPDATE public.attendance_breaks SET counts_as_work=true WHERE session_id=(SELECT session_id FROM public.attendance_events WHERE id=current_setting('test.event_id')::uuid)$$,'42501',NULL,'admin cannot alter break calculation directly');
SELECT throws_ok($$DELETE FROM public.employees WHERE id='a4100000-0000-4000-8000-000000000001'$$,'42501',NULL,'admin cannot hard-delete an employee with historical attendance'); SELECT ok(pg_temp.immutability_intact(),'employee DELETE attempt preserves history');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000002"}',true);
SELECT throws_ok($$DELETE FROM public.branches WHERE id='a3100000-0000-4000-8000-000000000001'$$,'23503',NULL,'admin branch deletion is blocked by historical employee/session references'); SELECT ok(pg_temp.immutability_intact(),'branch DELETE attempt preserves event and audit evidence');
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000001"}',true);
SELECT throws_ok($$DELETE FROM public.companies WHERE id='a2100000-0000-4000-8000-000000000001'$$,'42501',NULL,'owner cannot directly delete company and cascade history'); SELECT ok(pg_temp.immutability_intact(),'company DELETE attempt preserves evidence');
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000002"}',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000004',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000004"}',true);
SELECT ok(has_function_privilege('authenticated','public.submit_my_attendance_adjustment(uuid,uuid,text,jsonb)','EXECUTE'),'authenticated may use the narrow self-request RPC');
SELECT ok(NOT has_function_privilege('anon','public.submit_my_attendance_adjustment(uuid,uuid,text,jsonb)','EXECUTE'),'anon cannot submit employee correction requests');
SELECT ok(NOT has_function_privilege('service_role','public.submit_my_attendance_adjustment(uuid,uuid,text,jsonb)','EXECUTE'),'service_role cannot invoke the employee correction RPC');
CREATE TEMP TABLE employee_request_baseline AS
SELECT (SELECT to_jsonb(s) FROM public.attendance_sessions s WHERE s.id=current_setting('test.impact_session_id')::uuid) session_row,
       (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.sequence_no) FROM public.attendance_events e WHERE e.session_id=current_setting('test.impact_session_id')::uuid) event_rows,
       (SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.started_at),'[]'::jsonb) FROM public.attendance_breaks b WHERE b.session_id=current_setting('test.impact_session_id')::uuid) break_rows;
SELECT set_config('test.employee_request_id','a8500000-0000-4000-8000-000000000001',true);
SELECT set_config('test.employee_request_proposal',pg_temp.impact_proposal(current_setting('test.impact_session_id')::uuid,0,0)::text,true);
SELECT set_config('test.employee_request_result',public.submit_my_attendance_adjustment(
  current_setting('test.impact_session_id')::uuid,current_setting('test.employee_request_id')::uuid,
  'Employee reports an omitted movement',current_setting('test.employee_request_proposal')::jsonb)::text,true);
SELECT ok(current_setting('test.employee_request_result')::jsonb->>'status'='pending'
  AND (current_setting('test.employee_request_result')::jsonb->>'correctionApplied')::boolean=false,
  'employee can submit a structured request for own active session; no correction is applied');
SELECT ok((pg_temp.employee_request_state((current_setting('test.employee_request_result')::jsonb->>'id')::uuid,
    current_setting('test.employee_request_id')::uuid)->'item'->>'requested_by')='a5100000-0000-4000-8000-000000000004'
  AND (pg_temp.employee_request_state((current_setting('test.employee_request_result')::jsonb->>'id')::uuid,
    current_setting('test.employee_request_id')::uuid)->'item'->>'employee_id')='a4100000-0000-4000-8000-000000000001'
  AND pg_temp.employee_request_state((current_setting('test.employee_request_result')::jsonb->>'id')::uuid,
    current_setting('test.employee_request_id')::uuid)->'item'->>'impact_classification'
      IN ('favorable','neutral','perjudicial','indeterminada')
  AND (pg_temp.employee_request_state((current_setting('test.employee_request_result')::jsonb->>'id')::uuid,
    current_setting('test.employee_request_id')::uuid)->'item'->>'impact_rules_version')='qr021-v1'
  AND (pg_temp.employee_request_state((current_setting('test.employee_request_result')::jsonb->>'id')::uuid,
    current_setting('test.employee_request_id')::uuid)->>'audit_rows')::integer>0,
  'request identity, employee and classification are server-derived and audited');
SELECT set_config('test.employee_request_retry',public.submit_my_attendance_adjustment(
  current_setting('test.impact_session_id')::uuid,current_setting('test.employee_request_id')::uuid,
  'Employee reports an omitted movement',current_setting('test.employee_request_proposal')::jsonb)::text,true);
SELECT ok((current_setting('test.employee_request_retry')::jsonb->>'duplicate')::boolean
  AND current_setting('test.employee_request_retry')::jsonb->>'id'=current_setting('test.employee_request_result')::jsonb->>'id'
  AND (pg_temp.employee_request_state((current_setting('test.employee_request_result')::jsonb->>'id')::uuid,
    current_setting('test.employee_request_id')::uuid)->>'request_rows')::integer=1,
  'same request id retries return the single original request');
SELECT throws_ok($$SELECT public.submit_my_attendance_adjustment(current_setting('test.impact_session_id')::uuid,
  'a8500000-0000-4000-8000-000000000002'::uuid,'Duplicate distinct request id',current_setting('test.employee_request_proposal')::jsonb)$$,
  '23505',NULL,'a second employee request for the same session is rejected while one is pending');
SELECT throws_ok($$SELECT public.submit_my_attendance_adjustment('a8200000-0000-4000-8000-000000000003'::uuid,
  'a8500000-0000-4000-8000-000000000003'::uuid,'Foreign company request',current_setting('test.employee_request_proposal')::jsonb)$$,
  '42501',NULL,'employee cannot submit a request for another company employee session');
SELECT throws_ok($$INSERT INTO public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  VALUES ('a2100000-0000-4000-8000-000000000001',current_setting('test.impact_session_id')::uuid,(select auth.uid()),
  'Direct employee insert attempt',current_setting('test.employee_request_proposal')::jsonb)$$,
  '42501',NULL,'employee cannot bypass the validated request RPC with direct table INSERT');
SELECT ok((SELECT session_row=(SELECT to_jsonb(s) FROM public.attendance_sessions s WHERE s.id=current_setting('test.impact_session_id')::uuid)
  AND event_rows=(SELECT jsonb_agg(to_jsonb(e) ORDER BY e.sequence_no) FROM public.attendance_events e WHERE e.session_id=current_setting('test.impact_session_id')::uuid)
  AND break_rows=(SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.started_at),'[]'::jsonb) FROM public.attendance_breaks b WHERE b.session_id=current_setting('test.impact_session_id')::uuid)
  FROM pg_temp.employee_request_baseline),
  'employee correction request preserves the session, original event and break rows');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','a5100000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a5100000-0000-4000-8000-000000000002"}',true);
UPDATE public.employees SET active=false WHERE id='a4100000-0000-4000-8000-000000000001';
SELECT ok(pg_temp.immutability_intact() AND (SELECT active=false FROM public.employees WHERE id='a4100000-0000-4000-8000-000000000001')
  AND EXISTS (SELECT 1 FROM public.schedule_assignments WHERE company_id='a2100000-0000-4000-8000-000000000001' AND employee_id='a4100000-0000-4000-8000-000000000001' AND starts_on=current_date AND ends_on IS NULL),
  'authorized employee deactivation preserves original attendance and the existing schedule assignment');
RESET ROLE;
SELECT ok(NOT has_table_privilege('authenticated','public.employees','DELETE'), 'application cannot hard-delete employees');
SELECT ok(has_table_privilege('authenticated','public.branches','DELETE'), 'branch DELETE grant exists and requires FK/cascade review');
SELECT ok(NOT has_table_privilege('authenticated','public.companies','DELETE'), 'application cannot directly delete companies');
SELECT ok((SELECT confdeltype='r' FROM pg_constraint WHERE conrelid='public.attendance_sessions'::regclass AND confrelid='public.branches'::regclass LIMIT 1), 'session branch FK is RESTRICT, blocking branch deletion with history');

SELECT * FROM finish();
ROLLBACK;
