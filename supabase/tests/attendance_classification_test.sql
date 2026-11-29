-- QR-028: synthetic, transactional tests for daily labor classification.
BEGIN;
SELECT plan(24);

SELECT has_function('public','attendance_labor_history_summary',ARRAY['uuid','date','date','uuid','uuid','text','text','text','boolean'],'combined bounded labor/attendance summary exists');
SELECT has_function('public','attendance_history_first_date',ARRAY['uuid','uuid','uuid','text'],'historical coverage starts from schedule or attendance evidence');
SELECT ok(has_function_privilege('authenticated','public.attendance_labor_history_summary(uuid,date,date,uuid,uuid,text,text,text,boolean)','EXECUTE') AND NOT has_function_privilege('anon','public.attendance_labor_history_summary(uuid,date,date,uuid,uuid,text,text,text,boolean)','EXECUTE'),'summary RPC is available only to authenticated callers');
SELECT ok((SELECT NOT prosecdef FROM pg_proc WHERE oid='public.attendance_labor_history_summary(uuid,date,date,uuid,uuid,text,text,text,boolean)'::regprocedure),'summary wrapper runs as invoker');
SELECT ok((SELECT prosecdef AND 'search_path=""'=ANY(proconfig) FROM pg_proc WHERE oid='private.attendance_labor_day_classifications(uuid,date,date,uuid,uuid,text)'::regprocedure),'bounded classifier is isolated and enforces explicit caller scope');

INSERT INTO public.companies(id,name,legal_name,require_employee_pin) VALUES
 ('e2100000-0000-4000-8000-000000000001','Classification A','Synthetic A',false),
 ('e2100000-0000-4000-8000-000000000002','Classification B','Synthetic B',false);
INSERT INTO public.branches(id,company_id,name,timezone) VALUES
 ('e3100000-0000-4000-8000-000000000001','e2100000-0000-4000-8000-000000000001','A branch','America/Mexico_City'),
 ('e3100000-0000-4000-8000-000000000002','e2100000-0000-4000-8000-000000000002','B branch','UTC');
INSERT INTO auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at) VALUES
 ('e5100000-0000-4000-8000-000000000001','authenticated','authenticated','classification-owner@example.invalid','','now()','now()','now()'),
 ('e5100000-0000-4000-8000-000000000002','authenticated','authenticated','classification-foreign@example.invalid','','now()','now()','now()');
INSERT INTO public.employees(id,company_id,branch_id,employee_number,first_name,last_name,hired_on,active) VALUES
 ('e4100000-0000-4000-8000-000000000001','e2100000-0000-4000-8000-000000000001','e3100000-0000-4000-8000-000000000001','CL-A','Synthetic','Worker',current_date-5,true),
 ('e4100000-0000-4000-8000-000000000002','e2100000-0000-4000-8000-000000000002','e3100000-0000-4000-8000-000000000002','CL-B','Foreign','Worker',current_date-5,true),
 ('e4100000-0000-4000-8000-000000000003','e2100000-0000-4000-8000-000000000001','e3100000-0000-4000-8000-000000000001','CL-V','Variable','Worker',current_date-5,true),
 ('e4100000-0000-4000-8000-000000000004','e2100000-0000-4000-8000-000000000002','e3100000-0000-4000-8000-000000000002','CL-L','Long range','Worker',current_date-100001,true);
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
INSERT INTO public.company_memberships(id,company_id,user_id,role,active) VALUES
 ('e6100000-0000-4000-8000-000000000001','e2100000-0000-4000-8000-000000000001','e5100000-0000-4000-8000-000000000001','owner',true),
 ('e6100000-0000-4000-8000-000000000002','e2100000-0000-4000-8000-000000000002','e5100000-0000-4000-8000-000000000002','owner',true);
RESET ROLE;
INSERT INTO public.schedule_templates(id,company_id,branch_id,name,kind,workday_type,entry_tolerance_minutes,effective_from)
 VALUES('e9200000-0000-4000-8000-000000000001','e2100000-0000-4000-8000-000000000001','e3100000-0000-4000-8000-000000000001','Classification schedule','fixed','day',10,current_date-30);
INSERT INTO public.schedule_template_days(id,company_id,template_id,iso_weekday,start_local,end_local,scheduled_minutes)
 SELECT ('e9300000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,'e2100000-0000-4000-8000-000000000001','e9200000-0000-4000-8000-000000000001',g,'09:00','17:00',480
 FROM generate_series(1,7) g WHERE g<>extract(isodow from current_date-3)::integer;
INSERT INTO public.schedule_templates(id,company_id,branch_id,name,kind,workday_type,entry_tolerance_minutes,effective_from)
 VALUES('e9200000-0000-4000-8000-000000000002','e2100000-0000-4000-8000-000000000001','e3100000-0000-4000-8000-000000000001','Variable schedule','variable','day',0,current_date-30);
INSERT INTO public.schedule_template_days(id,company_id,template_id,iso_weekday,start_local,end_local,scheduled_minutes)
 VALUES('e9300000-0000-4000-8000-000000000008','e2100000-0000-4000-8000-000000000001','e9200000-0000-4000-8000-000000000002',1,'09:00','17:00',480);
INSERT INTO public.schedule_templates(id,company_id,branch_id,name,kind,workday_type,entry_tolerance_minutes,effective_from)
 VALUES('e9200000-0000-4000-8000-000000000003','e2100000-0000-4000-8000-000000000002','e3100000-0000-4000-8000-000000000002','Long-range schedule','fixed','day',0,current_date-100001);
INSERT INTO public.schedule_template_days(id,company_id,template_id,iso_weekday,start_local,end_local,scheduled_minutes)
 VALUES('e9300000-0000-4000-8000-000000000009','e2100000-0000-4000-8000-000000000002','e9200000-0000-4000-8000-000000000003',1,'09:00','17:00',480);
INSERT INTO public.schedule_assignments(id,company_id,employee_id,template_id,branch_id,starts_on,ends_on,timezone,kind,planned_start_local,planned_end_local,planned_minutes)
 VALUES('e9400000-0000-4000-8000-000000000001','e2100000-0000-4000-8000-000000000001','e4100000-0000-4000-8000-000000000001','e9200000-0000-4000-8000-000000000001','e3100000-0000-4000-8000-000000000001',current_date-5,current_date,'America/Mexico_City','fixed','09:00','17:00',480);
INSERT INTO public.schedule_assignments(id,company_id,employee_id,template_id,branch_id,starts_on,ends_on,timezone,kind,planned_start_local,planned_end_local,planned_minutes)
 VALUES('e9400000-0000-4000-8000-000000000003','e2100000-0000-4000-8000-000000000001','e4100000-0000-4000-8000-000000000003','e9200000-0000-4000-8000-000000000002','e3100000-0000-4000-8000-000000000001',current_date-5,current_date,'America/Mexico_City','variable',null,null,480);
INSERT INTO public.schedule_assignments(id,company_id,employee_id,template_id,branch_id,starts_on,ends_on,timezone,kind,planned_start_local,planned_end_local,planned_minutes)
 VALUES('e9400000-0000-4000-8000-000000000004','e2100000-0000-4000-8000-000000000002','e4100000-0000-4000-8000-000000000004','e9200000-0000-4000-8000-000000000003','e3100000-0000-4000-8000-000000000002',current_date-100001,current_date,'UTC','fixed','09:00','17:00',480);
INSERT INTO public.attendance_sessions(id,company_id,employee_id,branch_id,assignment_id,local_work_date,timezone,scheduled_start_at,scheduled_end_at,scheduled_minutes,status,started_at,ended_at)
 VALUES('e9500000-0000-4000-8000-000000000001','e2100000-0000-4000-8000-000000000001','e4100000-0000-4000-8000-000000000001','e3100000-0000-4000-8000-000000000001','e9400000-0000-4000-8000-000000000001',current_date-1,'America/Mexico_City',(current_date-1+time '09:00') at time zone 'America/Mexico_City',(current_date-1+time '17:00') at time zone 'America/Mexico_City',480,'closed',(current_date-1+time '09:00') at time zone 'America/Mexico_City',(current_date-1+time '17:00') at time zone 'America/Mexico_City');
INSERT INTO public.attendance_sessions(id,company_id,employee_id,branch_id,assignment_id,local_work_date,timezone,scheduled_start_at,scheduled_end_at,scheduled_minutes,status,started_at,ended_at)
 VALUES('e9500000-0000-4000-8000-000000000002','e2100000-0000-4000-8000-000000000001','e4100000-0000-4000-8000-000000000001','e3100000-0000-4000-8000-000000000001','e9400000-0000-4000-8000-000000000001',current_date-3,'America/Mexico_City',null,null,null,'closed',(current_date-3+time '10:00') at time zone 'America/Mexico_City',(current_date-3+time '11:00') at time zone 'America/Mexico_City');
INSERT INTO public.attendance_sessions(id,company_id,employee_id,branch_id,assignment_id,local_work_date,timezone,scheduled_start_at,scheduled_end_at,scheduled_minutes,status,started_at,ended_at)
 VALUES('e9500000-0000-4000-8000-000000000003','e2100000-0000-4000-8000-000000000001','e4100000-0000-4000-8000-000000000001','e3100000-0000-4000-8000-000000000001',null,current_date-6,'America/Mexico_City',null,null,null,'closed',(current_date-6+time '10:00') at time zone 'America/Mexico_City',(current_date-6+time '11:00') at time zone 'America/Mexico_City');

SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','e5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"e5100000-0000-4000-8000-000000000001"}',true);
SET LOCAL ROLE authenticated;
SELECT set_config('test.exception_id',public.record_attendance_labor_exception('e2100000-0000-4000-8000-000000000001','vacation',current_date-2,current_date-2,'e4100000-0000-4000-8000-000000000001',null,null,null,'approved','CL-VAC-1')::text,true);
SELECT set_config('test.partial_id',public.record_attendance_labor_exception('e2100000-0000-4000-8000-000000000001','authorized_permission',current_date-4,current_date-4,'e4100000-0000-4000-8000-000000000001',null,'10:00','12:00','approved','CL-PERM-1')::text,true);
SELECT set_config('test.incapacity_id',public.record_attendance_labor_exception('e2100000-0000-4000-8000-000000000001','incapacity',current_date-3,current_date-3,'e4100000-0000-4000-8000-000000000001',null,null,null,'other','CL-INCAP-1')::text,true);
SELECT is(public.attendance_history_first_date('e2100000-0000-4000-8000-000000000001',null,null,'all'),current_date-6,'historical default includes an unscheduled original session before schedule evidence');
SELECT is((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,null,'all','all','day',false)->>'status'),'complete','small historical summary completes');
SELECT is((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,null,'all','all','day',false)#>>'{metrics,scheduled_verifiable_days}')::integer,4,'verified workday and rest-day schedule evidence is separated');
SELECT is((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,null,'all','all','day',false)#>>'{metrics,possible_absences}')::integer,1,'missing scan on one elapsed scheduled day is only a possible absence');
SELECT is((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,null,'all','all','day',false)#>>'{metrics,justified_absences}')::integer,1,'authorized full-day exception is excluded from possible absence');
SELECT is((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,null,'all','all','day',false)#>>'{metrics,partial_exception_days}')::integer,1,'partial permission is recognized only on its scheduled interval');
SELECT is((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,null,'all','all','day',false)#>>'{metrics,attendance_registered_days}')::integer,2,'attendance on a verified rest day remains recorded but does not become an obligation');
SELECT is((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,null,'all','all','day',false)#>>'{metrics,non_working_days}')::integer,1,'a verified fixed-schedule rest day is not a possible absence');
SELECT ok((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,null,'all','all','day',false)#>>'{metrics,registered_incapacity_days}')::integer=1 AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,null,'all','all','day',false)->'labor_series'->'items') bucket WHERE bucket->>'period_start'=to_char(current_date-3,'YYYY-MM-DD') AND (bucket->>'registered_incapacity_days')::integer=1),'registered incapacity is distinct in global and daily server aggregates and does not count as authorization');
SELECT ok((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,null,'all','all','day',false)#>>'{metrics,authorized_exception_days}')::integer=1 AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,null,'all','all','day',false)->'labor_series'->'items') bucket WHERE bucket->>'period_start'=to_char(current_date-2,'YYYY-MM-DD') AND (bucket->>'authorized_exception_days')::integer=1),'authorized exceptions are distinct from justified absences in global and daily aggregates');
SELECT is((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,'e4100000-0000-4000-8000-000000000001','all','all','day',false)#>>'{metrics,attendance_percentage}')::numeric,33.33,'verified employee percentage uses its complete exigible denominator and excludes justified/rest days');
SELECT is((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,'e4100000-0000-4000-8000-000000000001','all','all','day',false)#>>'{metrics,attendance_percentage_detail,denominator}')::integer,3,'verified employee percentage returns its explicit denominator');
SELECT ok((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-6,current_date-1,null,'e4100000-0000-4000-8000-000000000001','all','all','day',false)#>>'{metrics,attendance_percentage}') IS NULL AND (public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-6,current_date-1,null,'e4100000-0000-4000-8000-000000000001','all','all','day',false)#>>'{metrics,attendance_percentage_detail,denominator}')::integer>0 AND (public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-6,current_date-1,null,'e4100000-0000-4000-8000-000000000001','all','all','day',false)#>>'{metrics,insufficient_information_days}')::integer>0 AND (public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-6,current_date-1,null,'e4100000-0000-4000-8000-000000000001','all','all','day',false)#>>'{unavailable_indicators,attendance_percentage}')~'insuficiente','an unassigned historical attendance with unknown obligations makes a partial percentage unavailable with an explicit reason');
SELECT ok((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,'e4100000-0000-4000-8000-000000000003','all','all','day',false)#>>'{metrics,attendance_percentage}') is null AND (public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000001',current_date-5,current_date-1,null,'e4100000-0000-4000-8000-000000000003','all','all','day',false)#>>'{metrics,insufficient_information_days}')::integer>0,'variable schedules produce explicit insufficient information and no fabricated percentage');
SELECT throws_ok($$SELECT public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000002',current_date-5,current_date-1,null,null,'all','all','day',false)$$,'42501',NULL,'cross-company summary is denied');
SELECT set_config('request.jwt.claim.sub','e5100000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"e5100000-0000-4000-8000-000000000002"}',true);
SELECT ok((public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000002',current_date-100001,current_date,null,'e4100000-0000-4000-8000-000000000004','all','all','day',false)->>'status')='resource_limit' AND NOT (public.attendance_labor_history_summary('e2100000-0000-4000-8000-000000000002',current_date-100001,current_date,null,'e4100000-0000-4000-8000-000000000004','all','all','day',false) ? 'metrics'),'periods above 100,000 classified days return an explicit limit without partial metrics');
SELECT set_config('request.jwt.claim.sub','e5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"e5100000-0000-4000-8000-000000000001"}',true);
SELECT is((SELECT count(*)::integer FROM public.attendance_sessions WHERE company_id='e2100000-0000-4000-8000-000000000001'),3,'classification and summary do not modify original attendance sessions');
SELECT is((SELECT count(*)::integer FROM public.attendance_events WHERE company_id='e2100000-0000-4000-8000-000000000001'),0,'classification does not create or modify original events');
SELECT is((SELECT count(*)::integer FROM public.attendance_labor_exceptions WHERE id=current_setting('test.exception_id')::uuid),1,'classification preserves exception evidence');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
