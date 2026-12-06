-- QR-065.3: keep old unclosed evidence intact while selecting one new
-- operational session. No inferred clock-out or event reassignment occurs.
begin;

do $$
declare c record;
begin
  for c in select conname,pg_catalog.pg_get_constraintdef(oid) as definition
    from pg_catalog.pg_constraint
   where conrelid='public.attendance_sessions'::regclass and contype='c'
  loop
    if c.definition ilike '%status%open%ended_at%null%' then
      execute format('alter table public.attendance_sessions drop constraint %I',c.conname);
    end if;
  end loop;
end $$;
alter table public.attendance_sessions
  add constraint attendance_sessions_open_or_pending_has_no_end
  check ((status in ('open','pending_review')) = (ended_at is null));

create or replace view public.attendance_session_totals
with (security_invoker = true) as
with session_seconds as (
  select s.company_id,s.id as session_id,s.employee_id,s.branch_id,s.assignment_id,
    s.local_work_date,s.timezone,s.status,s.started_at,s.ended_at,s.scheduled_start_at,s.scheduled_end_at,
    s.scheduled_minutes,s.late_tolerance_minutes,s.early_departure_tolerance_minutes,
    greatest(0::numeric,extract(epoch from (coalesce(s.ended_at,statement_timestamp())-s.started_at))) as presence_seconds,
    coalesce(break_totals.all_break_seconds,0::numeric) as all_break_seconds,
    coalesce(break_totals.non_work_break_seconds,0::numeric) as non_work_break_seconds,
    coalesce(break_totals.has_incomplete_breaks,false) as has_incomplete_breaks
  from public.attendance_sessions s
  left join lateral (
    select
      sum(greatest(0::numeric,extract(epoch from (coalesce(b.ended_at,statement_timestamp())-b.started_at)))) as all_break_seconds,
      sum(greatest(0::numeric,extract(epoch from (coalesce(b.ended_at,statement_timestamp())-b.started_at)))) filter(where not b.counts_as_work) as non_work_break_seconds,
      bool_or(b.is_incomplete) as has_incomplete_breaks
    from public.attendance_breaks b
    where b.company_id=s.company_id and b.session_id=s.id
  ) break_totals on true
)
select company_id,session_id,employee_id,local_work_date,timezone,
  case when status='pending_review' then 'open'::public.attendance_session_status else status end as status,
  started_at,ended_at,scheduled_minutes,
  floor(presence_seconds/60)::integer as presence_minutes,
  floor(non_work_break_seconds/60)::integer as non_work_break_minutes,
  floor(all_break_seconds/60)::integer as all_break_minutes,
  case when status in ('open','pending_review') or has_incomplete_breaks then null
    else floor(greatest(0::numeric,presence_seconds-non_work_break_seconds)/60)::integer end as effective_work_minutes,
  case when status in ('open','pending_review') or has_incomplete_breaks or scheduled_minutes is null then null
    else floor(greatest(0::numeric,presence_seconds-non_work_break_seconds)/60)::integer-scheduled_minutes end as schedule_delta_minutes,
  case when scheduled_start_at is null then null
    else floor(greatest(0::numeric,extract(epoch from(started_at-scheduled_start_at))-coalesce(late_tolerance_minutes,0)::numeric*60)/60)::integer end as lateness_minutes,
  case when scheduled_end_at is null or ended_at is null then null
    else floor(greatest(0::numeric,extract(epoch from(scheduled_end_at-ended_at))-coalesce(early_departure_tolerance_minutes,0)::numeric*60)/60)::integer end as early_departure_minutes,
  case when status in ('open','pending_review') or has_incomplete_breaks or scheduled_minutes is null then null
    else greatest(0,floor(greatest(0::numeric,presence_seconds-non_work_break_seconds)/60)::integer-scheduled_minutes) end as detected_overtime_minutes,
  scheduled_start_at,scheduled_end_at,late_tolerance_minutes,early_departure_tolerance_minutes,branch_id,assignment_id,
  has_incomplete_breaks,(status='pending_review') as pending_review
from session_seconds;
revoke all on public.attendance_session_totals from public,anon;
grant select on public.attendance_session_totals to authenticated;

create or replace function public.scan_employee_attendance(p_company_id uuid,p_employee_qr_token text,p_pin text,p_device_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare dev record; emp uuid; require_pin boolean; pin_result jsonb; sess public.attendance_sessions%rowtype;
  last_event public.attendance_event_type; next_actions jsonb:='[]'::jsonb; rules jsonb:='[]'::jsonb;
  work_day date; branch_day date; session_day date; now_at timestamptz:=statement_timestamp(); open_warning jsonb; stale_open boolean:=false;
begin
  if (select auth.uid()) is null then
    select t.device_id,null::uuid as membership_id,t.branch_id into dev from private.autonomous_terminal_context(p_company_id,p_device_token) t;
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
      return jsonb_build_object('pinError',case when pin_result->>'status'='locked' then 'pin_locked'
        when pin_result->>'status'='not_configured' then 'pin_not_configured' else 'pin_invalid' end);
    end if;
  end if;
  select (now_at at time zone b.timezone)::date into branch_day
    from public.branches b where b.company_id=p_company_id and b.id=dev.branch_id and b.active;
  select * into sess from public.attendance_sessions
   where company_id=p_company_id and employee_id=emp and status='open' order by started_at desc limit 1;
  if found then session_day:=(now_at at time zone coalesce(nullif(sess.timezone,''),'UTC'))::date; end if;
  if found and session_day>sess.local_work_date and (sess.scheduled_end_at is null or now_at>=sess.scheduled_end_at) then
    open_warning:=jsonb_build_object('workDate',sess.local_work_date,'scheduledEndAt',sess.scheduled_end_at,
      'scheduleVerified',sess.scheduled_end_at is not null,'pendingReview',true);
    stale_open:=true;
  end if;
  if sess.id is null then
    next_actions:=jsonb_build_array(jsonb_build_object('type','clock_in','label','Entrada al trabajo'));
    work_day:=branch_day;
    if open_warning is null then
      select jsonb_build_object('workDate',p.local_work_date,'scheduledEndAt',p.scheduled_end_at,
        'scheduleVerified',p.scheduled_end_at is not null,'pendingReview',true)
        into open_warning from public.attendance_sessions p
       where p.company_id=p_company_id and p.employee_id=emp and p.status='pending_review'
       order by p.started_at desc limit 1;
    end if;
  else
    work_day:=sess.local_work_date;
    select event_type into last_event from public.attendance_events where company_id=p_company_id and session_id=sess.id order by sequence_no desc limit 1;
    if last_event in ('clock_in','break_end') then
      next_actions:=jsonb_build_array(jsonb_build_object('type','clock_out','label','Salida del trabajo'),jsonb_build_object('type','break_start','label','Salida a comer'));
      select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'code',r.code,'name',r.name,'countsAsWork',r.counts_as_work) order by
        case when lower(r.name) like '%comida%' or lower(r.name) like '%alimento%' then 0 else 1 end,r.name),'[]'::jsonb)
       into rules from public.break_rules r where r.company_id=p_company_id and r.effective_from<=work_day
        and (r.effective_to is null or r.effective_to>=work_day);
      if jsonb_array_length(rules)=0 then next_actions:=jsonb_build_array(jsonb_build_object('type','clock_out','label','Salida del trabajo')); end if;
    elsif last_event='break_start' then next_actions:=jsonb_build_array(jsonb_build_object('type','break_end','label','Regreso de comida'));
    end if;
    if stale_open then
      next_actions:=next_actions||jsonb_build_array(jsonb_build_object('type','clock_in','label','Iniciar una nueva jornada'));
    end if;
  end if;
  return jsonb_build_object('employeeId',emp,'employeeName',(select trim(concat_ws(' ',first_name,last_name)) from public.employees where id=emp and company_id=p_company_id),
    'sessionId',sess.id,'allowedActions',next_actions,'breakRules',rules,'openSessionWarning',open_warning);
end $$;
revoke all on function public.scan_employee_attendance(uuid,text,text,text) from public,anon;
grant execute on function public.scan_employee_attendance(uuid,text,text,text) to authenticated;

create or replace function public.confirm_employee_attendance(p_company_id uuid,p_employee_qr_token text,p_pin text,
  p_device_token text,p_event public.attendance_event_type,p_idempotency_key uuid,p_break_rule_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare dev record; emp uuid; require_pin boolean; pin_result jsonb; sess public.attendance_sessions%rowtype;
  last_event public.attendance_event_type; event_id uuid; event_at timestamptz; effective_rule uuid; session_day date;
  now_at timestamptz:=statement_timestamp(); branch_day date;
begin
  if p_idempotency_key is null or p_event not in ('clock_in','break_start','break_end','clock_out') then
    raise exception 'invalid attendance action' using errcode='22023';
  end if;
  if (select auth.uid()) is null then
    select t.device_id,null::uuid as membership_id,t.branch_id into dev from private.autonomous_terminal_context(p_company_id,p_device_token) t;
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
      return jsonb_build_object('pinError',case when pin_result->>'status'='locked' then 'pin_locked'
        when pin_result->>'status'='not_configured' then 'pin_not_configured' else 'pin_invalid' end);
    end if;
  end if;
  -- Serialize by employee before checking idempotency so simultaneous retries
  -- observe the committed event after the first request releases the lock.
  perform 1 from public.employees e where e.company_id=p_company_id and e.id=emp for update;
  if not found then raise exception 'employee unavailable' using errcode='P0002'; end if;
  select ev.id,ev.occurred_at into event_id,event_at from public.attendance_events ev
    join public.attendance_sessions s on s.company_id=ev.company_id and s.id=ev.session_id
   where ev.company_id=p_company_id and ev.idempotency_key=p_idempotency_key
     and ev.recorded_by is not distinct from (select auth.uid()) and ev.device_id=dev.device_id
     and s.employee_id=emp and ev.event_type=p_event;
  if event_id is not null then
    return jsonb_build_object('eventId',event_id,'occurredAt',event_at,'eventType',p_event,'employeeId',emp,
      'employeeName',(select trim(concat_ws(' ',first_name,last_name)) from public.employees where id=emp and company_id=p_company_id),'duplicate',true);
  end if;

  -- Locking the employee serializes clock-in/clock-out transitions across all
  -- authorized scanner devices, including an autonomous terminal.
  select (now_at at time zone b.timezone)::date into branch_day
    from public.branches b where b.company_id=p_company_id and b.id=dev.branch_id and b.active;
  select * into sess from public.attendance_sessions
   where company_id=p_company_id and employee_id=emp and status='open' for update;
  if p_event='clock_in' then
    if found then
      session_day:=(now_at at time zone coalesce(nullif(sess.timezone,''),'UTC'))::date;
      if session_day>sess.local_work_date and (sess.scheduled_end_at is null or now_at>=sess.scheduled_end_at) then
        update public.attendance_sessions set status='pending_review'
         where company_id=p_company_id and id=sess.id and status='open';
        sess:=null;
      else
        raise exception 'invalid attendance transition' using errcode='23514';
      end if;
    end if;
  else
    if not found then raise exception 'no operational attendance session' using errcode='23514'; end if;
    select event_type into last_event from public.attendance_events where company_id=p_company_id and session_id=sess.id order by sequence_no desc limit 1;
    if not ((p_event='break_start' and last_event in ('clock_in','break_end')) or
      (p_event='clock_out' and last_event in ('clock_in','break_end')) or (p_event='break_end' and last_event='break_start')) then
      raise exception 'invalid attendance transition' using errcode='23514';
    end if;
  end if;
  if p_event='break_start' then
    if p_break_rule_id is null or not exists(select 1 from public.break_rules r where r.company_id=p_company_id
       and r.id=p_break_rule_id and r.effective_from<=sess.local_work_date and (r.effective_to is null or r.effective_to>=sess.local_work_date)) then
      raise exception 'break rule required' using errcode='22023';
    end if;
    effective_rule:=p_break_rule_id;
  elsif p_break_rule_id is not null then raise exception 'unexpected break rule' using errcode='22023'; end if;
  event_id:=private.record_attendance_event(p_company_id,p_employee_qr_token,p_device_token,p_event,p_idempotency_key,effective_rule);
  select occurred_at into event_at from public.attendance_events where id=event_id and company_id=p_company_id;
  return jsonb_build_object('eventId',event_id,'occurredAt',event_at,'eventType',p_event,'employeeId',emp,
    'employeeName',(select trim(concat_ws(' ',first_name,last_name)) from public.employees where id=emp and company_id=p_company_id),'duplicate',false);
end $$;
revoke all on function public.confirm_employee_attendance(uuid,text,text,text,public.attendance_event_type,uuid,uuid) from public,anon;
grant execute on function public.confirm_employee_attendance(uuid,text,text,text,public.attendance_event_type,uuid,uuid) to authenticated;

-- Preserve creator ACLs and make explicit that only the open operational row
-- is unique; pending rows use a distinct status and retain their NULL end time.
select pg_catalog.pg_notify('pgrst','reload schema');
commit;
