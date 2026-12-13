-- QR-065.4/.5 bilateral agreement, versioning and projections. Synthetic/local only.
begin;
select plan(112);

select ok((select application_enabled=true from private.attendance_correction_feature_config where singleton), 'bilateral application is enabled by the QR-067.2 migration');
select ok(not has_table_privilege('authenticated','private.attendance_correction_feature_config','INSERT,UPDATE,DELETE')
  and not has_table_privilege('anon','private.attendance_correction_feature_config','INSERT,UPDATE,DELETE')
  and not has_table_privilege('service_role','private.attendance_correction_feature_config','INSERT,UPDATE,DELETE')
  and not exists(select 1 from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl
    where c.oid='private.attendance_correction_feature_config'::regclass and acl.grantee=0
      and acl.privilege_type in ('INSERT','UPDATE','DELETE')),
  'authenticated, anon, service_role, and PUBLIC have no direct write access to the server-only application flag');
select ok(not has_function_privilege('authenticated','private.attendance_correction_application_pending_reason(uuid)','EXECUTE')
  and not has_function_privilege('anon','private.attendance_correction_application_pending_reason(uuid)','EXECUTE')
  and not has_function_privilege('service_role','private.attendance_correction_application_pending_reason(uuid)','EXECUTE'),
  'application-blocker details are available only through the authorized response RPC');
select ok((select relrowsecurity from pg_class where oid='public.attendance_correction_responses'::regclass), 'response ledger has RLS');
select ok((select relrowsecurity from pg_class where oid='public.attendance_correction_resolutions'::regclass), 'resolution ledger has RLS');
select ok(not has_table_privilege('authenticated','public.attendance_correction_responses','INSERT,UPDATE,DELETE')
  and not has_table_privilege('authenticated','public.attendance_correction_resolutions','INSERT,UPDATE,DELETE'), 'application actors cannot mutate either ledger directly');
select ok(has_function_privilege('authenticated','public.respond_to_attendance_correction(uuid,integer,text,text,text,uuid)','EXECUTE')
  and not has_function_privilege('anon','public.respond_to_attendance_correction(uuid,integer,text,text,text,uuid)','EXECUTE')
  and not has_function_privilege('service_role','public.respond_to_attendance_correction(uuid,integer,text,text,text,uuid)','EXECUTE'), 'only authenticated users can invoke the response RPC');
select ok(not has_function_privilege('authenticated','private.apply_attendance_correction_agreement(uuid)','EXECUTE'), 'internal projection function is not callable by application users');
select ok(not has_function_privilege('authenticated','private.attendance_correction_timeline_matches(jsonb,jsonb)','EXECUTE')
  and not has_function_privilege('anon','private.attendance_correction_timeline_matches(jsonb,jsonb)','EXECUTE')
  and not has_function_privilege('service_role','private.attendance_correction_timeline_matches(jsonb,jsonb)','EXECUTE')
  and not exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
    where p.oid='private.attendance_correction_timeline_matches(jsonb,jsonb)'::regprocedure
      and acl.grantee=0 and acl.privilege_type='EXECUTE'),
  'timeline comparison helper is not directly callable by authenticated, anon, service_role or PUBLIC');

insert into public.companies(id,name,legal_name) values
 ('c2100000-0000-4000-8000-000000000001','Agreement A','Synthetic tenant A'),
 ('c2100000-0000-4000-8000-000000000002','Agreement B','Synthetic tenant B');
insert into public.branches(id,company_id,name,timezone) values
 ('c3100000-0000-4000-8000-000000000001','c2100000-0000-4000-8000-000000000001','Agreement branch','UTC'),
 ('c3100000-0000-4000-8000-000000000002','c2100000-0000-4000-8000-000000000002','Foreign branch','UTC');
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at) values
 ('c5100000-0000-4000-8000-000000000001','authenticated','authenticated','agreement-owner@example.invalid','','now()','now()','now()'),
 ('c5100000-0000-4000-8000-000000000002','authenticated','authenticated','agreement-employee@example.invalid','','now()','now()','now()'),
 ('c5100000-0000-4000-8000-000000000003','authenticated','authenticated','agreement-foreign@example.invalid','','now()','now()','now()'),
 ('c5100000-0000-4000-8000-000000000004','authenticated','authenticated','agreement-supervisor@example.invalid','','now()','now()','now()'),
 ('c5100000-0000-4000-8000-000000000005','authenticated','authenticated','agreement-foreign-supervisor@example.invalid','','now()','now()','now()');
insert into public.employees(id,company_id,branch_id,employee_number,first_name,last_name,auth_user_id) values
 ('c4100000-0000-4000-8000-000000000001','c2100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001','AGR-A','Synthetic','Employee','c5100000-0000-4000-8000-000000000002'),
 ('c4100000-0000-4000-8000-000000000002','c2100000-0000-4000-8000-000000000002','c3100000-0000-4000-8000-000000000002','AGR-B','Synthetic','Foreign','c5100000-0000-4000-8000-000000000003');
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
insert into public.company_memberships(id,company_id,user_id,role,active) values
 ('c6100000-0000-4000-8000-000000000001','c2100000-0000-4000-8000-000000000001','c5100000-0000-4000-8000-000000000001','owner',true),
 ('c6100000-0000-4000-8000-000000000002','c2100000-0000-4000-8000-000000000001','c5100000-0000-4000-8000-000000000002','employee',true),
 ('c6100000-0000-4000-8000-000000000003','c2100000-0000-4000-8000-000000000002','c5100000-0000-4000-8000-000000000003','employee',true),
 ('c6100000-0000-4000-8000-000000000004','c2100000-0000-4000-8000-000000000001','c5100000-0000-4000-8000-000000000004','supervisor',true),
 ('c6100000-0000-4000-8000-000000000005','c2100000-0000-4000-8000-000000000002','c5100000-0000-4000-8000-000000000005','supervisor',true);
insert into public.supervisors(company_id,membership_id) values
 ('c2100000-0000-4000-8000-000000000001','c6100000-0000-4000-8000-000000000004'),
 ('c2100000-0000-4000-8000-000000000002','c6100000-0000-4000-8000-000000000005');
insert into public.supervisor_branches(company_id,membership_id,branch_id) values
 ('c2100000-0000-4000-8000-000000000001','c6100000-0000-4000-8000-000000000004','c3100000-0000-4000-8000-000000000001'),
 ('c2100000-0000-4000-8000-000000000002','c6100000-0000-4000-8000-000000000005','c3100000-0000-4000-8000-000000000002');
insert into public.membership_permission_overrides(company_id,membership_id,permission_code,allowed) values
 ('c2100000-0000-4000-8000-000000000001','c6100000-0000-4000-8000-000000000001','attendance.adjust',true),
 ('c2100000-0000-4000-8000-000000000001','c6100000-0000-4000-8000-000000000001','attendance.review_adjustments',true),
 ('c2100000-0000-4000-8000-000000000001','c6100000-0000-4000-8000-000000000004','attendance.adjust',true),
 ('c2100000-0000-4000-8000-000000000001','c6100000-0000-4000-8000-000000000004','attendance.review_adjustments',false);
insert into public.authorized_devices(id,company_id,branch_id,membership_id,label) values
 ('c7100000-0000-4000-8000-000000000001','c2100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001','c6100000-0000-4000-8000-000000000004','Synthetic agreement device'),
 ('c7100000-0000-4000-8000-000000000002','c2100000-0000-4000-8000-000000000002','c3100000-0000-4000-8000-000000000002','c6100000-0000-4000-8000-000000000005','Synthetic foreign agreement device');
reset role;
create function pg_temp.seed_final_session(p_session uuid,p_company uuid,p_employee uuid,p_branch uuid,p_workday date,
  p_start_event uuid,p_end_event uuid,p_started_at timestamptz,p_ended_at timestamptz) returns void
language plpgsql security definer set search_path=pg_temp,public,pg_catalog as $$
begin
  insert into public.attendance_sessions(id,company_id,employee_id,branch_id,local_work_date,timezone,status,started_at)
  values(p_session,p_company,p_employee,p_branch,p_workday,'UTC','open',p_started_at);
  insert into public.attendance_events(id,company_id,session_id,event_type,occurred_at,recorded_by,device_id,idempotency_key)
  values(p_start_event,p_company,p_session,'clock_in',p_started_at,
    case when p_company='c2100000-0000-4000-8000-000000000001' then 'c5100000-0000-4000-8000-000000000004'::uuid else 'c5100000-0000-4000-8000-000000000005'::uuid end,
    case when p_company='c2100000-0000-4000-8000-000000000001' then 'c7100000-0000-4000-8000-000000000001'::uuid else 'c7100000-0000-4000-8000-000000000002'::uuid end,p_start_event);
  insert into public.attendance_events(id,company_id,session_id,event_type,occurred_at,recorded_by,device_id,idempotency_key)
  values(p_end_event,p_company,p_session,'clock_out',p_ended_at,
    case when p_company='c2100000-0000-4000-8000-000000000001' then 'c5100000-0000-4000-8000-000000000004'::uuid else 'c5100000-0000-4000-8000-000000000005'::uuid end,
    case when p_company='c2100000-0000-4000-8000-000000000001' then 'c7100000-0000-4000-8000-000000000001'::uuid else 'c7100000-0000-4000-8000-000000000002'::uuid end,p_end_event);
end $$;
select pg_temp.seed_final_session('c8200000-0000-4000-8000-000000000001','c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001',current_date,'c8100000-0000-4000-8000-000000000001','c8100000-0000-4000-8000-000000000002',statement_timestamp()-interval '9 hours',statement_timestamp()-interval '1 hour');
select pg_temp.seed_final_session('c8200000-0000-4000-8000-000000000002','c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001',current_date-1,'c8100000-0000-4000-8000-000000000003','c8100000-0000-4000-8000-000000000004',statement_timestamp()-interval '33 hours',statement_timestamp()-interval '25 hours');
select pg_temp.seed_final_session('c8200000-0000-4000-8000-000000000003','c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001',current_date-2,'c8100000-0000-4000-8000-000000000005','c8100000-0000-4000-8000-000000000006',statement_timestamp()-interval '57 hours',statement_timestamp()-interval '49 hours');
select pg_temp.seed_final_session('c8200000-0000-4000-8000-000000000004','c2100000-0000-4000-8000-000000000002','c4100000-0000-4000-8000-000000000002','c3100000-0000-4000-8000-000000000002',current_date,'c8100000-0000-4000-8000-000000000007','c8100000-0000-4000-8000-000000000008',statement_timestamp()-interval '9 hours',statement_timestamp()-interval '1 hour');
update public.attendance_sessions set scheduled_minutes=480 where id='c8200000-0000-4000-8000-000000000001';
-- A pending-review journey and a separately scheduled journey with a missing break
-- exercise the accepted correction paths without changing their source evidence.
insert into public.attendance_sessions(id,company_id,employee_id,branch_id,local_work_date,timezone,status,started_at,scheduled_minutes)
values('c8200000-0000-4000-8000-000000000005','c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001',current_date-2,'UTC','open',statement_timestamp()-interval '57 hours',480);
insert into public.attendance_events(id,company_id,session_id,event_type,occurred_at,recorded_by,device_id,idempotency_key)
values('c8100000-0000-4000-8000-000000000009','c2100000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000005','clock_in',statement_timestamp()-interval '57 hours','c5100000-0000-4000-8000-000000000004','c7100000-0000-4000-8000-000000000001','c8100000-0000-4000-8000-000000000009');
update public.attendance_sessions set status='pending_review' where id='c8200000-0000-4000-8000-000000000005';
insert into public.break_rules(id,company_id,code,name,effective_from,counts_as_work,required,max_minutes)
values('c9100000-0000-4000-8000-000000000011','c2100000-0000-4000-8000-000000000001','QR0654_MEAL','Synthetic historical meal',current_date-30,false,true,60);
insert into public.schedule_templates(id,company_id,branch_id,name,kind,workday_type,effective_from)
values('c9100000-0000-4000-8000-000000000012','c2100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001','Agreement break template','fixed','day',current_date-30);
insert into public.schedule_template_days(id,company_id,template_id,iso_weekday,start_local,end_local,scheduled_minutes)
values('c9100000-0000-4000-8000-000000000013','c2100000-0000-4000-8000-000000000001','c9100000-0000-4000-8000-000000000012',extract(isodow from current_date-3)::smallint,'09:00','18:00',510);
insert into public.schedule_template_breaks(company_id,template_day_id,break_rule_id,planned_start_local,planned_end_local,planned_minutes)
values('c2100000-0000-4000-8000-000000000001','c9100000-0000-4000-8000-000000000013','c9100000-0000-4000-8000-000000000011','13:00','13:30',30);
insert into public.schedule_assignments(id,company_id,employee_id,template_id,branch_id,starts_on,timezone,kind,planned_start_local,planned_end_local,planned_minutes)
values('c9100000-0000-4000-8000-000000000014','c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001','c9100000-0000-4000-8000-000000000012','c3100000-0000-4000-8000-000000000001',current_date-30,'UTC','fixed','09:00','18:00',510);
insert into public.attendance_sessions(id,company_id,employee_id,branch_id,assignment_id,local_work_date,timezone,status,started_at,ended_at,scheduled_minutes,scheduled_start_at,scheduled_end_at)
values('c8200000-0000-4000-8000-000000000006','c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001','c9100000-0000-4000-8000-000000000014',current_date-3,'UTC','open',statement_timestamp()-interval '81 hours',null,510,statement_timestamp()-interval '81 hours',statement_timestamp()-interval '72 hours');
insert into public.attendance_events(company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,idempotency_key,metadata)
values('c2100000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000006','clock_in',1,statement_timestamp()-interval '81 hours','c5100000-0000-4000-8000-000000000004','c7100000-0000-4000-8000-000000000001','c8100000-0000-4000-8000-000000000010','{}');
insert into public.attendance_events(company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,idempotency_key,metadata)
values('c2100000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000006','clock_out',2,statement_timestamp()-interval '72 hours','c5100000-0000-4000-8000-000000000004','c7100000-0000-4000-8000-000000000001','c8100000-0000-4000-8000-000000000011','{}');
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
create temporary table agreement_source_events as select id,to_jsonb(e) as event_row from public.attendance_events e where company_id='c2100000-0000-4000-8000-000000000001';
create function pg_temp.make_agreement_proposal(p_session uuid,p_add_minutes integer) returns jsonb language sql stable as $$
  select jsonb_agg(jsonb_build_object('event_type',e.event_type,'occurred_at',to_char((e.occurred_at+case when e.event_type='clock_out' then make_interval(mins=>p_add_minutes) else interval '0' end) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) order by e.sequence_no)
  from public.attendance_events e where e.session_id=p_session
$$;
select set_config('test.raw_session', (select to_jsonb(s)::text from public.attendance_sessions s where s.id='c8200000-0000-4000-8000-000000000001'), true);
select set_config('test.pending_session', (select to_jsonb(s)::text from public.attendance_sessions s where s.id='c8200000-0000-4000-8000-000000000005'), true);
select set_config('test.pending_event', (select to_jsonb(e)::text from public.attendance_events e where e.id='c8100000-0000-4000-8000-000000000009'), true);
select set_config('test.break_event_rows', (select jsonb_agg(to_jsonb(e) order by e.sequence_no)::text from public.attendance_events e where e.session_id='c8200000-0000-4000-8000-000000000006'), true);

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
with proposal as (select public.submit_my_attendance_adjustment(
  'c8200000-0000-4000-8000-000000000001','c9200000-0000-4000-8000-000000000001',
  'Employee requests forgotten clock-out correction',pg_temp.make_agreement_proposal('c8200000-0000-4000-8000-000000000001',30)) as value)
select set_config('test.adjustment_one',value->>'id',true),
  set_config('test.proposal_one_version',value->>'proposal_version',true),
  set_config('test.proposal_one_hash',value->>'proposal_hash',true) from proposal;
reset role;

select is((select count(*)::integer from public.attendance_correction_resolutions),0,'a finalized session stays unchanged while application is disabled');
select ok((select application_enabled=true from private.attendance_correction_feature_config where singleton),'local suite begins with bilateral application enabled');
update private.attendance_correction_feature_config set application_enabled=false where singleton;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select set_config('test.disabled_response',public.respond_to_attendance_correction(current_setting('test.adjustment_one')::uuid,current_setting('test.proposal_one_version')::integer,current_setting('test.proposal_one_hash'),'accepted',null,current_setting('test.adjustment_one')::uuid)::text,true);
select is((current_setting('test.disabled_response')::jsonb->>'applied'),'false','Owner acceptance is recorded but does not apply while the feature flag is off, even when its idempotency key matches the adjustment id');
select is((current_setting('test.disabled_response')::jsonb->>'pendingReason'),'application_disabled','response identifies the actual server-side application block');
reset role;
select is((select count(*)::integer from public.attendance_correction_resolutions),0,'off-state owner consent creates no labor projection');
update private.attendance_correction_feature_config set application_enabled=true where singleton;
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select is(public.respond_to_attendance_correction(current_setting('test.adjustment_one')::uuid,current_setting('test.proposal_one_version')::integer,current_setting('test.proposal_one_hash'),'accepted',null,current_setting('test.adjustment_one')::uuid)->>'applied','true','idempotent retry applies the same exact proposal after local enablement');
reset role;
select is((select count(*)::integer from public.attendance_notifications where adjustment_id=current_setting('test.adjustment_one')::uuid
  and recipient_user_id='c5100000-0000-4000-8000-000000000002' and event_type='agreement_accepted'),1,
  'counterparty response notification is delivered when its caller-selected idempotency key equals the adjustment id and retry is deduplicated');
select is((select count(*)::integer from public.attendance_notifications where adjustment_id=current_setting('test.adjustment_one')::uuid
  and recipient_user_id='c5100000-0000-4000-8000-000000000002' and event_type='correction_applied'),1,
  'application creates one distinct notification when the resolution is inserted');
reset role;
select is((select resolution_version from public.attendance_correction_resolutions where adjustment_id=current_setting('test.adjustment_one')::uuid),1,'first accepted agreement creates resolution version one');
select ok((select presence_minutes=510 and effective_work_minutes=510 and scheduled_minutes=480
    and schedule_delta_minutes=30 and detected_overtime_minutes=30
  from public.attendance_session_totals where session_id='c8200000-0000-4000-8000-000000000001'),
  'bilateral acceptance recalculates presence, effective work, schedule delta and legitimate overtime from the replacement timeline');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
select throws_ok($$select public.submit_my_attendance_adjustment('c8200000-0000-4000-8000-000000000001','c9200000-0000-4000-8000-000000000099',
  'No effective attendance change',(select effective_events from public.attendance_correction_resolutions where adjustment_id=current_setting('test.adjustment_one')::uuid))$$,
  '23514','correction_proposal_no_effective_changes','an identical current timeline cannot be submitted for bilateral agreement');
reset role;
select is((select to_jsonb(s)::text from public.attendance_sessions s where s.id='c8200000-0000-4000-8000-000000000001'),current_setting('test.raw_session'),'application did not rewrite original session row');
select is((select jsonb_agg(to_jsonb(e) order by e.sequence_no)::text from public.attendance_events e where e.session_id='c8200000-0000-4000-8000-000000000001'),
  (select jsonb_agg(src.event_row order by (src.event_row->>'sequence_no')::integer)::text from agreement_source_events src join public.attendance_events e on e.id=src.id where e.session_id='c8200000-0000-4000-8000-000000000001'),'application preserves every original event');
select ok((select t.applied_resolution_id is not null and t.ended_at>e.occurred_at and t.status='closed'
  from public.attendance_session_totals t join public.attendance_events e on e.session_id=t.session_id and e.event_type='clock_out'
  where t.session_id='c8200000-0000-4000-8000-000000000001'),'the shared session projection exposes the corrected clock-out and finalized result');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select ok((
  with report as (select public.attendance_export_snapshot('c2100000-0000-4000-8000-000000000001',current_date-5,current_date,null,null,'all','all',false) as value)
  select report.value->>'status'='complete'
    and exists(select 1 from jsonb_array_elements(report.value->'sessions') item(value)
      where item.value->'session'->>'session_id'='c8200000-0000-4000-8000-000000000001'
        and item.value->'session'->>'applied_resolution_id' is not null
        and (select (event.value->>'occurred_at')::timestamptz from jsonb_array_elements(item.value->'session'->'effective_events') event(value)
          where event.value->>'event_type'='clock_out')=(select t.ended_at from public.attendance_session_totals t where t.session_id='c8200000-0000-4000-8000-000000000001'))
    and exists(select 1 from jsonb_array_elements(report.value->'events') raw(value) join public.attendance_events source on source.id=(raw.value->>'id')::uuid
      where raw.value->>'session_id'='c8200000-0000-4000-8000-000000000001' and (raw.value->>'occurred_at')::timestamptz=source.occurred_at)
  from report),'the RLS-scoped PDF/XLSX snapshot carries the same applied projection and untouched raw events');
reset role;
select is((select count(*)::integer from public.audit_log where entity_table in ('attendance_correction_responses','attendance_correction_resolutions')),3,'both acceptances and the applied resolution are audited');

-- A pending-review forgotten clock-out may be agreed, while its sole original
-- clock-in and pending-review session row remain untouched.
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
with proposal as (select public.submit_my_attendance_adjustment('c8200000-0000-4000-8000-000000000005','c9200000-0000-4000-8000-000000000005',
  'QR-065.4 missed clock-out on a pending-review day',jsonb_build_array(
    jsonb_build_object('event_type','clock_in','occurred_at',(select to_char(occurred_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') from public.attendance_events where id='c8100000-0000-4000-8000-000000000009')),
    jsonb_build_object('event_type','clock_out','occurred_at',(select to_char((occurred_at+interval '8 hours') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') from public.attendance_events where id='c8100000-0000-4000-8000-000000000009'))) ) as value)
select set_config('test.adjustment_pending_review',value->>'id',true),set_config('test.pending_review_version',value->>'proposal_version',true),set_config('test.pending_review_hash',value->>'proposal_hash',true) from proposal;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select is(public.respond_to_attendance_correction(current_setting('test.adjustment_pending_review')::uuid,current_setting('test.pending_review_version')::integer,current_setting('test.pending_review_hash'),'accepted',null,'c9200000-0000-4000-8000-000000000015')->>'applied','true','the employee and Owner can explicitly resolve a pending-review forgotten clock-out');
reset role;
select is((select to_jsonb(s)::text from public.attendance_sessions s where s.id='c8200000-0000-4000-8000-000000000005'),current_setting('test.pending_session'),'pending-review source session remains unchanged after projection');
select is((select to_jsonb(e)::text from public.attendance_events e where e.id='c8100000-0000-4000-8000-000000000009'),current_setting('test.pending_event'),'pending-review source clock-in remains unchanged after projection');
select ok((select t.applied_resolution_id is not null and t.status='closed' and not t.pending_review and t.ended_at is not null
  from public.attendance_session_totals t where t.session_id='c8200000-0000-4000-8000-000000000005'),'the pending-review work projection has a verified closing event and is no longer pending');

-- A missing meal break can be supplied only from the immutable historical schedule snapshot.
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
with source as (select min(occurred_at) filter(where event_type='clock_in') started,max(occurred_at) filter(where event_type='clock_out') ended from public.attendance_events where session_id='c8200000-0000-4000-8000-000000000006'), proposal as (
  select public.submit_my_attendance_adjustment('c8200000-0000-4000-8000-000000000006','c9200000-0000-4000-8000-000000000006',
  'QR-065.4 add omitted historically scheduled meal break',jsonb_build_array(
    jsonb_build_object('event_type','clock_in','occurred_at',to_char(source.started at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
    jsonb_build_object('event_type','break_start','occurred_at',to_char((source.started+interval '4 hours') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
    jsonb_build_object('event_type','break_end','occurred_at',to_char((source.started+interval '4 hours 30 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
    jsonb_build_object('event_type','clock_out','occurred_at',to_char(source.ended at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))) ) as value from source)
select set_config('test.adjustment_missing_break',value->>'id',true),set_config('test.missing_break_version',value->>'proposal_version',true),set_config('test.missing_break_hash',value->>'proposal_hash',true) from proposal;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select is(public.respond_to_attendance_correction(current_setting('test.adjustment_missing_break')::uuid,current_setting('test.missing_break_version')::integer,current_setting('test.missing_break_hash'),'accepted',null,'c9200000-0000-4000-8000-000000000016')->>'applied','true','an omitted break is projected when the exact historic schedule makes its rule verifiable');
reset role;
select ok((select jsonb_array_length(t.effective_breaks)=1 and t.effective_breaks->0->>'break_rule_id'='c9100000-0000-4000-8000-000000000011'
  and (t.effective_breaks->0->>'counts_as_work')='false' and not t.has_incomplete_breaks from public.attendance_session_totals t where t.session_id='c8200000-0000-4000-8000-000000000006'),'the corrected rest uses the immutable historical rule and is a complete break');
select is((select count(*)::integer from public.attendance_breaks where session_id='c8200000-0000-4000-8000-000000000006'),0,'projecting the missing break does not insert or rewrite original breaks');
select is((select jsonb_agg(to_jsonb(e) order by e.sequence_no)::text from public.attendance_events e where e.session_id='c8200000-0000-4000-8000-000000000006'),current_setting('test.break_event_rows'),'projecting the missing break preserves original event rows exactly');

set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
with proposal as (insert into public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  values('c2100000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000001',auth.uid(),'Owner proposes a version restoring source clock-out',pg_temp.make_agreement_proposal('c8200000-0000-4000-8000-000000000001',0)) returning id,proposal_version,proposal_hash)
select set_config('test.adjustment_two',(select id::text from proposal),true),
  set_config('test.proposal_two_version',(select proposal_version::text from proposal),true),
  set_config('test.proposal_two_hash',(select proposal_hash from proposal),true);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select is(public.respond_to_attendance_correction(current_setting('test.adjustment_two')::uuid,current_setting('test.proposal_two_version')::integer,current_setting('test.proposal_two_hash'),'accepted',null,'c9100000-0000-4000-8000-000000000007')->>'applied','false','Owner proposer cannot apply their own proposal without the employee response');
reset role;
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
insert into public.membership_permission_overrides(company_id,membership_id,permission_code,allowed)
values('c2100000-0000-4000-8000-000000000001','c6100000-0000-4000-8000-000000000001','attendance.read',false);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
select throws_ok(format('select public.respond_to_attendance_correction(%L,%s,%L,%L,%L,%L)',current_setting('test.adjustment_two'),current_setting('test.proposal_two_version')::integer+1,current_setting('test.proposal_two_hash'),'accepted',null,'c9100000-0000-4000-8000-000000000008'),'40001',null,'an acceptance cannot target a superseded or fabricated proposal version');
select is(public.respond_to_attendance_correction(current_setting('test.adjustment_two')::uuid,current_setting('test.proposal_two_version')::integer,current_setting('test.proposal_two_hash'),'accepted',null,'c9100000-0000-4000-8000-000000000002')->>'applied','true','employee acceptance of a new Owner proposal applies the exact version');
reset role;
select is((select count(*)::integer from public.attendance_notifications where recipient_user_id='c5100000-0000-4000-8000-000000000001'
  and adjustment_id=current_setting('test.adjustment_two')::uuid and event_type in ('agreement_accepted','correction_applied')),0,
  'agreement lifecycle notifications are not delivered to an Owner whose attendance.read permission is denied');
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
delete from public.membership_permission_overrides where company_id='c2100000-0000-4000-8000-000000000001'
  and membership_id='c6100000-0000-4000-8000-000000000001' and permission_code='attendance.read';
reset role;
select is((select resolution_version from public.attendance_correction_resolutions where adjustment_id=current_setting('test.adjustment_two')::uuid),2,'reversal is a second append-only resolution version');
select ok((select t.ended_at=e.occurred_at and t.resolution_version=2 from public.attendance_session_totals t join public.attendance_events e on e.session_id=t.session_id and e.event_type='clock_out' where t.session_id='c8200000-0000-4000-8000-000000000001'),'new version can restore the original value without overwriting version one');
select is((select count(*)::integer from public.attendance_correction_resolutions where session_id='c8200000-0000-4000-8000-000000000001'),2,'both prior and reversal resolutions remain in the immutable ledger');

-- Employee-initiated proposal on a different finalized session is expressly rejected by Owner.
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
with proposal as (select public.submit_my_attendance_adjustment(
  'c8200000-0000-4000-8000-000000000002','c9200000-0000-4000-8000-000000000002',
  'Employee requests another finalized correction',pg_temp.make_agreement_proposal('c8200000-0000-4000-8000-000000000002',30)) as value)
select set_config('test.adjustment_rejected',value->>'id',true),set_config('test.rejected_version',value->>'proposal_version',true),set_config('test.rejected_hash',value->>'proposal_hash',true) from proposal;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select is(public.respond_to_attendance_correction(current_setting('test.adjustment_rejected')::uuid,current_setting('test.rejected_version')::integer,current_setting('test.rejected_hash'),'rejected','Owner declines this proposal with a reason','c9100000-0000-4000-8000-000000000003')->>'applied','false','a motivated rejection remains unapplied');
select throws_ok(format('select public.respond_to_attendance_correction(%L,%s,%L,%L,%L,%L)',current_setting('test.adjustment_rejected'),current_setting('test.rejected_version'),current_setting('test.rejected_hash'),'accepted',null,'c9100000-0000-4000-8000-000000000004'),'42501',null,'a rejected exact proposal cannot be accepted afterward');
reset role;
select is((select count(*)::integer from public.attendance_correction_resolutions where session_id='c8200000-0000-4000-8000-000000000002'),0,'rejection creates no effective resolution');

-- An unanswered proposal remains pending, a dispute blocks agreement, and a foreign actor is denied.
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
with proposal as (select public.submit_my_attendance_adjustment(
  'c8200000-0000-4000-8000-000000000003','c9200000-0000-4000-8000-000000000003',
  'Employee leaves a correction unanswered',pg_temp.make_agreement_proposal('c8200000-0000-4000-8000-000000000003',30)) as value)
select set_config('test.adjustment_pending',value->>'id',true),set_config('test.pending_version',value->>'proposal_version',true),set_config('test.pending_hash',value->>'proposal_hash',true) from proposal;
reset role;
select is((select count(*)::integer from public.attendance_correction_resolutions where session_id='c8200000-0000-4000-8000-000000000003'),0,'silence leaves the proposal pending and unapplied');
insert into public.attendance_disputes(company_id,branch_id,employee_id,adjustment_id,evidence_snapshot)
values('c2100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001',current_setting('test.adjustment_pending')::uuid,'{}');
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select throws_ok($$insert into public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events)
  values('c2100000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000003',auth.uid(),'Attempt to bypass a dispute with a second correction','[]'::jsonb)$$,
  '42501',null,'an open dispute blocks another bilateral proposal for the same labor session');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select throws_ok(format('select public.respond_to_attendance_correction(%L,%s,%L,%L,%L,%L)',current_setting('test.adjustment_pending'),current_setting('test.pending_version'),current_setting('test.pending_hash'),'accepted',null,'c9100000-0000-4000-8000-000000000005'),'42501',null,'disputed proposals cannot be resolved by the company bilateral path');
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000003"}',true);
select throws_ok(format('select public.respond_to_attendance_correction(%L,%s,%L,%L,%L,%L)',current_setting('test.adjustment_one'),current_setting('test.proposal_one_version'),current_setting('test.proposal_one_hash'),'accepted',null,'c9100000-0000-4000-8000-000000000006'),'42501',null,'a foreign-company employee cannot answer this proposal');
reset role;

-- QR-065.5: a declared workday has no original scan session or movements until
-- the exact proposal is accepted by both parties. Case anchors are explicitly
-- tagged correction records and stay outside labor totals while pending.
select ok(has_function_privilege('authenticated','public.create_unrecorded_attendance_correction(uuid,uuid,uuid,date,text,jsonb,text,uuid)','EXECUTE')
  and not has_function_privilege('anon','public.create_unrecorded_attendance_correction(uuid,uuid,uuid,date,text,jsonb,text,uuid)','EXECUTE')
  and not has_function_privilege('service_role','public.create_unrecorded_attendance_correction(uuid,uuid,uuid,date,text,jsonb,text,uuid)','EXECUTE'),
  'only authenticated actors can call the no-source correction request RPC');
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
with request as (
  select public.create_unrecorded_attendance_correction(
    'c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001',null,current_date-10,
    'Employee declares a workday without original scan evidence',jsonb_build_array(
      jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-10+time '09:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
      jsonb_build_object('event_type','break_start','occurred_at',to_char((current_date-10+time '13:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
      jsonb_build_object('event_type','break_end','occurred_at',to_char((current_date-10+time '13:30') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
      jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-10+time '17:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
    'Declaración sintética con descansos; sin evidencia de escaneo','c9200000-0000-4000-8000-000000000010') value
)
select set_config('test.no_source_adjustment',value->>'id',true),set_config('test.no_source_session',value->>'sessionId',true),set_config('test.no_source_version',value->>'proposalVersion',true),set_config('test.no_source_hash',value->>'proposalHash',true) from request;
reset role;
select ok(current_setting('test.no_source_adjustment',true) is not null and current_setting('test.no_source_session',true) is not null,
  'the employee can submit a personal no-source request using server-derived employee identity');
select is((select origin_kind from public.attendance_sessions where id=current_setting('test.no_source_session')::uuid),'agreed_correction',
  'the case anchor is explicitly correction-derived, never represented as a QR session');
select is((select source_kind from public.attendance_adjustments where id=current_setting('test.no_source_adjustment')::uuid),'no_original_session',
  'the correction ledger identifies that no original session exists');
select ok((select original_values->>'original_session_exists'='false' and original_values->'events'='[]'::jsonb and original_values->'breaks'='[]'::jsonb
  and evidence_event_ids='{}'::uuid[] from public.attendance_adjustments where id=current_setting('test.no_source_adjustment')::uuid),
  'the immutable snapshot explicitly records absence of original session, events and breaks');
select is((select count(*)::integer from public.attendance_events where session_id=current_setting('test.no_source_session')::uuid),0,
  'request creation inserts no original attendance scan event');
select is((select count(*)::integer from public.attendance_breaks where session_id=current_setting('test.no_source_session')::uuid),0,
  'request creation inserts no original break row');
select is((select count(*)::integer from public.attendance_session_totals where session_id=current_setting('test.no_source_session')::uuid),0,
  'pending declared workday is absent from labor totals and attendance history');
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
select ok((public.create_unrecorded_attendance_correction(
  'c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001',null,current_date-10,
  'Employee declares a workday without original scan evidence',jsonb_build_array(
    jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-10+time '09:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','break_start','occurred_at',to_char((current_date-10+time '13:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','break_end','occurred_at',to_char((current_date-10+time '13:30') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-10+time '17:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
  'Declaración sintética con descansos; sin evidencia de escaneo','c9200000-0000-4000-8000-000000000010')->>'duplicate')::boolean,
  'an exact retried request returns the existing request idempotently');
select throws_ok(format('select public.create_unrecorded_attendance_correction(%L,%L,null,%L,%L,%L,%L,%L)',
  'c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001',current_date-10,
  'Different request for already pending declared day',jsonb_build_array(
    jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-10+time '09:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-10+time '17:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),null,'c9200000-0000-4000-8000-000000000011'),
  '23505',null,'another request cannot duplicate an unresolved no-source workday');
select throws_ok(format('select public.create_unrecorded_attendance_correction(%L,%L,null,%L,%L,%L,%L,%L)',
  'c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001',current_date-11,
  'Invalid missing break transition',jsonb_build_array(
    jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-11+time '09:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','break_start','occurred_at',to_char((current_date-11+time '13:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-11+time '17:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),null,'c9200000-0000-4000-8000-000000000012'),
  '22023',null,'a proposed break cannot remain open at clock-out');
select throws_ok($$select public.create_unrecorded_attendance_correction('c2100000-0000-4000-8000-000000000002','c4100000-0000-4000-8000-000000000002','c3100000-0000-4000-8000-000000000002',current_date-10,'Foreign tenant attempt',jsonb_build_array(jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-10+time '09:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-10+time '17:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),null,'c9200000-0000-4000-8000-000000000013')$$,
  '42501',null,'the employee identity cannot create a no-source correction in another company');
reset role;

-- Owner-originated proposal uses the same case ledger and employee must consent.
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
with request as (select public.create_unrecorded_attendance_correction(
  'c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001',current_date-20,
  'Owner proposes a declared historical workday',jsonb_build_array(
    jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-20+time '09:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-20+time '17:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
  'Owner-provided synthetic reference; no QR evidence','c9200000-0000-4000-8000-000000000020') value)
select set_config('test.owner_no_source_adjustment',value->>'id',true),set_config('test.owner_no_source_session',value->>'sessionId',true),
  set_config('test.owner_no_source_version',value->>'proposalVersion',true),set_config('test.owner_no_source_hash',value->>'proposalHash',true) from request;
reset role;
select is((select proposer_party from public.attendance_adjustments where id=current_setting('test.owner_no_source_adjustment')::uuid),'owner',
  'the administrative source-less proposal is attributable to the authenticated Owner');
select is((select source_kind from public.attendance_adjustments where id=current_setting('test.owner_no_source_adjustment')::uuid),'no_original_session',
  'Owner proposal uses the same explicit no-original evidence marker');
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
select is(public.respond_to_attendance_correction(current_setting('test.owner_no_source_adjustment')::uuid,current_setting('test.owner_no_source_version')::integer,current_setting('test.owner_no_source_hash'),'accepted',null,'c9200000-0000-4000-8000-000000000021')->>'applied','true',
  'the employee expressly accepts the exact Owner-proposed no-source version');
reset role;
select is((select source_kind from public.attendance_correction_resolutions where adjustment_id=current_setting('test.owner_no_source_adjustment')::uuid),'no_original_session',
  'applied resolution records that source evidence was absent');
select ok((select t.origin_kind='agreed_correction' and t.applied_resolution_id is not null and t.effective_events->0->>'event_type'='clock_in'
  and (t.started_at at time zone t.timezone)::date=t.local_work_date from public.attendance_session_totals t where t.session_id=current_setting('test.owner_no_source_session')::uuid),
  'shared projection uses the agreed timeline and retains the exact work-date and timezone context');
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select ok((select value->>'status'='complete' and exists(select 1 from jsonb_array_elements(value->'sessions') item(value)
  where item.value->'session'->>'session_id'=current_setting('test.owner_no_source_session')
    and item.value->'session'->>'origin_kind'='agreed_correction'
    and item.value->'session'->>'applied_resolution_id' is not null)
  from (select public.attendance_export_snapshot('c2100000-0000-4000-8000-000000000001',current_date-22,current_date,null,null,'all','all',false) value) snapshot),
  'PDF/XLSX shared snapshot identifies the agreed correction origin and includes its effective projection');
reset role;
select is((select count(*)::integer from public.attendance_events where session_id=current_setting('test.owner_no_source_session')::uuid),0,
  'applying a declared day never fabricates QR events');
select ok((select count(*)=0 from public.attendance_breaks where session_id=current_setting('test.owner_no_source_session')::uuid),
  'agreed declared breaks remain only in the versioned projection');

-- A later correction reuses the same declared case and appends a new resolution.
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
with request as (select public.create_unrecorded_attendance_correction(
  'c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001',null,current_date-20,
  'Employee requests a later version of the declared day',jsonb_build_array(
    jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-20+time '09:15') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-20+time '17:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
  null,'c9200000-0000-4000-8000-000000000022') value)
select set_config('test.revised_no_source_adjustment',value->>'id',true),set_config('test.revised_no_source_version',value->>'proposalVersion',true),
  set_config('test.revised_no_source_hash',value->>'proposalHash',true) from request;
reset role;
select is((select session_id::text from public.attendance_adjustments where id=current_setting('test.revised_no_source_adjustment')::uuid),current_setting('test.owner_no_source_session'),
  'a later correction version reuses its original declared-day case instead of creating a duplicate session');
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select is(public.respond_to_attendance_correction(current_setting('test.revised_no_source_adjustment')::uuid,current_setting('test.revised_no_source_version')::integer,current_setting('test.revised_no_source_hash'),'accepted',null,'c9200000-0000-4000-8000-000000000023')->>'applied','true',
  'Owner and employee can expressly agree to a later version on the same declared workday');
reset role;
select is((select max(resolution_version)::integer from public.attendance_correction_resolutions where session_id=current_setting('test.owner_no_source_session')::uuid),2,
  'reversals or later changes append resolution version 2 rather than overwrite version 1');
select is((select count(*)::integer from public.attendance_session_totals where session_id=current_setting('test.owner_no_source_session')::uuid),1,
  'later version preserves a single attendance projection row for the declared workday');

-- Reverting a declared-day correction uses a new bilateral version that restores the original proposal.
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
with request as (select public.create_unrecorded_attendance_correction(
  'c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001',null,current_date-20,
  'Employee requests a bilateral reversal to the first declared timeline',jsonb_build_array(
    jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-20+time '09:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-20+time '17:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
  null,'c9200000-0000-4000-8000-000000000030') value)
select set_config('test.reversal_no_source_adjustment',value->>'id',true),set_config('test.reversal_no_source_version',value->>'proposalVersion',true),
  set_config('test.reversal_no_source_hash',value->>'proposalHash',true) from request;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select is(public.respond_to_attendance_correction(current_setting('test.reversal_no_source_adjustment')::uuid,current_setting('test.reversal_no_source_version')::integer,current_setting('test.reversal_no_source_hash'),'accepted',null,'c9200000-0000-4000-8000-000000000031')->>'applied','true',
  'Owner and employee must expressly accept a reversal to the earlier declared timeline');
reset role;
select is((select max(resolution_version)::integer from public.attendance_correction_resolutions where session_id=current_setting('test.owner_no_source_session')::uuid),3,
  'reversal appends a third resolution version rather than rewriting earlier no-source resolutions');
select is((select effective_events->0->>'occurred_at' from public.attendance_session_totals where session_id=current_setting('test.owner_no_source_session')::uuid),
  to_char((current_date-20+time '09:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'latest no-source projection restores the original 09:00 declared clock-in after bilateral reversal');

-- Overnight workday retains the declared local-work-date and allows a next-day clock-out.
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
with request as (select public.create_unrecorded_attendance_correction(
  'c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001',null,current_date-25,
  'Employee declares an overnight workday without original scans',jsonb_build_array(
    jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-25+time '22:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-24+time '06:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
  null,'c9200000-0000-4000-8000-000000000025') value)
select set_config('test.overnight_no_source_adjustment',value->>'id',true),set_config('test.overnight_no_source_session',value->>'sessionId',true),
  set_config('test.overnight_no_source_version',value->>'proposalVersion',true),set_config('test.overnight_no_source_hash',value->>'proposalHash',true) from request;
reset role;
select ok((select local_work_date=current_date-25 and timezone='UTC' from public.attendance_sessions where id=current_setting('test.overnight_no_source_session')::uuid),
  'overnight case keeps its starting local-work date rather than shifting to the clock-out date');

-- A QR session that appears during the proposal invalidates the no-source agreement.
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
with request as (select public.create_unrecorded_attendance_correction(
  'c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001',null,current_date-15,
  'Employee declaration receives later source evidence',jsonb_build_array(
    jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-15+time '09:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-15+time '17:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
  null,'c9200000-0000-4000-8000-000000000015') value)
select set_config('test.evidence_arrival_adjustment',value->>'id',true),set_config('test.evidence_arrival_version',value->>'proposalVersion',true),set_config('test.evidence_arrival_hash',value->>'proposalHash',true) from request;
reset role;
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
insert into public.attendance_sessions(id,company_id,employee_id,branch_id,local_work_date,timezone,status,started_at,ended_at)
values('c8200000-0000-4000-8000-000000000015','c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001',current_date-15,'UTC','open',(current_date-15+time '09:00') at time zone 'UTC',null);
insert into public.attendance_events(company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,idempotency_key,metadata)
values('c2100000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000015','clock_in',1,(current_date-15+time '09:00') at time zone 'UTC','c5100000-0000-4000-8000-000000000004',(select id from public.authorized_devices where company_id='c2100000-0000-4000-8000-000000000001' limit 1),'c8200000-0000-4000-8000-000000000015','{}'),
 ('c2100000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000015','clock_out',2,(current_date-15+time '17:00') at time zone 'UTC','c5100000-0000-4000-8000-000000000004',(select id from public.authorized_devices where company_id='c2100000-0000-4000-8000-000000000001' limit 1),'c8200000-0000-4000-8000-000000000016','{}');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select throws_ok(format('select public.respond_to_attendance_correction(%L,%s,%L,%L,%L,%L)',current_setting('test.evidence_arrival_adjustment'),current_setting('test.evidence_arrival_version'),current_setting('test.evidence_arrival_hash'),'accepted',null,'c9200000-0000-4000-8000-000000000026'),
  '40001',null,'later QR source evidence blocks stale no-source agreement at resolution time');
reset role;
select is((select count(*)::integer from public.attendance_correction_resolutions where adjustment_id=current_setting('test.evidence_arrival_adjustment')::uuid),0,
  'a no-source proposal is not projected after source evidence appears');
select ok((select count(*)=0 from public.attendance_events where session_id=current_setting('test.overnight_no_source_session')::uuid),
  'accepted overnight evidence remains in the correction projection, not original event storage');

-- Dispute keeps the bilateral route closed; no employee or Owner acceptance applies it.
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
with request as (select public.create_unrecorded_attendance_correction(
  'c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001',null,current_date-18,
  'Employee disputes a declared workday proposal',jsonb_build_array(
    jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-18+time '09:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-18+time '17:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
  null,'c9200000-0000-4000-8000-000000000018') value)
select set_config('test.disputed_no_source_adjustment',value->>'id',true),set_config('test.disputed_no_source_session',value->>'sessionId',true),
  set_config('test.disputed_no_source_version',value->>'proposalVersion',true),set_config('test.disputed_no_source_hash',value->>'proposalHash',true) from request;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
select set_config('test.disputed_no_source_dispute',public.submit_attendance_dispute(current_setting('test.disputed_no_source_adjustment')::uuid,'Synthetic dispute blocks bilateral application.','c9200000-0000-4000-8000-000000000029')::text,true);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select throws_ok(format('select public.respond_to_attendance_correction(%L,%s,%L,%L,%L,%L)',current_setting('test.disputed_no_source_adjustment'),current_setting('test.disputed_no_source_version'),current_setting('test.disputed_no_source_hash'),'accepted',null,'c9200000-0000-4000-8000-000000000028'),
  '42501',null,'a disputed no-source case cannot apply through the Owner bilateral agreement');
reset role;
select is((select count(*)::integer from public.attendance_correction_resolutions where adjustment_id=current_setting('test.disputed_no_source_adjustment')::uuid),0,
  'dispute leaves the no-source case pending without a resolution');

-- QR-065.8: a scoped Supervisor may propose, but not respond to or apply, an agreement.
update private.attendance_correction_feature_config set application_enabled=false where singleton;
select ok(has_function_privilege('authenticated','public.get_supervisor_attendance_correction_branches(uuid)','EXECUTE')
  and not has_function_privilege('anon','public.get_supervisor_attendance_correction_branches(uuid)','EXECUTE')
  and not has_function_privilege('service_role','public.get_supervisor_attendance_correction_branches(uuid)','EXECUTE'),
  'branch context RPC is callable only by authenticated users');
select ok(has_function_privilege('authenticated','public.list_supervisor_attendance_adjustments(uuid,uuid[],uuid,integer,integer)','EXECUTE')
  and not has_function_privilege('anon','public.list_supervisor_attendance_adjustments(uuid,uuid[],uuid,integer,integer)','EXECUTE')
  and not has_function_privilege('service_role','public.list_supervisor_attendance_adjustments(uuid,uuid[],uuid,integer,integer)','EXECUTE'),
  'minimal status RPC is callable only by authenticated users');
select ok((select allowed from public.membership_permission_overrides where company_id='c2100000-0000-4000-8000-000000000001'
    and membership_id='c6100000-0000-4000-8000-000000000004' and permission_code='attendance.adjust')
  and not (select allowed from public.membership_permission_overrides where company_id='c2100000-0000-4000-8000-000000000001'
    and membership_id='c6100000-0000-4000-8000-000000000004' and permission_code='attendance.review_adjustments'),
  'fixture Supervisor can propose with attendance.adjust and has no review permission');

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select pg_temp.seed_final_session('c8200000-0000-4000-8000-000000000016','c2100000-0000-4000-8000-000000000001',
  'c4100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001',current_date-5,
  'c8100000-0000-4000-8000-000000000019','c8100000-0000-4000-8000-000000000020',
  statement_timestamp()-interval '125 hours',statement_timestamp()-interval '117 hours');
create temporary table supervisor_original_events as select id,to_jsonb(e) row_value from public.attendance_events e where e.session_id='c8200000-0000-4000-8000-000000000016';
reset role;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000004"}',true);
select is((select jsonb_array_length(public.get_supervisor_attendance_correction_branches('c2100000-0000-4000-8000-000000000001')->'branches')),1,
  'Supervisor receives only its assigned active branch');
select throws_ok($$select public.get_supervisor_attendance_correction_branches('c2100000-0000-4000-8000-000000000002')$$,
  '42501',null,'Supervisor cannot enumerate another company branch context');
select throws_ok($$select public.list_supervisor_attendance_adjustments('c2100000-0000-4000-8000-000000000002',array['c3100000-0000-4000-8000-000000000002']::uuid[],null,20,0)$$,
  '42501',null,'Supervisor cannot list another company correction status');
with inserted as (
  insert into public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events,client_request_id)
  values('c2100000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000016',auth.uid(),
    'Supervisor proposes a correction for the authorized branch',jsonb_build_array(
      jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-5+time '09:05') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
      jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-5+time '17:05') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
    'c9200000-0000-4000-8000-000000000032') returning id,proposal_version,proposal_hash,proposer_party,requested_by
)
select set_config('test.supervisor_adjustment',id::text,true),set_config('test.supervisor_version',proposal_version::text,true),
  set_config('test.supervisor_hash',proposal_hash,true) from inserted;
select is((select proposer_party from public.attendance_adjustments where id=current_setting('test.supervisor_adjustment')::uuid),'supervisor',
  'proposal author is derived from the authenticated Supervisor');
select is((select requested_by::text from public.attendance_adjustments where id=current_setting('test.supervisor_adjustment')::uuid),'c5100000-0000-4000-8000-000000000004',
  'proposal attribution preserves the real Supervisor identity');
select is((select count(*)::integer from public.attendance_correction_responses where adjustment_id=current_setting('test.supervisor_adjustment')::uuid),0,
  'Supervisor proposal seeds no Owner or Employee acceptance');
select ok(exists(select 1 from jsonb_array_elements(public.list_supervisor_attendance_adjustments(
  'c2100000-0000-4000-8000-000000000001',array['c3100000-0000-4000-8000-000000000001']::uuid[],'c4100000-0000-4000-8000-000000000001',20,0)->'items') item
  where item->>'id'=current_setting('test.supervisor_adjustment')),
  'Supervisor status query returns the scoped proposal');
select ok(exists(select 1 from jsonb_array_elements(public.list_supervisor_attendance_adjustments(
  'c2100000-0000-4000-8000-000000000001',array['c3100000-0000-4000-8000-000000000001']::uuid[],'c4100000-0000-4000-8000-000000000001',20,0)->'items') item
  where item->>'id'=current_setting('test.supervisor_adjustment') and not item?'reason' and not item?'proposedEvents'),
  'Supervisor status query excludes proposal content and raw evidence');
select throws_ok(format('select public.respond_to_attendance_correction(%L,%s,%L,%L,%L,%L)',current_setting('test.supervisor_adjustment'),
  current_setting('test.supervisor_version'),current_setting('test.supervisor_hash'),'accepted',null,'c9200000-0000-4000-8000-000000000033'),
  '42501',null,'Supervisor cannot provide an Owner or Employee agreement response');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select is(public.respond_to_attendance_correction(current_setting('test.supervisor_adjustment')::uuid,current_setting('test.supervisor_version')::integer,
  current_setting('test.supervisor_hash'),'accepted',null,'c9200000-0000-4000-8000-000000000034')->>'applied','false',
  'Owner acceptance alone does not apply a Supervisor proposal');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
select is(public.respond_to_attendance_correction(current_setting('test.supervisor_adjustment')::uuid,current_setting('test.supervisor_version')::integer,
  current_setting('test.supervisor_hash'),'accepted',null,'c9200000-0000-4000-8000-000000000035')->>'applied','false',
  'Employee acceptance on the same version still cannot apply while the feature flag is disabled');
reset role;
select is((select count(*)::integer from public.attendance_correction_responses where adjustment_id=current_setting('test.supervisor_adjustment')::uuid
  and party in ('owner','employee') and decision='accepted'),2,'agreement records explicit Owner and Employee responses only');
select is((select count(*)::integer from public.attendance_correction_resolutions where adjustment_id=current_setting('test.supervisor_adjustment')::uuid),0,
  'bilateral acceptances do not bypass the application feature flag');
select is((select jsonb_agg(to_jsonb(e) order by e.sequence_no)::text from public.attendance_events e where e.session_id='c8200000-0000-4000-8000-000000000016'),
  (select jsonb_agg(row_value order by row_value->>'sequence_no')::text from supervisor_original_events),
  'Supervisor proposal and responses preserve the original QR event rows');

-- Any newer proposal invalidates earlier un-applied acceptances, including a
-- duplicate response retry. Only the latest exact version can form a resolution.
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000004"}',true);
with inserted as (
  insert into public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events,client_request_id)
  values('c2100000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000016',auth.uid(),
    'Supervisor proposes a newer correction version',pg_temp.make_agreement_proposal('c8200000-0000-4000-8000-000000000016',10),
    'c9200000-0000-4000-8000-000000000041') returning id,proposal_version,proposal_hash
)
select set_config('test.supervisor_adjustment_v2',id::text,true),set_config('test.supervisor_version_v2',proposal_version::text,true),
  set_config('test.supervisor_hash_v2',proposal_hash,true) from inserted;
with inserted as (
  insert into public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events,client_request_id)
  values('c2100000-0000-4000-8000-000000000001','c8200000-0000-4000-8000-000000000016',auth.uid(),
    'Supervisor proposes the current correction version',pg_temp.make_agreement_proposal('c8200000-0000-4000-8000-000000000016',20),
    'c9200000-0000-4000-8000-000000000042') returning id,proposal_version,proposal_hash
)
select set_config('test.supervisor_adjustment_v3',id::text,true),set_config('test.supervisor_version_v3',proposal_version::text,true),
  set_config('test.supervisor_hash_v3',proposal_hash,true) from inserted;
select is(current_setting('test.supervisor_version_v2')::integer,current_setting('test.supervisor_version')::integer+1,
  'new Supervisor proposal receives the next session-wide proposal version');
select is(current_setting('test.supervisor_version_v3')::integer,current_setting('test.supervisor_version_v2')::integer+1,
  'successive proposals for a session receive distinct increasing versions');
select ok(exists(select 1 from jsonb_array_elements(public.list_supervisor_attendance_adjustments(
  'c2100000-0000-4000-8000-000000000001',array['c3100000-0000-4000-8000-000000000001']::uuid[],'c4100000-0000-4000-8000-000000000001',20,0)->'items') item
  where item->>'id'=current_setting('test.supervisor_adjustment_v2') and (item->>'superseded')::boolean)
  and exists(select 1 from jsonb_array_elements(public.list_supervisor_attendance_adjustments(
    'c2100000-0000-4000-8000-000000000001',array['c3100000-0000-4000-8000-000000000001']::uuid[],'c4100000-0000-4000-8000-000000000001',20,0)->'items') item
    where item->>'id'=current_setting('test.supervisor_adjustment_v3') and not (item->>'superseded')::boolean),
  'minimal status query identifies superseded proposals and leaves only the latest version current');
reset role;
select is((select count(*)::integer from public.attendance_notifications where recipient_user_id='c5100000-0000-4000-8000-000000000001'
  and event_type='proposal_superseded' and adjustment_id in (current_setting('test.supervisor_adjustment')::uuid,current_setting('test.supervisor_adjustment_v2')::uuid)
  and source_id in (current_setting('test.supervisor_adjustment_v2')::uuid,current_setting('test.supervisor_adjustment_v3')::uuid)),2,
  'each new proposal version delivers one deduplicated notification to the affected Owner for its immediately prior version');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select throws_ok(format('select public.respond_to_attendance_correction(%L,%s,%L,%L,%L,%L)',current_setting('test.supervisor_adjustment_v2'),
  current_setting('test.supervisor_version_v2')::integer,current_setting('test.supervisor_hash_v2'),'accepted',null,'c9200000-0000-4000-8000-000000000043'),
  '40001',null,'Owner cannot accept a superseded proposal version');
select is(public.respond_to_attendance_correction(current_setting('test.supervisor_adjustment')::uuid,current_setting('test.supervisor_version')::integer,
  current_setting('test.supervisor_hash'),'accepted',null,'c9200000-0000-4000-8000-000000000034')->>'applied','false',
  'idempotent retry of earlier Owner consent cannot apply after newer proposals exist');
select is((select count(*)::integer from public.attendance_correction_resolutions where session_id='c8200000-0000-4000-8000-000000000016'),0,
  'superseded acceptances do not create any labor resolution');
reset role;
update private.attendance_correction_feature_config set application_enabled=true where singleton;
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000001"}',true);
select is(public.respond_to_attendance_correction(current_setting('test.supervisor_adjustment_v3')::uuid,current_setting('test.supervisor_version_v3')::integer,
  current_setting('test.supervisor_hash_v3'),'accepted',null,'c9200000-0000-4000-8000-000000000044')->>'applied','false',
  'latest proposal still waits for the Employee to accept the same version');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000002"}',true);
select is(public.respond_to_attendance_correction(current_setting('test.supervisor_adjustment_v3')::uuid,current_setting('test.supervisor_version_v3')::integer,
  current_setting('test.supervisor_hash_v3'),'accepted',null,'c9200000-0000-4000-8000-000000000045')->>'applied','true',
  'only Owner and Employee accepting the latest identical version create the resolution');
reset role;
select is((select proposal_version from public.attendance_correction_resolutions where session_id='c8200000-0000-4000-8000-000000000016'),
  current_setting('test.supervisor_version_v3')::integer,'resolution records the latest accepted proposal version');
update private.attendance_correction_feature_config set application_enabled=false where singleton;

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
update public.membership_permission_overrides set allowed=false where company_id='c2100000-0000-4000-8000-000000000001'
  and membership_id='c6100000-0000-4000-8000-000000000004' and permission_code='attendance.adjust';
reset role;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000004"}',true);
select throws_ok($$select public.get_supervisor_attendance_correction_branches('c2100000-0000-4000-8000-000000000001')$$,
  '42501',null,'revoked attendance.adjust permission blocks subsequent scope requests immediately');
reset role;

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
update public.membership_permission_overrides set allowed=true where company_id='c2100000-0000-4000-8000-000000000001'
  and membership_id='c6100000-0000-4000-8000-000000000004' and permission_code='attendance.adjust';
reset role;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','c5100000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"role":"authenticated","sub":"c5100000-0000-4000-8000-000000000004"}',true);
with request as (select public.create_unrecorded_attendance_correction(
  'c2100000-0000-4000-8000-000000000001','c4100000-0000-4000-8000-000000000001','c3100000-0000-4000-8000-000000000001',current_date-60,
  'Supervisor proposes an explicitly unrecorded workday for the assigned branch',jsonb_build_array(
    jsonb_build_object('event_type','clock_in','occurred_at',to_char((current_date-60+time '09:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')),
    jsonb_build_object('event_type','clock_out','occurred_at',to_char((current_date-60+time '17:00') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
  'No original QR session or events exist for this declaration','c9200000-0000-4000-8000-000000000036') value)
select set_config('test.supervisor_no_source',value->>'id',true),set_config('test.supervisor_no_source_session',value->>'sessionId',true),
  set_config('test.supervisor_no_source_party',value->>'proposerParty',true) from request;
reset role;
select is(current_setting('test.supervisor_no_source_party'),'supervisor','no-source declaration preserves Supervisor authorship');
select is((select origin_kind from public.attendance_sessions where id=current_setting('test.supervisor_no_source_session')::uuid),'agreed_correction',
  'no-source Supervisor declaration is not fabricated as a QR-origin session');
select is((select count(*)::integer from public.attendance_events where session_id=current_setting('test.supervisor_no_source_session')::uuid),0,
  'no-source Supervisor declaration creates no original QR events');
select is((select count(*)::integer from public.attendance_correction_responses where adjustment_id=current_setting('test.supervisor_no_source')::uuid),0,
  'no-source Supervisor declaration creates no automatic agreement responses');

select * from finish();
rollback;
