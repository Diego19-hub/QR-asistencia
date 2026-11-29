-- Focused QR-027 tests. Fixtures are synthetic and the transaction is rolled back.
BEGIN;
SELECT plan(43);

SELECT has_table('public','attendance_labor_exceptions','labor exceptions are represented as a separate historical evidence table');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.attendance_labor_exceptions'::regclass),'exception evidence is protected by RLS');
SELECT ok(NOT has_table_privilege('authenticated','public.attendance_labor_exceptions','INSERT') AND NOT has_table_privilege('authenticated','public.attendance_labor_exceptions','UPDATE') AND NOT has_table_privilege('authenticated','public.attendance_labor_exceptions','DELETE'),'application identities have no direct exception table writes');
SELECT ok(NOT has_table_privilege('anon','public.attendance_labor_exceptions','SELECT') AND NOT has_table_privilege('anon','public.attendance_labor_exceptions','INSERT'),'anonymous clients cannot access labor exceptions');
SELECT ok(NOT has_table_privilege('service_role','public.attendance_labor_exceptions','INSERT') AND NOT has_table_privilege('service_role','public.attendance_labor_exceptions','UPDATE') AND NOT has_table_privilege('service_role','public.attendance_labor_exceptions','DELETE'),'service_role also lacks direct exception-table writes');
SELECT ok(has_function_privilege('authenticated','public.record_attendance_labor_exception(uuid,text,date,date,uuid,uuid,time,time,text,text)','EXECUTE') AND NOT has_function_privilege('anon','public.record_attendance_labor_exception(uuid,text,date,date,uuid,uuid,time,time,text,text)','EXECUTE'),'only authenticated users can submit exception evidence through RPC');
SELECT ok(has_function_privilege('authenticated','public.get_attendance_obligation(uuid,uuid,date)','EXECUTE') AND NOT has_function_privilege('anon','public.get_attendance_obligation(uuid,uuid,date)','EXECUTE'),'obligation lookup is authenticated only');
SELECT ok((SELECT prosecdef AND 'search_path=""'=ANY(proconfig) FROM pg_proc WHERE oid='public.get_attendance_obligation(uuid,uuid,date)'::regprocedure),'lookup RPC is isolated and performs explicit authorization');
SELECT ok((SELECT prosecdef AND 'search_path=""'=ANY(proconfig) FROM pg_proc WHERE oid='public.record_attendance_labor_exception(uuid,text,date,date,uuid,uuid,time,time,text,text)'::regprocedure),'write RPC is isolated and performs explicit authorization');
SELECT ok(NOT has_function_privilege('service_role','public.get_attendance_obligation(uuid,uuid,date)','EXECUTE') AND NOT has_function_privilege('service_role','public.record_attendance_labor_exception(uuid,text,date,date,uuid,uuid,time,time,text,text)','EXECUTE'),'service_role has no user-facing exception RPC grants');
SELECT ok(EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.attendance_labor_exceptions'::regclass AND tgname='attendance_labor_exception_append_only' AND NOT tgisinternal),'exceptions cannot be changed after recording');
SELECT ok(EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.attendance_labor_exceptions'::regclass AND tgname='audit_attendance_labor_exceptions' AND NOT tgisinternal),'exception creation is captured in protected audit history');

INSERT INTO public.companies(id,name,legal_name,require_employee_pin) VALUES
 ('d2100000-0000-4000-8000-000000000001','Obligation A','Synthetic A',false),
 ('d2100000-0000-4000-8000-000000000002','Obligation B','Synthetic B',false);
INSERT INTO public.branches(id,company_id,name,timezone) VALUES
 ('d3100000-0000-4000-8000-000000000001','d2100000-0000-4000-8000-000000000001','A branch','America/Mexico_City'),
 ('d3100000-0000-4000-8000-000000000002','d2100000-0000-4000-8000-000000000002','B branch','UTC');
INSERT INTO auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at) VALUES
 ('d5100000-0000-4000-8000-000000000001','authenticated','authenticated','obligation-owner@example.invalid','','now()','now()','now()'),
 ('d5100000-0000-4000-8000-000000000002','authenticated','authenticated','obligation-worker@example.invalid','','now()','now()','now()'),
 ('d5100000-0000-4000-8000-000000000003','authenticated','authenticated','obligation-foreign@example.invalid','','now()','now()','now()'),
 ('d5100000-0000-4000-8000-000000000004','authenticated','authenticated','obligation-supervisor@example.invalid','','now()','now()','now()');
INSERT INTO public.employees(id,company_id,branch_id,employee_number,first_name,last_name,auth_user_id,hired_on,active) VALUES
 ('d4100000-0000-4000-8000-000000000001','d2100000-0000-4000-8000-000000000001','d3100000-0000-4000-8000-000000000001','OB-A','Synthetic','Worker','d5100000-0000-4000-8000-000000000002',current_date-30,true),
 ('d4100000-0000-4000-8000-000000000002','d2100000-0000-4000-8000-000000000002','d3100000-0000-4000-8000-000000000002','OB-B','Foreign','Worker','d5100000-0000-4000-8000-000000000003',null,true),
 ('d4100000-0000-4000-8000-000000000003','d2100000-0000-4000-8000-000000000001','d3100000-0000-4000-8000-000000000001','OB-I','Inactive','Worker',null,current_date-30,false),
 ('d4100000-0000-4000-8000-000000000004','d2100000-0000-4000-8000-000000000001','d3100000-0000-4000-8000-000000000001','OB-L','Late schedule','Worker',null,current_date-30,true);
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
INSERT INTO public.company_memberships(id,company_id,user_id,role,active) VALUES
 ('d6100000-0000-4000-8000-000000000001','d2100000-0000-4000-8000-000000000001','d5100000-0000-4000-8000-000000000001','owner',true),
 ('d6100000-0000-4000-8000-000000000002','d2100000-0000-4000-8000-000000000001','d5100000-0000-4000-8000-000000000002','employee',true),
 ('d6100000-0000-4000-8000-000000000003','d2100000-0000-4000-8000-000000000002','d5100000-0000-4000-8000-000000000003','employee',true),
 ('d6100000-0000-4000-8000-000000000004','d2100000-0000-4000-8000-000000000001','d5100000-0000-4000-8000-000000000004','supervisor',true);
RESET ROLE;
INSERT INTO public.supervisors(company_id,membership_id) VALUES('d2100000-0000-4000-8000-000000000001','d6100000-0000-4000-8000-000000000004');
INSERT INTO public.supervisor_branches(company_id,membership_id,branch_id) VALUES('d2100000-0000-4000-8000-000000000001','d6100000-0000-4000-8000-000000000004','d3100000-0000-4000-8000-000000000001');

-- Schedule has one weekday of evidence (overnight); other weekdays are verified rest days.
INSERT INTO public.schedule_templates(id,company_id,branch_id,name,kind,workday_type,entry_tolerance_minutes,effective_from)
 VALUES('d9200000-0000-4000-8000-000000000001','d2100000-0000-4000-8000-000000000001','d3100000-0000-4000-8000-000000000001','Synthetic overnight','fixed','night',10,current_date-30);
INSERT INTO public.schedule_template_days(id,company_id,template_id,iso_weekday,start_local,end_local,scheduled_minutes)
 VALUES('d9300000-0000-4000-8000-000000000001','d2100000-0000-4000-8000-000000000001','d9200000-0000-4000-8000-000000000001',extract(isodow from current_date-1)::smallint,'22:00','06:00',480),
       ('d9300000-0000-4000-8000-000000000002','d2100000-0000-4000-8000-000000000001','d9200000-0000-4000-8000-000000000001',extract(isodow from current_date-2)::smallint,'22:00','06:00',480);
INSERT INTO public.schedule_templates(id,company_id,branch_id,name,kind,workday_type,entry_tolerance_minutes,effective_from)
 VALUES('d9200000-0000-4000-8000-000000000002','d2100000-0000-4000-8000-000000000001','d3100000-0000-4000-8000-000000000001','Synthetic late-created schedule','fixed','day',0,current_date-30);
INSERT INTO public.schedule_template_days(id,company_id,template_id,iso_weekday,start_local,end_local,scheduled_minutes)
 VALUES('d9300000-0000-4000-8000-000000000003','d2100000-0000-4000-8000-000000000001','d9200000-0000-4000-8000-000000000002',extract(isodow from (clock_timestamp() at time zone 'America/Mexico_City')::date)::smallint,'00:00','01:00',60);
INSERT INTO public.break_rules(id,company_id,code,name,effective_from,counts_as_work,required) VALUES
 ('d9100000-0000-4000-8000-000000000001','d2100000-0000-4000-8000-000000000001','obligation-break','Synthetic planned break',current_date-30,false,false);
INSERT INTO public.schedule_template_breaks(company_id,template_day_id,break_rule_id,planned_start_local,planned_end_local,planned_minutes)
 VALUES('d2100000-0000-4000-8000-000000000001','d9300000-0000-4000-8000-000000000001','d9100000-0000-4000-8000-000000000001','02:00','02:30',30);
INSERT INTO public.schedule_assignments(company_id,employee_id,template_id,branch_id,starts_on,timezone,kind,planned_start_local,planned_end_local,planned_minutes)
 VALUES('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001','d9200000-0000-4000-8000-000000000001','d3100000-0000-4000-8000-000000000001',current_date-30,'America/Mexico_City','fixed','22:00','06:00',480),
       ('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000003','d9200000-0000-4000-8000-000000000001','d3100000-0000-4000-8000-000000000001',current_date-30,'America/Mexico_City','fixed','22:00','06:00',480),
       ('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000004','d9200000-0000-4000-8000-000000000002','d3100000-0000-4000-8000-000000000001',(clock_timestamp() at time zone 'America/Mexico_City')::date,'America/Mexico_City','fixed','00:00','01:00',60);

SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','d5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-4000-8000-000000000001"}',true);
SET LOCAL ROLE authenticated;
SELECT is(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date-1)->>'status','obligation_confirmed','verified assignment confirms the scheduled workday');
SELECT is(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date-1)->>'timezone','America/Mexico_City','the historical assignment timezone is returned');
SELECT is(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date-1)->>'entryToleranceMinutes','10','verifiable schedule tolerance is returned');
SELECT is(jsonb_array_length(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date-1)->'plannedBreaks'),1,'planned breaks are reported from the assigned schedule');
SELECT ok((public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date-1)->>'scheduledEndAt')::timestamptz > (public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date-1)->>'scheduledStartAt')::timestamptz + interval '7 hours','overnight end resolves after the start across local midnight');
SELECT is(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date)->>'status','non_obligatory','an effective fixed template weekday without a workday row is a verified rest day');
SELECT ok(position('no demuestra que no exista una justificación' in public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date)::text)>0,'no exception row is explicitly not treated as proof that no justification exists');
SELECT is(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000003',current_date-1)->>'status','obligation_confirmed','inactive employees retain queryable verified schedule history for authorized managers');
SELECT is(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000004',(clock_timestamp() at time zone 'America/Mexico_City')::date)->>'status','insufficient_historical_information','an assignment recorded after its same-day scheduled start does not create a retroactive obligation');
SELECT is(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date-40)->>'status','outside_employment_period','a known hire date prevents obligations from being inferred before employment');
SELECT throws_ok($$SELECT public.get_attendance_obligation('d2100000-0000-4000-8000-000000000002','d4100000-0000-4000-8000-000000000002',current_date)$$,'42501',NULL,'company owner cannot use a company/employee identifier pair from another tenant');

SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','d5100000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-4000-8000-000000000001"}',true);
SET LOCAL ROLE authenticated;
SELECT set_config('test.exception_id',public.record_attendance_labor_exception('d2100000-0000-4000-8000-000000000001','vacation',current_date-1,current_date-1,'d4100000-0000-4000-8000-000000000001',null,null,null,'approved','VAC-REF-1')::text,true);
SELECT is(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date-1)->>'status','authorized_exception','authorized full-day vacation is not treated as a fault');
SELECT is((SELECT recorded_by::text FROM public.attendance_labor_exceptions WHERE id=current_setting('test.exception_id')::uuid),'d5100000-0000-4000-8000-000000000001','recording actor comes from authenticated identity');
SELECT ok((SELECT recorded_at is not null and status='authorized' and exception_type='vacation' and reference_code='VAC-REF-1' FROM public.attendance_labor_exceptions WHERE id=current_setting('test.exception_id')::uuid),'server persists status, timestamp and reference without free-form medical detail');
SELECT set_config('test.company_day_id',public.record_attendance_labor_exception('d2100000-0000-4000-8000-000000000001','non_working_day',current_date-1,current_date-1,null,null,null,null,'legal_reference','HOL-REF-1')::text,true);
SELECT is(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date-1)->>'status','contradictory','overlapping company-wide and employee-specific exceptions are surfaced as contradictory evidence');
SELECT throws_ok($$UPDATE public.attendance_labor_exceptions SET reference_code='changed' WHERE id=current_setting('test.exception_id')::uuid$$,'42501',NULL,'authenticated users cannot rewrite exception evidence');
SELECT throws_ok($$DELETE FROM public.attendance_labor_exceptions WHERE id=current_setting('test.exception_id')::uuid$$,'42501',NULL,'authenticated users cannot delete exception evidence');
SELECT throws_ok($$INSERT INTO public.attendance_labor_exceptions(company_id,employee_id,exception_type,status,starts_on,ends_on,reason_code,recorded_by) VALUES('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001','vacation','authorized',current_date-1,current_date-1,'approved','d5100000-0000-4000-8000-000000000001')$$,'42501',NULL,'direct inserts are denied even for an owner');
SELECT throws_ok($$SELECT public.record_attendance_labor_exception('d2100000-0000-4000-8000-000000000001','vacation',current_date-1,current_date-1,'d4100000-0000-4000-8000-000000000001',null,null,null,'approved',null)$$,'23P01',NULL,'duplicate or overlapping exceptions for one employee are rejected');
SELECT set_config('test.partial_exception_id',public.record_attendance_labor_exception('d2100000-0000-4000-8000-000000000001','authorized_permission',current_date-2,current_date-2,'d4100000-0000-4000-8000-000000000001',null,'23:00','02:00','approved','PERM-REF-1')::text,true);
SELECT is(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date-2)->>'status','partial_exception','partial permission does not imply a full-day exception');
SELECT is((public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date-2)->>'partialCoveredMinutes')::integer,180,'partial exception minutes are clipped to the overnight scheduled interval');
SELECT set_config('test.incapacity_id',public.record_attendance_labor_exception('d2100000-0000-4000-8000-000000000001','incapacity',current_date-3,current_date-3,'d4100000-0000-4000-8000-000000000001',null,null,null,'other','INC-REF-1')::text,true);
SELECT is((SELECT status FROM public.attendance_labor_exceptions WHERE id=current_setting('test.incapacity_id')::uuid),'registered','incapacity evidence is recorded, not treated as administrative authorization');
SELECT set_config('test.audit_count',(SELECT count(*)::text FROM public.audit_log WHERE entity_table='attendance_labor_exceptions' AND entity_id=current_setting('test.exception_id')::uuid),true);
SELECT is(current_setting('test.audit_count')::integer,1,'exception creation creates one linked audit entry');
RESET ROLE;

SELECT set_config('request.jwt.claim.sub','d5100000-0000-4000-8000-000000000004',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-4000-8000-000000000004"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.record_attendance_labor_exception('d2100000-0000-4000-8000-000000000001','vacation',current_date-4,current_date-4,'d4100000-0000-4000-8000-000000000001',null,null,null,'approved',null)$$,'42501',NULL,'branch supervisor without employees.manage cannot register employee exceptions');
RESET ROLE;

-- Employee can inspect their own records; foreign identity cannot query or read another tenant.
SELECT set_config('request.jwt.claim.sub','d5100000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-4000-8000-000000000002"}',true);
SET LOCAL ROLE authenticated;
SELECT is(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000001',current_date-1)->>'status','contradictory','employee query preserves the conflicting status and does not infer a fault');
SELECT is((SELECT count(*)::integer FROM public.attendance_labor_exceptions),3,'employee can see only their own exception evidence');
SELECT throws_ok($$SELECT public.get_attendance_obligation('d2100000-0000-4000-8000-000000000002','d4100000-0000-4000-8000-000000000002',current_date)$$,'42501',NULL,'employee cannot query another company obligation');
SELECT throws_ok($$SELECT public.get_attendance_obligation('d2100000-0000-4000-8000-000000000001','d4100000-0000-4000-8000-000000000003',current_date-1)$$,'42501',NULL,'active employee cannot query inactive employee details through a changed identifier');
RESET ROLE;

-- No schedule evidence and unknown hire date is never converted to a presumed obligation.
SELECT set_config('request.jwt.claim.sub','d5100000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"d5100000-0000-4000-8000-000000000003"}',true);
SET LOCAL ROLE authenticated;
SELECT is(public.get_attendance_obligation('d2100000-0000-4000-8000-000000000002','d4100000-0000-4000-8000-000000000002',current_date-100)->>'status','insufficient_historical_information','absence of assignment and hire evidence remains explicitly insufficient');
RESET ROLE;

SELECT is((SELECT count(*)::integer FROM public.attendance_sessions WHERE company_id='d2100000-0000-4000-8000-000000000001'),0,'obligation and exception recording do not create or modify attendance sessions');
SELECT is((SELECT count(*)::integer FROM public.attendance_events WHERE company_id='d2100000-0000-4000-8000-000000000001'),0,'obligation and exception recording do not create or modify original events');

SELECT * FROM finish();
ROLLBACK;
