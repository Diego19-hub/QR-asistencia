-- QR-065.1: employees may submit a correction request for their own existing
-- session. The request is still classified/audited by the existing trigger;
-- this does not review or apply any correction.
begin;

alter table public.attendance_adjustments
  add column client_request_id uuid;

alter table public.attendance_adjustments
  add constraint attendance_adjustments_requester_request_id_key
  unique (requested_by, client_request_id);

create or replace function private.prepare_attendance_adjustment_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  session_row public.attendance_sessions%rowtype;
  captured_at timestamptz := clock_timestamp();
  impact jsonb;
  actor uuid := (select auth.uid());
  employee_request boolean := false;
begin
  if actor is null or (select auth.role()) <> 'authenticated' then
    raise exception 'authenticated requester required' using errcode = '42501';
  end if;
  select s.* into session_row from public.attendance_sessions s
    where s.company_id = new.company_id and s.id = new.session_id
    for update;
  if not found then raise exception 'adjustment session not found' using errcode = '23503'; end if;

  employee_request := exists (
    select 1 from public.employees e
    join public.company_memberships m on m.company_id=e.company_id and m.user_id=e.auth_user_id
    where e.company_id=session_row.company_id and e.id=session_row.employee_id
      and e.auth_user_id=actor and e.active and m.active and m.role='employee'
  );
  if not private.can_manage_branch(session_row.company_id, session_row.branch_id, 'attendance.adjust')
    and not employee_request then
    raise exception 'attendance adjustment scope denied' using errcode = '42501';
  end if;
  if new.reason is null or length(trim(new.reason)) < 5 then
    raise exception 'adjustment reason is required' using errcode = '22023';
  end if;
  if jsonb_typeof(new.proposed_events) is distinct from 'array' then
    raise exception 'proposed events must be an array' using errcode = '22023';
  end if;

  new.employee_id := session_row.employee_id;
  new.requested_by := actor;
  new.created_at := captured_at;
  new.status := 'pending';
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.review_note := null;
  new.evidence_event_ids := coalesce((
    select array_agg(e.id order by e.sequence_no, e.id)
    from public.attendance_events e
    where e.company_id = session_row.company_id and e.session_id = session_row.id
  ), '{}'::uuid[]);
  new.evidence_captured_at := captured_at;
  new.original_values := jsonb_build_object(
    'session', jsonb_build_object(
      'id', session_row.id, 'employee_id', session_row.employee_id, 'branch_id', session_row.branch_id,
      'local_work_date', session_row.local_work_date, 'timezone', session_row.timezone, 'status', session_row.status,
      'started_at', session_row.started_at, 'ended_at', session_row.ended_at,
      'scheduled_start_at', session_row.scheduled_start_at, 'scheduled_end_at', session_row.scheduled_end_at,
      'scheduled_minutes', session_row.scheduled_minutes, 'late_tolerance_minutes', session_row.late_tolerance_minutes,
      'early_departure_tolerance_minutes', session_row.early_departure_tolerance_minutes,
      'assignment_id', session_row.assignment_id
    ),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'event_type', e.event_type,
        'occurred_at', e.occurred_at, 'sequence_no', e.sequence_no) order by e.sequence_no, e.id)
      from public.attendance_events e where e.company_id = session_row.company_id and e.session_id = session_row.id
    ), '[]'::jsonb),
    'breaks', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'break_rule_id', b.break_rule_id,
        'started_at', b.started_at, 'ended_at', b.ended_at,
        'counts_as_work', b.counts_as_work, 'is_incomplete', b.is_incomplete) order by b.started_at, b.id)
      from public.attendance_breaks b where b.company_id = session_row.company_id and b.session_id = session_row.id
    ), '[]'::jsonb),
    'totals', (select to_jsonb(t) from public.attendance_session_totals t
      where t.company_id = session_row.company_id and t.session_id = session_row.id),
    'authorized_overtime', jsonb_build_object(
      'minutes', coalesce((select sum(a.minutes)::integer from public.overtime_authorizations a
        where a.company_id = session_row.company_id and a.session_id = session_row.id and a.status = 'approved'), 0),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'minutes', a.minutes, 'status', a.status)
        order by a.id) from public.overtime_authorizations a
        where a.company_id = session_row.company_id and a.session_id = session_row.id and a.status = 'approved'), '[]'::jsonb)
    )
  );
  impact := private.classify_attendance_adjustment_impact(new.original_values, new.proposed_events, captured_at);
  new.impact_classification := impact->>'classification';
  new.impact_reasons := impact->'reasons';
  new.impact_rules_version := 'qr021-v1';
  new.impact_evidence := impact->'evidence';
  new.impact_classified_at := statement_timestamp();
  return new;
end;
$$;
revoke all on function private.prepare_attendance_adjustment_request() from public, anon, authenticated, service_role;

create or replace function private.guard_attendance_adjustment_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  branch_id uuid;
begin
  if tg_op = 'DELETE' then raise exception 'attendance adjustment history is append-only' using errcode = '42501'; end if;
  if new.company_id is distinct from old.company_id
    or new.session_id is distinct from old.session_id
    or new.employee_id is distinct from old.employee_id
    or new.evidence_event_ids is distinct from old.evidence_event_ids
    or new.evidence_captured_at is distinct from old.evidence_captured_at
    or new.original_values is distinct from old.original_values
    or new.proposed_events is distinct from old.proposed_events
    or new.reason is distinct from old.reason
    or new.requested_by is distinct from old.requested_by
    or new.client_request_id is distinct from old.client_request_id
    or new.created_at is distinct from old.created_at
    or new.impact_classification is distinct from old.impact_classification
    or new.impact_reasons is distinct from old.impact_reasons
    or new.impact_rules_version is distinct from old.impact_rules_version
    or new.impact_evidence is distinct from old.impact_evidence
    or new.impact_classified_at is distinct from old.impact_classified_at then
    raise exception 'attendance adjustment evidence and impact are immutable' using errcode = '42501';
  end if;
  if new.status is not distinct from old.status then
    if new.reviewed_by is distinct from old.reviewed_by or new.reviewed_at is distinct from old.reviewed_at
      or new.review_note is distinct from old.review_note then
      raise exception 'review fields require a status transition' using errcode = '42501';
    end if;
    return new;
  end if;
  if old.status <> 'pending' or new.status not in ('approved', 'rejected')
    or (select auth.uid()) is null or (select auth.role()) <> 'authenticated'
    or new.reviewed_by is distinct from (select auth.uid()) or new.reviewed_at is null then
    raise exception 'invalid attendance adjustment transition' using errcode = '42501';
  end if;
  select s.branch_id into branch_id from public.attendance_sessions s where s.company_id = old.company_id and s.id = old.session_id;
  if branch_id is null or not private.can_manage_branch(old.company_id, branch_id, 'attendance.review_adjustments') then
    raise exception 'attendance adjustment review scope denied' using errcode = '42501';
  end if;
  if old.requested_by = (select auth.uid()) then raise exception 'requester cannot review their own adjustment' using errcode = '42501'; end if;
  return new;
end;
$$;
revoke all on function private.guard_attendance_adjustment_request() from public, anon, authenticated, service_role;

create or replace function public.submit_my_attendance_adjustment(
  p_session_id uuid,
  p_request_id uuid,
  p_reason text,
  p_proposed_events jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  session_row public.attendance_sessions%rowtype;
  existing public.attendance_adjustments%rowtype;
  created public.attendance_adjustments%rowtype;
  item jsonb;
begin
  if actor is null or (select auth.role()) <> 'authenticated' then
    raise exception 'authenticated employee required' using errcode = '42501';
  end if;
  if p_session_id is null or p_request_id is null or p_reason is null
    or length(trim(p_reason)) not between 5 and 2000
    or jsonb_typeof(p_proposed_events) is distinct from 'array'
    or jsonb_array_length(p_proposed_events) not between 1 and 512 then
    raise exception 'invalid employee adjustment request' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(p_proposed_events) loop
    if jsonb_typeof(item) is distinct from 'object'
      or (select count(*) from jsonb_object_keys(item)) <> 2
      or not (item ? 'event_type') or not (item ? 'occurred_at')
      or item->>'event_type' not in ('clock_in','break_start','break_end','clock_out')
      or jsonb_typeof(item->'occurred_at') is distinct from 'string'
      or (item->>'occurred_at') !~ '^(.*(Z|[+-][0-9]{2}:[0-9]{2}))$' then
      raise exception 'invalid proposed event shape or timestamp offset' using errcode = '22023';
    end if;
    begin
      perform (item->>'occurred_at')::timestamptz;
    exception when others then
      raise exception 'invalid proposed event timestamp' using errcode = '22023';
    end;
  end loop;

  select s.* into session_row from public.attendance_sessions s
    join public.employees e on e.company_id=s.company_id and e.id=s.employee_id
    join public.company_memberships m on m.company_id=e.company_id and m.user_id=actor
    where s.id=p_session_id and e.auth_user_id=actor and e.active and m.role='employee' and m.active
    for update of s;
  if not found then raise exception 'employee session unavailable' using errcode = '42501'; end if;

  select * into existing from public.attendance_adjustments a
    where a.requested_by=actor and a.client_request_id=p_request_id;
  if found then
    if existing.session_id is distinct from p_session_id or existing.reason is distinct from trim(p_reason)
      or existing.proposed_events is distinct from p_proposed_events then
      raise exception 'request id reused with different content' using errcode = '22023';
    end if;
    return jsonb_build_object('id',existing.id,'status',existing.status,
      'impact_classification',existing.impact_classification,'created_at',existing.created_at,
      'duplicate',true,'correctionApplied',false);
  end if;

  if exists (select 1 from public.attendance_adjustments a
    where a.company_id=session_row.company_id and a.session_id=p_session_id
      and a.requested_by=actor and a.status='pending') then
    raise exception 'an employee request for this session is already pending' using errcode = '23505';
  end if;

  insert into public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events,client_request_id)
    values(session_row.company_id,p_session_id,actor,trim(p_reason),p_proposed_events,p_request_id)
    on conflict (requested_by,client_request_id) do nothing
    returning * into created;
  if not found then
    select * into existing from public.attendance_adjustments a
      where a.requested_by=actor and a.client_request_id=p_request_id;
    if not found or existing.session_id is distinct from p_session_id
      or existing.reason is distinct from trim(p_reason) or existing.proposed_events is distinct from p_proposed_events then
      raise exception 'request id reused with different content' using errcode = '22023';
    end if;
    return jsonb_build_object('id',existing.id,'status',existing.status,
      'impact_classification',existing.impact_classification,'created_at',existing.created_at,
      'duplicate',true,'correctionApplied',false);
  end if;
  return jsonb_build_object('id',created.id,'status',created.status,
    'impact_classification',created.impact_classification,'created_at',created.created_at,
    'duplicate',false,'correctionApplied',false);
end;
$$;
revoke all on function public.submit_my_attendance_adjustment(uuid,uuid,text,jsonb) from public, anon, service_role;
grant execute on function public.submit_my_attendance_adjustment(uuid,uuid,text,jsonb) to authenticated;
comment on function public.submit_my_attendance_adjustment(uuid,uuid,text,jsonb) is
  'Creates an immutable, server-classified correction request for the caller own active employee session. Does not review or apply labor changes.';

-- Shared preview warning. It is informational and never closes a session;
-- a still-valid overnight shift is not flagged before its snapshotted end.
create or replace function public.scan_employee_attendance(p_company_id uuid,p_employee_qr_token text,p_pin text,p_device_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare dev record; emp uuid; require_pin boolean; pin_result jsonb; sess public.attendance_sessions%rowtype; last_event public.attendance_event_type;
  next_actions jsonb:='[]'::jsonb; rules jsonb:='[]'::jsonb; work_day date; open_warning jsonb := null;
begin
  if (select auth.uid()) is null then
    select t.device_id, null::uuid as membership_id, t.branch_id into dev from private.autonomous_terminal_context(p_company_id,p_device_token) t;
  else
    select * into dev from private.scanner_device(p_company_id,p_device_token) limit 1;
  end if;
  if dev.device_id is null then raise exception 'device unauthorized' using errcode='42501'; end if;
  select q.employee_id into emp from private.employee_qr_tokens q join public.employees e on e.id=q.employee_id
   where e.company_id=p_company_id and e.active and q.revoked_at is null
    and q.token_hash=extensions.digest(convert_to(p_employee_qr_token,'UTF8'),'sha256');
  if emp is null then raise exception 'credential unavailable' using errcode='P0002'; end if;
  if not exists(select 1 from public.employees e where e.company_id=p_company_id and e.id=emp and e.branch_id=dev.branch_id) then
    raise exception 'employee branch access denied' using errcode='42501';
  end if;
  select c.require_employee_pin into require_pin from public.companies c where c.id=p_company_id;
  if not found then raise exception 'company unavailable' using errcode='P0002'; end if;
  if require_pin then
    pin_result:=private.verify_employee_pin(p_company_id,emp,p_pin);
    if not coalesce((pin_result->>'valid')::boolean,false) then
      return jsonb_build_object('pinError',case
        when pin_result->>'status'='locked' then 'pin_locked'
        when pin_result->>'status'='not_configured' then 'pin_not_configured'
        else 'pin_invalid' end);
    end if;
  end if;
  select * into sess from public.attendance_sessions where company_id=p_company_id and employee_id=emp and status='open' limit 1;
  if not found then
    next_actions:=jsonb_build_array(jsonb_build_object('type','clock_in','label','Entrada al trabajo'));
    work_day:=(clock_timestamp() at time zone (select timezone from public.branches where id=dev.branch_id and company_id=p_company_id))::date;
  else
    work_day:=sess.local_work_date;
    if sess.local_work_date < (clock_timestamp() at time zone sess.timezone)::date
      and (sess.scheduled_end_at is null or clock_timestamp() > sess.scheduled_end_at) then
      open_warning:=jsonb_build_object('workDate',sess.local_work_date,'scheduledEndAt',sess.scheduled_end_at,
        'scheduleVerified',sess.scheduled_end_at is not null);
    end if;
    select event_type into last_event from public.attendance_events where company_id=p_company_id and session_id=sess.id order by sequence_no desc limit 1;
    if last_event in ('clock_in','break_end') then
      next_actions:=jsonb_build_array(jsonb_build_object('type','clock_out','label','Salida del trabajo'),jsonb_build_object('type','break_start','label','Salida a comer'));
      select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'code',r.code,'name',r.name,'countsAsWork',r.counts_as_work) order by
        case when lower(r.name) like '%comida%' or lower(r.name) like '%alimento%' then 0 else 1 end,r.name),'[]'::jsonb)
       into rules from public.break_rules r where r.company_id=p_company_id and r.effective_from<=work_day
        and (r.effective_to is null or r.effective_to>=work_day);
      if jsonb_array_length(rules)=0 then next_actions:=jsonb_build_array(jsonb_build_object('type','clock_out','label','Salida del trabajo')); end if;
    elsif last_event='break_start' then
      next_actions:=jsonb_build_array(jsonb_build_object('type','break_end','label','Regreso de comida'));
    end if;
  end if;
  return jsonb_build_object('employeeId',emp,'employeeName',(select trim(concat_ws(' ',first_name,last_name)) from public.employees where id=emp and company_id=p_company_id),
    'sessionId',sess.id,'allowedActions',next_actions,'breakRules',rules,'openSessionWarning',open_warning);
end $$;
revoke all on function public.scan_employee_attendance(uuid,text,text,text) from public, anon;
grant execute on function public.scan_employee_attendance(uuid,text,text,text) to authenticated;

select pg_catalog.pg_notify('pgrst','reload schema');
commit;
