-- QR-034: validated operating limits for local PostgREST and HTTP export paths.
-- These are complete-response boundaries: no totals or documents are returned above them.
create or replace function public.attendance_history_summary(
  p_company_id uuid,
  p_from date,
  p_to date,
  p_branch_id uuid,
  p_employee_id uuid,
  p_employee_status text,
  p_status text,
  p_group_by text,
  p_include_authorized_overtime boolean
) returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
with filtered as materialized (
  select
    t.session_id,
    t.employee_id,
    t.local_work_date,
    t.status,
    t.started_at,
    t.scheduled_start_at,
    t.late_tolerance_minutes,
    t.has_incomplete_breaks,
    t.scheduled_minutes,
    t.lateness_minutes,
    t.early_departure_minutes,
    t.presence_minutes,
    t.effective_work_minutes,
    t.all_break_minutes,
    t.detected_overtime_minutes,
    e.active as employee_active,
    coalesce(authorized.minutes, 0)::bigint as authorized_overtime_minutes
  from public.attendance_session_totals t
  join public.employees e
    on e.company_id = t.company_id and e.id = t.employee_id
  left join lateral (
    select sum(oa.minutes)::bigint as minutes
    from public.overtime_authorizations oa
    where oa.company_id = t.company_id
      and oa.session_id = t.session_id
      and oa.status = 'approved'
  ) authorized on true
  where t.company_id = p_company_id
    and t.local_work_date between p_from and p_to
    and (p_branch_id is null or t.branch_id = p_branch_id)
    and (p_employee_id is null or t.employee_id = p_employee_id)
    and (p_employee_status = 'all'
      or (p_employee_status = 'active' and e.active)
      or (p_employee_status = 'inactive' and not e.active))
    and (p_status = 'all'
      or (p_status = 'open' and t.status = 'open')
      or (p_status = 'closed' and t.status = 'closed')
      or (p_status = 'incomplete' and t.status = 'closed' and t.has_incomplete_breaks)
      or (p_status = 'unscheduled' and t.status = 'closed' and not t.has_incomplete_breaks and t.scheduled_minutes is null)
      or (p_status = 'incidents' and (t.has_incomplete_breaks or t.scheduled_minutes is null
        or coalesce(t.lateness_minutes, 0) > 0 or coalesce(t.early_departure_minutes, 0) > 0)))
), bounded as materialized (
  select * from filtered limit 25001
), row_count as (
  select count(*)::bigint as total from bounded
), metrics as (
  select
    count(*)::bigint as total_sessions,
    count(*) filter (where started_at is not null)::bigint as attendance_registered,
    count(*) filter (where status = 'closed' and not has_incomplete_breaks)::bigint as complete_sessions,
    count(*) filter (where status = 'open' or has_incomplete_breaks)::bigint as incomplete_sessions,
    count(*) filter (where scheduled_start_at is not null and late_tolerance_minutes is not null and lateness_minutes > 0)::bigint as late_sessions,
    count(*) filter (where scheduled_start_at is not null and late_tolerance_minutes is not null)::bigint as punctuality_denominator,
    count(*) filter (where scheduled_start_at is not null and late_tolerance_minutes is not null and coalesce(lateness_minutes, 0) = 0)::bigint as on_time_sessions,
    count(*) filter (where scheduled_start_at is null)::bigint as punctuality_missing_schedule,
    count(*) filter (where scheduled_start_at is not null and late_tolerance_minutes is null)::bigint as punctuality_missing_tolerance,
    coalesce(sum(effective_work_minutes), 0)::bigint as worked_minutes,
    coalesce(sum(all_break_minutes), 0)::bigint as break_minutes,
    coalesce(sum(case when status = 'closed' then detected_overtime_minutes else 0 end), 0)::bigint as detected_overtime_minutes,
    coalesce(sum(authorized_overtime_minutes), 0)::bigint as authorized_overtime_minutes,
    count(distinct employee_id)::bigint as employees_with_records,
    min(local_work_date) as coverage_from,
    max(local_work_date) as coverage_to
  from bounded
), bucket_rows as (
  select
    case p_group_by
      when 'day' then local_work_date
      when 'week' then date_trunc('week', local_work_date::timestamp)::date
      when 'month' then date_trunc('month', local_work_date::timestamp)::date
      else date_trunc('year', local_work_date::timestamp)::date
    end as period_start,
    count(*)::bigint as sessions,
    count(*) filter (where started_at is not null)::bigint as attendance_registered,
    count(*) filter (where status = 'closed' and not has_incomplete_breaks)::bigint as complete_sessions,
    count(*) filter (where status = 'open' or has_incomplete_breaks)::bigint as incomplete_sessions,
    count(*) filter (where scheduled_start_at is not null and late_tolerance_minutes is not null and lateness_minutes > 0)::bigint as late_sessions,
    count(*) filter (where scheduled_start_at is not null and late_tolerance_minutes is not null)::bigint as punctuality_denominator,
    coalesce(sum(effective_work_minutes), 0)::bigint as worked_minutes,
    coalesce(sum(all_break_minutes), 0)::bigint as break_minutes,
    coalesce(sum(case when status = 'closed' then detected_overtime_minutes else 0 end), 0)::bigint as detected_overtime_minutes,
    coalesce(sum(authorized_overtime_minutes), 0)::bigint as authorized_overtime_minutes
  from bounded
  group by 1
  order by 1
  limit 5001
), bucket_count as (
  select count(*)::bigint as total from bucket_rows
), series as (
  select coalesce(jsonb_agg(jsonb_build_object(
    'period_start', period_start,
    'sessions', sessions,
    'attendance_registered', attendance_registered,
    'complete_sessions', complete_sessions,
    'incomplete_sessions', incomplete_sessions,
    'late_sessions', late_sessions,
    'punctuality_denominator', punctuality_denominator,
    'worked_minutes', worked_minutes,
    'break_minutes', break_minutes,
    'detected_overtime_minutes', detected_overtime_minutes,
    'authorized_overtime_minutes', case when p_include_authorized_overtime then authorized_overtime_minutes else null end
  ) order by period_start), '[]'::jsonb) as value
  from bucket_rows
)
select case
  when row_count.total > 25000 then jsonb_build_object(
    'status', 'resource_limit',
    'limit', jsonb_build_object('sessions', 25000, 'series_buckets', 5000),
    'observed_at_least', jsonb_build_object('sessions', least(row_count.total, 25001), 'series_buckets', least(bucket_count.total, 5001))
  )
  else jsonb_build_object(
    'status', 'complete',
    'computed_at', statement_timestamp(),
    'coverage', jsonb_build_object('from', metrics.coverage_from, 'to', metrics.coverage_to, 'sessions', metrics.total_sessions),
    'metrics', jsonb_build_object(
      'total_sessions', metrics.total_sessions,
      'attendance_registered', metrics.attendance_registered,
      'complete_sessions', metrics.complete_sessions,
      'incomplete_sessions', metrics.incomplete_sessions,
      'punctuality', jsonb_build_object(
        'percentage', case when metrics.punctuality_denominator = 0 then null
          else round(100.0 * metrics.on_time_sessions / metrics.punctuality_denominator, 2) end,
        'on_time', metrics.on_time_sessions,
        'late', metrics.punctuality_denominator - metrics.on_time_sessions,
        'denominator', metrics.punctuality_denominator,
        'excluded', metrics.total_sessions - metrics.punctuality_denominator,
        'exclusions', jsonb_build_object(
          'missing_historical_schedule', metrics.punctuality_missing_schedule,
          'missing_historical_tolerance', metrics.punctuality_missing_tolerance
        )
      ),
      'worked_minutes', metrics.worked_minutes,
      'break_minutes', metrics.break_minutes,
      'detected_overtime_minutes', metrics.detected_overtime_minutes,
      'authorized_overtime_minutes', case when p_include_authorized_overtime then metrics.authorized_overtime_minutes else null end,
      'employees_with_records', metrics.employees_with_records,
      'absences', null,
      'attendance_percentage', null
    ),
    'unavailable_indicators', jsonb_build_object(
      'absences', 'No existe un denominador confiable de jornadas obligatorias para el periodo histórico.',
      'attendance_percentage', 'No existe un denominador confiable de jornadas obligatorias para el periodo histórico.',
      'authorized_overtime_minutes', case when p_include_authorized_overtime then null else 'Requiere el permiso overtime.manage; RLS impide leer las autorizaciones.' end
    ),
    'series', jsonb_build_object(
      'group_by', p_group_by,
      'status', case when bucket_count.total > 5000 then 'resource_limit' else 'complete' end,
      'limit', 5000,
      'items', case when bucket_count.total > 5000 then '[]'::jsonb else series.value end
    )
  )
end
from row_count cross join bucket_count cross join metrics cross join series;
$$;

create or replace function private.attendance_labor_day_classifications(
  p_company_id uuid,
  p_from date,
  p_to date,
  p_branch_id uuid,
  p_employee_id uuid,
  p_employee_status text
) returns table (
  employee_id uuid,
  branch_id uuid,
  local_work_date date,
  timezone text,
  scheduled_start_at timestamptz,
  scheduled_end_at timestamptz,
  scheduled_minutes integer,
  late_tolerance_minutes integer,
  classification text,
  is_scheduled boolean,
  has_attendance boolean,
  is_incomplete boolean,
  is_open boolean,
  is_non_working_day boolean,
  has_full_authorization boolean,
  has_partial_exception boolean,
  has_registered_incapacity boolean,
  is_uncertain boolean,
  resource_limit boolean
)
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  estimated_days bigint;
  estimated_sessions bigint;
begin
  if actor is null then raise exception 'authentication required' using errcode='42501'; end if;
  if p_company_id is null or p_from is null or p_to is null or p_from>p_to
     or p_employee_status not in ('all','active','inactive') then
    raise exception 'invalid attendance classification query' using errcode='22023';
  end if;
  if not private.has_company_permission(p_company_id,'attendance.read') then
    raise exception 'attendance read permission required' using errcode='42501';
  end if;
  if p_branch_id is not null and not private.can_manage_branch(p_company_id,p_branch_id,'attendance.read') then
    raise exception 'attendance branch permission required' using errcode='42501';
  end if;
  if p_employee_id is not null and not exists(
    select 1 from public.employees e where e.company_id=p_company_id and e.id=p_employee_id
  ) then raise exception 'employee not found in company' using errcode='42501'; end if;

  select coalesce(sum(
    greatest(0, least(coalesce(a.ends_on,p_to),p_to,coalesce(e.terminated_on,p_to))
      - greatest(a.starts_on,p_from,coalesce(e.hired_on,p_from)) + 1)
  ),0)::bigint into estimated_days
  from public.schedule_assignments a
  join public.employees e on e.company_id=a.company_id and e.id=a.employee_id
  where a.company_id=p_company_id
    and (p_branch_id is null or a.branch_id=p_branch_id)
    and (p_employee_id is null or a.employee_id=p_employee_id)
    and (p_employee_status='all' or (p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
    and (private.has_company_permission(p_company_id,'company.read')
      or private.can_manage_branch(p_company_id,a.branch_id,'attendance.read')
      or (e.auth_user_id=actor and e.active));

  if estimated_days>25000 then
    return query select null::uuid,null::uuid,null::date,null::text,null::timestamptz,null::timestamptz,
      null::integer,null::integer,'resource_limit'::text,false,false,false,false,false,false,false,false,true,true;
    return;
  end if;

  select count(*) into estimated_sessions from (
    select 1
    from public.attendance_sessions s
    join public.employees e on e.company_id=s.company_id and e.id=s.employee_id
    where s.company_id=p_company_id and s.local_work_date between p_from and p_to
      and (p_branch_id is null or s.branch_id=p_branch_id)
      and (p_employee_id is null or s.employee_id=p_employee_id)
      and (p_employee_status='all' or (p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
      and (private.has_company_permission(p_company_id,'company.read')
        or private.can_manage_branch(p_company_id,s.branch_id,'attendance.read')
        or (e.auth_user_id=actor and e.active))
    limit 25001
  ) bounded_sessions;
  if estimated_sessions>25000 then
    return query select null::uuid,null::uuid,null::date,null::text,null::timestamptz,null::timestamptz,
      null::integer,null::integer,'resource_limit'::text,false,false,false,false,false,false,false,false,true,true;
    return;
  end if;

  return query
  with assignments as materialized (
    select a.id as assignment_id,a.company_id,a.employee_id,a.branch_id,a.template_id,a.starts_on,a.ends_on,
      a.timezone,a.kind,a.planned_start_local,a.planned_end_local,a.planned_minutes,a.created_at,
      e.hired_on,e.terminated_on,e.active
    from public.schedule_assignments a
    join public.employees e on e.company_id=a.company_id and e.id=a.employee_id
    where a.company_id=p_company_id
      and (p_branch_id is null or a.branch_id=p_branch_id)
      and (p_employee_id is null or a.employee_id=p_employee_id)
      and (p_employee_status='all' or (p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
      and (private.has_company_permission(p_company_id,'company.read')
        or private.can_manage_branch(p_company_id,a.branch_id,'attendance.read')
        or (e.auth_user_id=actor and e.active))
  ), calendar as materialized (
    select a.*,g.work_date::date as local_work_date
    from assignments a
    cross join lateral generate_series(
      greatest(a.starts_on,p_from,coalesce(a.hired_on,p_from))::timestamp,
      least(coalesce(a.ends_on,p_to),p_to,coalesce(a.terminated_on,p_to))::timestamp,
      interval '1 day'
    ) g(work_date)
  ), assignment_days as materialized (
    select c.*,t.effective_from,t.effective_to,t.entry_tolerance_minutes as template_tolerance,
      d.id as template_day_id,d.start_local,d.end_local,d.scheduled_minutes as day_minutes,
      case when c.template_id is not null and t.id is not null
        and t.effective_from<=c.local_work_date and (t.effective_to is null or t.effective_to>=c.local_work_date)
        and c.kind='fixed' and d.id is not null and d.start_local is not null and d.end_local is not null
        and exists(select 1 from pg_catalog.pg_timezone_names z where z.name=c.timezone)
        then (c.local_work_date+d.start_local) at time zone c.timezone else null end as scheduled_start_at,
      case when c.template_id is not null and t.id is not null
        and t.effective_from<=c.local_work_date and (t.effective_to is null or t.effective_to>=c.local_work_date)
        and c.kind='fixed' and d.id is not null and d.start_local is not null and d.end_local is not null
        and exists(select 1 from pg_catalog.pg_timezone_names z where z.name=c.timezone)
        then (c.local_work_date+d.end_local+case when d.end_local<=d.start_local then interval '1 day' else interval '0 day' end) at time zone c.timezone else null end as scheduled_end_at,
      case when c.template_id is not null and t.id is not null
        and t.effective_from<=c.local_work_date and (t.effective_to is null or t.effective_to>=c.local_work_date)
        and c.kind='fixed' and d.id is not null and d.start_local is not null and d.end_local is not null
        and exists(select 1 from pg_catalog.pg_timezone_names z where z.name=c.timezone)
        then greatest(coalesce(t.entry_tolerance_minutes,0),coalesce((select case when r.settings->>'lateGraceMinutes' ~ '^[0-9]{1,4}$' then least(1440,(r.settings->>'lateGraceMinutes')::integer) else 0 end
          from public.labor_rule_sets r where r.company_id=c.company_id and r.effective_from<=c.local_work_date
            and (r.effective_to is null or r.effective_to>=c.local_work_date) order by r.effective_from desc limit 1),0))
        else null end as verified_tolerance
    from calendar c
    left join public.schedule_templates t on t.company_id=c.company_id and t.id=c.template_id
    left join public.schedule_template_days d on d.company_id=c.company_id and d.template_id=c.template_id
      and d.iso_weekday=extract(isodow from c.local_work_date)::smallint
  ), sessions as materialized (
    select t.company_id,t.employee_id,t.local_work_date,
      min(t.branch_id::text)::uuid as branch_id,
      count(*)::integer as session_count,
      count(distinct t.branch_id)::integer as branch_count,
      count(distinct t.timezone)::integer as timezone_count,
      min(t.timezone) as snapshot_timezone,
      bool_or(t.status='open') as has_open,
      bool_or(t.status='closed' and t.has_incomplete_breaks) as has_incomplete,
      bool_or(t.scheduled_start_at is not null and t.scheduled_end_at is not null) as snapshot_scheduled,
      min(t.scheduled_start_at) as snapshot_start,
      max(t.scheduled_end_at) as snapshot_end,
      min(t.scheduled_minutes) as snapshot_minutes,
      min(t.late_tolerance_minutes)::integer as snapshot_tolerance,
      min(t.assignment_id::text)::uuid as assignment_id,
      bool_or(t.assignment_id is null) as has_null_assignment
    from public.attendance_session_totals t
    join public.employees e on e.company_id=t.company_id and e.id=t.employee_id
    where t.company_id=p_company_id and t.local_work_date between p_from and p_to
      and (p_branch_id is null or t.branch_id=p_branch_id)
      and (p_employee_id is null or t.employee_id=p_employee_id)
      and (p_employee_status='all' or (p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
      and (private.has_company_permission(p_company_id,'company.read')
        or private.can_manage_branch(p_company_id,t.branch_id,'attendance.read')
        or (e.auth_user_id=actor and e.active))
    group by t.company_id,t.employee_id,t.local_work_date
  ), duty_exceptions as materialized (
    select d.assignment_id,d.employee_id,d.branch_id,d.local_work_date,
      count(x.id)::integer as exception_count,
      bool_or(x.status='authorized' and x.exception_type<>'non_working_day' and x.starts_at_local is null) as full_authorization,
      bool_or(x.status='authorized' and x.starts_at_local is not null) as partial_authorization,
      bool_or(x.status='authorized' and x.starts_at_local is not null
        and d.start_local is not null and d.end_local is not null and d.timezone is not null
        and (
          extract(hour from x.starts_at_local)::integer*60+extract(minute from x.starts_at_local)::integer
            + case when d.end_local<=d.start_local and x.starts_at_local<d.start_local then 1440 else 0 end
          < extract(hour from d.end_local)::integer*60+extract(minute from d.end_local)::integer
            + case when d.end_local<=d.start_local then 1440 else 0 end
        )
        and (
          extract(hour from d.start_local)::integer*60+extract(minute from d.start_local)::integer
          < extract(hour from x.ends_at_local)::integer*60+extract(minute from x.ends_at_local)::integer
            + case when d.end_local<=d.start_local and x.starts_at_local<d.start_local then 1440 else 0 end
            + case when x.ends_at_local<=x.starts_at_local then 1440 else 0 end
        )) as partial_overlaps,
      bool_or(x.exception_type='incapacity' and x.status='registered') as registered_incapacity,
      bool_or(x.exception_type='non_working_day') as declared_non_working,
      min(x.starts_at_local) as exception_start_local,
      min(x.ends_at_local) as exception_end_local
    from assignment_days d
    left join public.attendance_labor_exceptions x on x.company_id=d.company_id
      and x.starts_on<=d.local_work_date and x.ends_on>=d.local_work_date
      and (x.employee_id=d.employee_id or x.branch_id=d.branch_id or (x.employee_id is null and x.branch_id is null))
    group by d.assignment_id,d.employee_id,d.branch_id,d.local_work_date
  ), classified_assignments as materialized (
    select d.employee_id,coalesce(s.branch_id,d.branch_id) as branch_id,d.local_work_date,coalesce(s.snapshot_timezone,d.timezone) as timezone,
      coalesce(s.snapshot_start,d.scheduled_start_at) as scheduled_start_at,
      coalesce(s.snapshot_end,d.scheduled_end_at) as scheduled_end_at,
      coalesce(s.snapshot_minutes,d.day_minutes) as scheduled_minutes,
      coalesce(s.snapshot_tolerance,d.verified_tolerance) as late_tolerance_minutes,
      coalesce(s.session_count,0)>0 as has_attendance,
      coalesce(s.has_incomplete,false) as is_incomplete,
      coalesce(s.has_open,false) as is_open,
      ((d.template_day_id is null or d.start_local is null or d.end_local is null) and d.template_id is not null and d.kind='fixed'
        and d.effective_from<=d.local_work_date and (d.effective_to is null or d.effective_to>=d.local_work_date))
        or coalesce(x.declared_non_working,false) as is_non_working_day,
      coalesce(x.full_authorization,false) as has_full_authorization,
      coalesce(x.partial_overlaps,false) as has_partial_exception,
      coalesce(x.registered_incapacity,false) as has_registered_incapacity,
      (coalesce(x.exception_count,0)>1 or coalesce(s.branch_count,0)>1 or coalesce(s.timezone_count,0)>1
        or (s.branch_id is not null and s.branch_id<>d.branch_id)
        or (s.snapshot_timezone is not null and s.snapshot_timezone<>d.timezone)
        or (s.snapshot_scheduled and d.kind='fixed' and d.template_id is not null and d.effective_from<=d.local_work_date
          and (d.effective_to is null or d.effective_to>=d.local_work_date)
          and (d.template_day_id is null or d.start_local is null or d.end_local is null))
        or (s.snapshot_start is not null and d.scheduled_start_at is not null and s.snapshot_start<>d.scheduled_start_at)
        or (s.snapshot_end is not null and d.scheduled_end_at is not null and s.snapshot_end<>d.scheduled_end_at)
        or (s.snapshot_minutes is not null and d.day_minutes is not null and s.snapshot_minutes<>d.day_minutes)
        or (s.snapshot_tolerance is not null and d.verified_tolerance is not null and s.snapshot_tolerance<>d.verified_tolerance)
        or (s.assignment_id is not null and s.assignment_id<>d.assignment_id)) as has_conflict,
      (d.scheduled_start_at is not null and d.scheduled_end_at is not null
        and not (d.local_work_date=(statement_timestamp() at time zone d.timezone)::date and d.created_at>d.scheduled_start_at))
        or coalesce(s.snapshot_scheduled,false) as is_scheduled,
      case
        when coalesce(x.exception_count,0)>1 or coalesce(s.branch_count,0)>1 or coalesce(s.timezone_count,0)>1
          or (s.branch_id is not null and s.branch_id<>d.branch_id)
          or (s.snapshot_timezone is not null and s.snapshot_timezone<>d.timezone)
          or (s.snapshot_scheduled and d.kind='fixed' and d.template_id is not null and d.effective_from<=d.local_work_date
            and (d.effective_to is null or d.effective_to>=d.local_work_date)
            and (d.template_day_id is null or d.start_local is null or d.end_local is null))
          or (s.snapshot_start is not null and d.scheduled_start_at is not null and s.snapshot_start<>d.scheduled_start_at)
          or (s.snapshot_end is not null and d.scheduled_end_at is not null and s.snapshot_end<>d.scheduled_end_at)
          or (s.snapshot_minutes is not null and d.day_minutes is not null and s.snapshot_minutes<>d.day_minutes)
          or (s.snapshot_tolerance is not null and d.verified_tolerance is not null and s.snapshot_tolerance<>d.verified_tolerance)
          or (s.assignment_id is not null and s.assignment_id<>d.assignment_id) then 'contradictory'
        when coalesce(d.timezone,s.snapshot_timezone) is null or not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=coalesce(d.timezone,s.snapshot_timezone)) then 'insufficient_information'
        -- A recorded session is evidence in its own right. Preserve it even when
        -- the schedule or exception says the day was non-working/authorized.
        when coalesce(s.session_count,0)>0 and coalesce(s.has_open,false) then 'in_progress'
        when coalesce(s.session_count,0)>0 and coalesce(s.has_incomplete,false) then 'incomplete'
        when coalesce(s.session_count,0)>0 then 'attendance_registered'
        when d.template_id is null or d.kind<>'fixed' or d.effective_from>d.local_work_date or (d.effective_to is not null and d.effective_to<d.local_work_date) then 'insufficient_information'
        when d.template_day_id is null or d.start_local is null or d.end_local is null then 'non_working_day'
        when d.scheduled_start_at is null or d.scheduled_end_at is null then 'insufficient_information'
        when d.local_work_date=(statement_timestamp() at time zone d.timezone)::date and d.created_at>d.scheduled_start_at then 'insufficient_information'
        when coalesce(x.registered_incapacity,false) then 'insufficient_information'
        when coalesce(x.partial_authorization,false) then
          case when coalesce(x.partial_overlaps,false) then 'partial_exception' else 'contradictory' end
        when coalesce(x.declared_non_working,false) then 'non_working_day'
        when coalesce(x.full_authorization,false) then 'justified_absence'
        when (d.scheduled_start_at is not null and d.scheduled_start_at>statement_timestamp()) then 'future'
        when d.scheduled_start_at is not null and d.scheduled_end_at>statement_timestamp() then 'in_progress'
        when d.scheduled_end_at is not null and d.scheduled_end_at<=statement_timestamp() then 'possible_absence'
        else 'insufficient_information'
      end as classification
    from assignment_days d
    left join sessions s on s.company_id=d.company_id and s.employee_id=d.employee_id and s.local_work_date=d.local_work_date
    left join duty_exceptions x on x.assignment_id=d.assignment_id and x.employee_id=d.employee_id and x.local_work_date=d.local_work_date
  ), session_only as materialized (
    select s.employee_id,s.branch_id,s.local_work_date,
      s.snapshot_timezone as timezone,
      s.snapshot_start as scheduled_start_at,s.snapshot_end as scheduled_end_at,s.snapshot_minutes as scheduled_minutes,s.snapshot_tolerance as late_tolerance_minutes,
      true as has_attendance,s.has_incomplete as is_incomplete,s.has_open as is_open,
      false as is_non_working_day,false as has_full_authorization,false as has_partial_exception,false as has_registered_incapacity,
      (s.branch_count>1 or s.timezone_count>1) as has_conflict,s.snapshot_scheduled as is_scheduled,
      case when s.branch_count>1 or s.timezone_count>1 then 'contradictory'
        when s.has_open then 'in_progress'
        when s.has_incomplete then 'incomplete'
        when s.snapshot_scheduled and s.snapshot_start>statement_timestamp() then 'future'
        when s.snapshot_scheduled then 'attendance_registered'
        else 'insufficient_information' end as classification
    from sessions s
    where not exists(select 1 from assignment_days d where d.company_id=p_company_id and d.employee_id=s.employee_id and d.local_work_date=s.local_work_date)
  ), all_days as materialized (
    select ca.employee_id,ca.branch_id,ca.local_work_date,ca.timezone,ca.scheduled_start_at,ca.scheduled_end_at,ca.scheduled_minutes,ca.late_tolerance_minutes,
      ca.classification,ca.is_scheduled,ca.has_attendance,ca.is_incomplete,ca.is_open,ca.is_non_working_day,ca.has_full_authorization,
      ca.has_partial_exception,ca.has_registered_incapacity,ca.has_conflict as is_uncertain
    from classified_assignments ca
    union all
    select so.employee_id,so.branch_id,so.local_work_date,so.timezone,so.scheduled_start_at,so.scheduled_end_at,so.scheduled_minutes,so.late_tolerance_minutes,
      so.classification,so.is_scheduled,so.has_attendance,so.is_incomplete,so.is_open,so.is_non_working_day,so.has_full_authorization,
      so.has_partial_exception,so.has_registered_incapacity,so.has_conflict as is_uncertain
    from session_only so
  )
  select d.employee_id,d.branch_id,d.local_work_date,d.timezone,d.scheduled_start_at,d.scheduled_end_at,d.scheduled_minutes,d.late_tolerance_minutes,
    d.classification,d.is_scheduled,d.has_attendance,d.is_incomplete,d.is_open,d.is_non_working_day,d.has_full_authorization,
    d.has_partial_exception,d.has_registered_incapacity,d.is_uncertain,false
  from all_days d
  limit 25001;
end
$$;

create or replace function public.attendance_labor_history_summary(
  p_company_id uuid,p_from date,p_to date,p_branch_id uuid,p_employee_id uuid,
  p_employee_status text,p_status text,p_group_by text,p_include_authorized_overtime boolean
) returns jsonb language sql stable security invoker set search_path = '' as $$
with base as materialized (
  select public.attendance_history_summary(p_company_id,p_from,p_to,p_branch_id,p_employee_id,p_employee_status,p_status,p_group_by,p_include_authorized_overtime) as value
), day_rows as materialized (
  select * from private.attendance_labor_day_classifications(p_company_id,p_from,p_to,p_branch_id,p_employee_id,p_employee_status)
), row_limit as (
  select count(*)::bigint as total,count(*) filter(where resource_limit)::bigint as sentinels from day_rows
), filtered_days as materialized (
  select d.*,
    (d.is_scheduled and d.scheduled_end_at<=statement_timestamp() and not d.is_open) as duty_due,
    (d.classification in ('attendance_registered','incomplete') and d.is_scheduled and d.scheduled_end_at<=statement_timestamp() and not d.is_open and not d.has_full_authorization and not d.is_non_working_day) as attended_duty
  from day_rows d
  where not d.resource_limit and (
    p_status='all'
    or (p_status='open' and d.classification='in_progress')
    or (p_status='closed' and d.has_attendance and not d.is_open)
    or (p_status='incomplete' and d.classification='incomplete')
    or (p_status='unscheduled' and d.has_attendance and not d.is_scheduled)
    or (p_status='incidents' and d.classification in ('incomplete','justified_absence','partial_exception','possible_absence','insufficient_information','contradictory'))
  )
), metrics as (
  select
    count(*) filter(where is_scheduled and classification not in ('insufficient_information','contradictory'))::bigint as scheduled_verifiable,
    count(*) filter(where duty_due and not has_full_authorization and not is_non_working_day
      and classification in ('attendance_registered','incomplete','possible_absence','partial_exception'))::bigint as exigible_days,
    count(*) filter(where has_attendance)::bigint as attendance_registered,
    count(*) filter(where classification='incomplete')::bigint as incomplete_days,
    count(*) filter(where classification='justified_absence')::bigint as justified_absences,
    count(*) filter(where has_full_authorization)::bigint as authorized_exception_days,
    count(*) filter(where classification='partial_exception')::bigint as partial_exception_days,
    count(*) filter(where classification='possible_absence')::bigint as possible_absences,
    count(*) filter(where has_registered_incapacity)::bigint as registered_incapacity_days,
    count(*) filter(where is_non_working_day and local_work_date<=coalesce((statement_timestamp() at time zone timezone)::date,local_work_date))::bigint as non_working_days,
    count(*) filter(where classification='insufficient_information')::bigint as insufficient_days,
    count(*) filter(where classification='contradictory')::bigint as contradictory_days,
    count(*) filter(where classification='future')::bigint as future_days,
    count(*) filter(where classification='in_progress')::bigint as in_progress_days,
    count(*) filter(where duty_due and classification in ('insufficient_information','contradictory'))::bigint as unreliable_due_days,
    count(*) filter(where attended_duty)::bigint as attended_duties,
    count(*) filter(where duty_due and (has_full_authorization or is_non_working_day
      or classification in ('justified_absence','non_working_day')))::bigint as excluded_justified_or_nonworking,
    min(local_work_date) filter(where is_scheduled and duty_due) as coverage_from,
    max(local_work_date) filter(where is_scheduled and duty_due) as coverage_to
  from filtered_days
), buckets as materialized (
  select case p_group_by when 'day' then local_work_date when 'week' then date_trunc('week',local_work_date::timestamp)::date
    when 'month' then date_trunc('month',local_work_date::timestamp)::date else date_trunc('year',local_work_date::timestamp)::date end as period_start,
    count(*) filter(where is_scheduled and classification not in ('insufficient_information','contradictory'))::bigint as scheduled_verifiable,
    count(*) filter(where duty_due and not has_full_authorization and not is_non_working_day
      and classification in ('attendance_registered','incomplete','possible_absence','partial_exception'))::bigint as exigible_days,
    count(*) filter(where attended_duty)::bigint as attendance_registered,
    count(*) filter(where has_attendance)::bigint as attendance_registered_days,
    count(*) filter(where classification='incomplete')::bigint as incomplete_days,
    count(*) filter(where classification='justified_absence')::bigint as justified_absences,
    count(*) filter(where has_full_authorization)::bigint as authorized_exception_days,
    count(*) filter(where classification='partial_exception')::bigint as partial_exception_days,
    count(*) filter(where classification='possible_absence')::bigint as possible_absences,
    count(*) filter(where has_registered_incapacity)::bigint as registered_incapacity_days,
    count(*) filter(where is_non_working_day and local_work_date<=coalesce((statement_timestamp() at time zone timezone)::date,local_work_date))::bigint as non_working_days,
    count(*) filter(where classification='insufficient_information')::bigint as insufficient_days,
    count(*) filter(where classification='contradictory')::bigint as contradictory_days
  from filtered_days group by 1 order by 1 limit 5001
), bucket_summary as (select count(*)::bigint as total from buckets), series as (
  select coalesce(jsonb_agg(jsonb_build_object('period_start',period_start,'scheduled_verifiable',scheduled_verifiable,
    'exigible_days',exigible_days,'attendance_registered',attendance_registered,'attendance_registered_days',attendance_registered_days,'incomplete_days',incomplete_days,
    'justified_absences',justified_absences,'authorized_exception_days',authorized_exception_days,'partial_exception_days',partial_exception_days,'possible_absences',possible_absences,
    'registered_incapacity_days',registered_incapacity_days,'non_working_days',non_working_days,
    'insufficient_days',insufficient_days,'contradictory_days',contradictory_days) order by period_start),'[]'::jsonb) as value from buckets
)
select case
  when base.value->>'status'='resource_limit' or row_limit.sentinels>0 or row_limit.total>25000 then
    jsonb_build_object('status','resource_limit','limit',jsonb_build_object('sessions',25000,'classified_days',25000,'series_buckets',5000),
      'observed_at_least',jsonb_build_object('classified_days',least(row_limit.total,25001)))
  when base.value->>'status'<>'complete' then base.value
  else jsonb_set(
    jsonb_set(
      jsonb_set(base.value,'{metrics}',coalesce(base.value->'metrics','{}'::jsonb) || jsonb_build_object(
        'scheduled_verifiable_days',metrics.scheduled_verifiable,
        'exigible_days',metrics.exigible_days,
        'attendance_registered_days',metrics.attendance_registered,
        'incomplete_days',metrics.incomplete_days,
        'justified_absences',metrics.justified_absences,
        'authorized_exception_days',metrics.authorized_exception_days,
        'partial_exception_days',metrics.partial_exception_days,
        'possible_absences',metrics.possible_absences,
        'registered_incapacity_days',metrics.registered_incapacity_days,
        'non_working_days',metrics.non_working_days,
        'insufficient_information_days',metrics.insufficient_days,
        'contradictory_days',metrics.contradictory_days,
        'future_days_excluded',metrics.future_days,
        'in_progress_days_excluded',metrics.in_progress_days,
        'attendance_percentage',case when metrics.exigible_days=0 or metrics.unreliable_due_days>0 or metrics.insufficient_days>0 or metrics.contradictory_days>0 then null else round(100.0*metrics.attended_duties/metrics.exigible_days,2) end,
        'attendance_percentage_detail',jsonb_build_object('numerator',metrics.attended_duties,'denominator',metrics.exigible_days,
          'formula','jornadas exigibles verificables vencidas con asistencia registrada / jornadas exigibles verificables vencidas × 100',
          'excluded_future',metrics.future_days,'excluded_in_progress',metrics.in_progress_days,'excluded_justified_or_nonworking',metrics.excluded_justified_or_nonworking,
          'unreliable_due_days',metrics.unreliable_due_days)
      ),true),
      '{unavailable_indicators}',coalesce(base.value->'unavailable_indicators','{}'::jsonb) || jsonb_build_object(
        'attendance_percentage',case when metrics.unreliable_due_days>0 or metrics.insufficient_days>0 or metrics.contradictory_days>0 then 'No se puede acreditar el denominador porque existen jornadas con evidencia histórica insuficiente o contradictoria.' when metrics.exigible_days=0 then 'El denominador de jornadas exigibles verificables es cero.' else null end,
        'confirmed_absences','No hay un procedimiento verificable de confirmación; las faltas se reportan solo como posibles.'
      ),true),
      '{labor_series}',jsonb_build_object('group_by',p_group_by,'status',case when bucket_summary.total>5000 then 'resource_limit' else 'complete' end,
        'limit',5000,'items',case when bucket_summary.total>5000 then '[]'::jsonb else series.value end),true
  )
end
from base cross join row_limit cross join metrics cross join bucket_summary cross join series;
$$;

create or replace function public.attendance_export_snapshot(
  p_company_id uuid,
  p_from date,
  p_to date,
  p_branch_id uuid default null,
  p_employee_id uuid default null,
  p_employee_status text default 'all',
  p_status text default 'all',
  p_own boolean default false
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  employee_scope uuid := p_employee_id;
  employee_ids uuid[];
  session_count bigint;
  event_count bigint;
  break_count bigint;
  exception_count bigint;
  overtime_count bigint;
  summary_value jsonb;
  session_rows jsonb;
  event_rows jsonb;
  break_rows jsonb;
  overtime_rows jsonb;
  exception_rows jsonb;
  from_date date := p_from;
begin
  if actor is null or p_company_id is null or p_to is null or (p_from is not null and p_from > p_to)
    or p_employee_status not in ('all','active','inactive')
    or p_status not in ('all','open','closed','incomplete','unscheduled','incidents') then
    raise exception 'invalid export scope' using errcode='22023';
  end if;

  if p_own then
    select array_agg(x.id) into employee_ids from (
      select e.id from public.employees e join public.company_memberships m
        on m.company_id=e.company_id and m.user_id=actor and m.active and m.role='employee'
       where e.company_id=p_company_id and e.auth_user_id=actor and e.active limit 2
    ) x;
    if coalesce(cardinality(employee_ids),0)<>1 then raise exception 'own employee profile is ambiguous' using errcode='42501'; end if;
    employee_scope := employee_ids[1];
    if (p_employee_id is not null and p_employee_id<>employee_scope)
      or p_branch_id is not null then
      raise exception 'own export scope denied' using errcode='42501';
    end if;
  else
    if not private.has_company_permission(p_company_id,'reports.read')
      or not private.has_company_permission(p_company_id,'attendance.read') then
      raise exception 'export permission denied' using errcode='42501';
    end if;
    if p_employee_id is not null and not exists (
      select 1 from public.employees e where e.company_id=p_company_id and e.id=p_employee_id
    ) then raise exception 'employee outside export scope' using errcode='42501'; end if;
    if p_branch_id is not null and not exists (
      select 1 from public.branches b where b.company_id=p_company_id and b.id=p_branch_id
    ) then raise exception 'branch outside export scope' using errcode='42501'; end if;
  end if;
  if from_date is null then
    from_date := public.attendance_history_first_date(p_company_id,p_branch_id,employee_scope,
      case when p_own then 'active' else p_employee_status end);
    if from_date is null or from_date>p_to then from_date := p_to; end if;
  end if;

  with scoped as materialized (
    select t.company_id,t.session_id,t.employee_id,t.branch_id,t.local_work_date,t.timezone,t.status,
      t.started_at,t.ended_at,t.scheduled_start_at,t.scheduled_end_at,t.scheduled_minutes,
      t.presence_minutes,t.all_break_minutes,t.non_work_break_minutes,t.effective_work_minutes,
      t.lateness_minutes,t.early_departure_minutes,t.detected_overtime_minutes,t.has_incomplete_breaks,
      e.employee_number,e.first_name,e.last_name,e.active as employee_active,b.name as branch_name
    from public.attendance_session_totals t
    join public.employees e on e.company_id=t.company_id and e.id=t.employee_id
    join public.branches b on b.company_id=t.company_id and b.id=t.branch_id
    where t.company_id=p_company_id and t.local_work_date between from_date and p_to
      and (p_branch_id is null or t.branch_id=p_branch_id)
      and (employee_scope is null or t.employee_id=employee_scope)
      and (p_employee_status='all' or (p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
      and (p_status='all' or (p_status='open' and t.status='open') or (p_status='closed' and t.status='closed')
        or (p_status='incomplete' and (t.status='open' or t.has_incomplete_breaks))
        or (p_status='unscheduled' and t.scheduled_minutes is null)
        or (p_status='incidents' and (t.status='open' or t.has_incomplete_breaks or t.scheduled_minutes is null
          or coalesce(t.lateness_minutes,0)>0 or coalesce(t.early_departure_minutes,0)>0)))
    order by t.local_work_date desc,t.session_id desc limit 1251
  ) select count(*) into session_count from scoped;
  if session_count>1250 then
    return jsonb_build_object('status','resource_limit','limit',jsonb_build_object('sessions',1250),
      'message','El alcance excede 1,250 jornadas; reduce el periodo o filtra por empleado/sucursal.');
  end if;

  select count(*) into event_count from public.attendance_events e
   join public.attendance_session_totals t on t.company_id=e.company_id and t.session_id=e.session_id
   join public.employees x on x.company_id=t.company_id and x.id=t.employee_id
   where e.company_id=p_company_id and t.local_work_date between from_date and p_to
     and (p_branch_id is null or t.branch_id=p_branch_id) and (employee_scope is null or t.employee_id=employee_scope)
     and (p_employee_status='all' or (p_employee_status='active' and x.active) or (p_employee_status='inactive' and not x.active))
     and (p_status='all' or (p_status='open' and t.status='open') or (p_status='closed' and t.status='closed')
       or (p_status='incomplete' and (t.status='open' or t.has_incomplete_breaks))
       or (p_status='unscheduled' and t.scheduled_minutes is null)
       or (p_status='incidents' and (t.status='open' or t.has_incomplete_breaks or t.scheduled_minutes is null
         or coalesce(t.lateness_minutes,0)>0 or coalesce(t.early_departure_minutes,0)>0)));
  if event_count>5000 then
    return jsonb_build_object('status','resource_limit','limit',jsonb_build_object('events',5000),
      'message','El alcance excede 5,000 movimientos; reduce el periodo o filtra por empleado/sucursal.');
  end if;
  select count(*) into break_count from public.attendance_breaks br
    join public.attendance_session_totals s on s.company_id=br.company_id and s.session_id=br.session_id
    join public.employees x on x.company_id=s.company_id and x.id=s.employee_id
   where br.company_id=p_company_id and s.local_work_date between from_date and p_to
     and (p_branch_id is null or s.branch_id=p_branch_id) and (employee_scope is null or s.employee_id=employee_scope)
     and (p_employee_status='all' or (p_employee_status='active' and x.active) or (p_employee_status='inactive' and not x.active))
     and (p_status='all' or (p_status='open' and s.status='open') or (p_status='closed' and s.status='closed')
       or (p_status='incomplete' and (s.status='open' or s.has_incomplete_breaks))
       or (p_status='unscheduled' and s.scheduled_minutes is null)
       or (p_status='incidents' and (s.status='open' or s.has_incomplete_breaks or s.scheduled_minutes is null
         or coalesce(s.lateness_minutes,0)>0 or coalesce(s.early_departure_minutes,0)>0)));
  if break_count>1250 then
    return jsonb_build_object('status','resource_limit','limit',jsonb_build_object('breaks',1250),
      'message','El alcance excede 1,250 descansos; reduce el periodo o filtra por empleado/sucursal.');
  end if;

  select count(*) into overtime_count from public.overtime_authorizations o
    join public.attendance_session_totals s on s.company_id=o.company_id and s.session_id=o.session_id
    join public.employees x on x.company_id=s.company_id and x.id=s.employee_id
   where o.company_id=p_company_id and s.local_work_date between from_date and p_to and o.status='approved'
     and (p_branch_id is null or s.branch_id=p_branch_id) and (employee_scope is null or s.employee_id=employee_scope)
     and (p_employee_status='all' or (p_employee_status='active' and x.active) or (p_employee_status='inactive' and not x.active))
     and (p_status='all' or (p_status='open' and s.status='open') or (p_status='closed' and s.status='closed')
       or (p_status='incomplete' and (s.status='open' or s.has_incomplete_breaks))
       or (p_status='unscheduled' and s.scheduled_minutes is null)
       or (p_status='incidents' and (s.status='open' or s.has_incomplete_breaks or s.scheduled_minutes is null
         or coalesce(s.lateness_minutes,0)>0 or coalesce(s.early_departure_minutes,0)>0)));
  if overtime_count>10000 then
    return jsonb_build_object('status','resource_limit','limit',jsonb_build_object('approved_overtime_records',10000),
      'message','El alcance excede 10,000 autorizaciones visibles; reduce el periodo o los filtros.');
  end if;
  select count(*) into exception_count from public.attendance_labor_exceptions x
   where x.company_id=p_company_id and x.starts_on<=p_to and x.ends_on>=from_date
     and (x.employee_id is null or employee_scope is null or x.employee_id=employee_scope)
     and (x.branch_id is null or p_branch_id is null or x.branch_id=p_branch_id)
     and (x.employee_id is null or p_employee_status='all' or exists(
       select 1 from public.employees e where e.company_id=x.company_id and e.id=x.employee_id
         and ((p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
     ));
  if exception_count>10000 then
    return jsonb_build_object('status','resource_limit','limit',jsonb_build_object('exceptions',10000),
      'message','El alcance excede 10,000 excepciones visibles; reduce el periodo o filtra la consulta.');
  end if;

  with scoped as materialized (
    select t.*,e.employee_number,e.first_name,e.last_name,e.active as employee_active,b.name as branch_name
    from public.attendance_session_totals t
    join public.employees e on e.company_id=t.company_id and e.id=t.employee_id
    join public.branches b on b.company_id=t.company_id and b.id=t.branch_id
    where t.company_id=p_company_id and t.local_work_date between from_date and p_to
      and (p_branch_id is null or t.branch_id=p_branch_id) and (employee_scope is null or t.employee_id=employee_scope)
      and (p_employee_status='all' or (p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
      and (p_status='all' or (p_status='open' and t.status='open') or (p_status='closed' and t.status='closed')
        or (p_status='incomplete' and (t.status='open' or t.has_incomplete_breaks))
        or (p_status='unscheduled' and t.scheduled_minutes is null)
        or (p_status='incidents' and (t.status='open' or t.has_incomplete_breaks or t.scheduled_minutes is null
          or coalesce(t.lateness_minutes,0)>0 or coalesce(t.early_departure_minutes,0)>0)))
    order by t.local_work_date desc,t.session_id desc
  ) select coalesce(jsonb_agg(jsonb_build_object(
    'session',to_jsonb(s)-'company_id', 'employee',jsonb_build_object('id',s.employee_id,'number',s.employee_number,
      'name',concat_ws(' ',s.first_name,s.last_name),'active',s.employee_active),
    'branch',jsonb_build_object('id',s.branch_id,'name',s.branch_name)
  ) order by s.local_work_date desc,s.session_id desc),'[]'::jsonb) into session_rows from scoped s;

  select coalesce(jsonb_agg(jsonb_build_object('session_id',e.session_id,'id',e.id,'event_type',e.event_type,
    'sequence_no',e.sequence_no,'occurred_at',e.occurred_at) order by s.local_work_date desc,s.session_id desc,e.sequence_no,e.occurred_at),'[]'::jsonb)
    into event_rows from public.attendance_events e join public.attendance_session_totals s
      on s.company_id=e.company_id and s.session_id=e.session_id
   where e.company_id=p_company_id and s.local_work_date between from_date and p_to
     and (p_branch_id is null or s.branch_id=p_branch_id) and (employee_scope is null or s.employee_id=employee_scope)
     and (p_employee_status='all' or exists(select 1 from public.employees x where x.company_id=s.company_id and x.id=s.employee_id
       and ((p_employee_status='active' and x.active) or (p_employee_status='inactive' and not x.active))))
     and (p_status='all' or (p_status='open' and s.status='open') or (p_status='closed' and s.status='closed')
       or (p_status='incomplete' and (s.status='open' or s.has_incomplete_breaks))
       or (p_status='unscheduled' and s.scheduled_minutes is null)
       or (p_status='incidents' and (s.status='open' or s.has_incomplete_breaks or s.scheduled_minutes is null
         or coalesce(s.lateness_minutes,0)>0 or coalesce(s.early_departure_minutes,0)>0)));
  select coalesce(jsonb_agg(jsonb_build_object('session_id',br.session_id,'id',br.id,'counts_as_work',br.counts_as_work,
    'started_at',br.started_at,'ended_at',br.ended_at,'is_incomplete',br.ended_at is null) order by br.started_at),'[]'::jsonb)
    into break_rows from public.attendance_breaks br join public.attendance_session_totals s on s.company_id=br.company_id and s.session_id=br.session_id
   where br.company_id=p_company_id and s.local_work_date between from_date and p_to
     and (p_branch_id is null or s.branch_id=p_branch_id) and (employee_scope is null or s.employee_id=employee_scope)
     and (p_employee_status='all' or exists(select 1 from public.employees x where x.company_id=s.company_id and x.id=s.employee_id
       and ((p_employee_status='active' and x.active) or (p_employee_status='inactive' and not x.active))))
     and (p_status='all' or (p_status='open' and s.status='open') or (p_status='closed' and s.status='closed')
       or (p_status='incomplete' and (s.status='open' or s.has_incomplete_breaks))
       or (p_status='unscheduled' and s.scheduled_minutes is null)
       or (p_status='incidents' and (s.status='open' or s.has_incomplete_breaks or s.scheduled_minutes is null
         or coalesce(s.lateness_minutes,0)>0 or coalesce(s.early_departure_minutes,0)>0)));
  select coalesce(jsonb_agg(jsonb_build_object('session_id',o.session_id,'minutes',o.minutes,'status',o.status) order by o.session_id),'[]'::jsonb)
    into overtime_rows from public.overtime_authorizations o join public.attendance_session_totals s on s.company_id=o.company_id and s.session_id=o.session_id
   where o.company_id=p_company_id and s.local_work_date between from_date and p_to and o.status='approved'
     and (p_branch_id is null or s.branch_id=p_branch_id) and (employee_scope is null or s.employee_id=employee_scope)
     and (p_employee_status='all' or exists(select 1 from public.employees x where x.company_id=s.company_id and x.id=s.employee_id
       and ((p_employee_status='active' and x.active) or (p_employee_status='inactive' and not x.active))))
     and (p_status='all' or (p_status='open' and s.status='open') or (p_status='closed' and s.status='closed')
       or (p_status='incomplete' and (s.status='open' or s.has_incomplete_breaks))
       or (p_status='unscheduled' and s.scheduled_minutes is null)
       or (p_status='incidents' and (s.status='open' or s.has_incomplete_breaks or s.scheduled_minutes is null
         or coalesce(s.lateness_minutes,0)>0 or coalesce(s.early_departure_minutes,0)>0)));
  select coalesce(jsonb_agg(jsonb_build_object('exception_type',x.exception_type,'status',x.status,'starts_on',x.starts_on,
    'ends_on',x.ends_on,'branch_id',x.branch_id,'employee_id',x.employee_id,'reference_code',x.reference_code)
    order by x.starts_on,x.id),'[]'::jsonb) into exception_rows
    from public.attendance_labor_exceptions x where x.company_id=p_company_id
      and x.starts_on<=p_to and x.ends_on>=from_date
      and (x.employee_id is null or employee_scope is null or x.employee_id=employee_scope)
      and (x.branch_id is null or p_branch_id is null or x.branch_id=p_branch_id)
      and (x.employee_id is null or p_employee_status='all' or exists(
        select 1 from public.employees e where e.company_id=x.company_id and e.id=x.employee_id
          and ((p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
      ));
  summary_value := public.attendance_labor_history_summary(p_company_id,from_date,p_to,p_branch_id,employee_scope,
    case when p_own then 'active' else p_employee_status end,p_status,'month',true);
  if summary_value->>'status'<>'complete' then
    return jsonb_build_object('status',summary_value->>'status','summary',summary_value,'message','El resumen excede sus límites; no se generó un archivo parcial.');
  end if;
  return jsonb_build_object('status','complete','generated_at',statement_timestamp(),'coverage',jsonb_build_object('from',from_date,'to',p_to),
    'filters',jsonb_build_object('branch_id',p_branch_id,'employee_id',employee_scope,'employee_status',case when p_own then 'active' else p_employee_status end,'status',p_status),
    'summary',summary_value,'sessions',session_rows,'events',event_rows,'breaks',break_rows,'approved_overtime',overtime_rows,'exceptions',exception_rows,
    'limitations',jsonb_build_array('Las correcciones administrativas no se aplican a los resultados laborales.','El documento es un reporte informativo, no certificado.'));
end
$$;

revoke all on function public.attendance_history_summary(uuid,date,date,uuid,uuid,text,text,text,boolean) from public, anon;
grant execute on function public.attendance_history_summary(uuid,date,date,uuid,uuid,text,text,text,boolean) to authenticated;
