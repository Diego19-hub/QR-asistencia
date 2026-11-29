-- QR-028: classify local-work-day obligations from persisted schedules,
-- exceptions, and original sessions without turning a missing scan into a fact.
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

  if estimated_days>100000 then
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
    limit 100001
  ) bounded_sessions;
  if estimated_sessions>100000 then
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
  limit 100001;
end
$$;
revoke all on function private.attendance_labor_day_classifications(uuid,date,date,uuid,uuid,text) from public,anon,service_role;
grant execute on function private.attendance_labor_day_classifications(uuid,date,date,uuid,uuid,text) to authenticated;

create or replace function public.attendance_history_first_date(
  p_company_id uuid,p_branch_id uuid,p_employee_id uuid,p_employee_status text
) returns date language plpgsql security definer set search_path = '' as $$
declare result date; actor uuid := (select auth.uid());
begin
  if actor is null or not private.has_company_permission(p_company_id,'attendance.read') then
    raise exception 'attendance read permission required' using errcode='42501';
  end if;
  if p_employee_status not in ('all','active','inactive') then raise exception 'invalid employee status filter' using errcode='22023'; end if;
  if p_branch_id is not null and not private.can_manage_branch(p_company_id,p_branch_id,'attendance.read') then raise exception 'attendance branch permission required' using errcode='42501'; end if;
  select min(d.work_date) into result from (
    select s.local_work_date as work_date from public.attendance_sessions s join public.employees e on e.company_id=s.company_id and e.id=s.employee_id
      where s.company_id=p_company_id and (p_branch_id is null or s.branch_id=p_branch_id) and (p_employee_id is null or s.employee_id=p_employee_id)
        and (p_employee_status='all' or (p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
        and (private.has_company_permission(p_company_id,'company.read') or private.can_manage_branch(p_company_id,s.branch_id,'attendance.read') or (e.auth_user_id=actor and e.active))
    union all
    select greatest(a.starts_on,coalesce(e.hired_on,a.starts_on)) from public.schedule_assignments a join public.employees e on e.company_id=a.company_id and e.id=a.employee_id
      where a.company_id=p_company_id and (p_branch_id is null or a.branch_id=p_branch_id) and (p_employee_id is null or a.employee_id=p_employee_id)
        and (p_employee_status='all' or (p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
        and greatest(a.starts_on,coalesce(e.hired_on,a.starts_on))<=coalesce(e.terminated_on,greatest(a.starts_on,coalesce(e.hired_on,a.starts_on)))
        and (a.ends_on is null or a.ends_on>=greatest(a.starts_on,coalesce(e.hired_on,a.starts_on)))
        and (private.has_company_permission(p_company_id,'company.read') or private.can_manage_branch(p_company_id,a.branch_id,'attendance.read') or (e.auth_user_id=actor and e.active))
  ) d;
  return result;
end
$$;
revoke all on function public.attendance_history_first_date(uuid,uuid,uuid,text) from public,anon,service_role;
grant execute on function public.attendance_history_first_date(uuid,uuid,uuid,text) to authenticated;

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
  when base.value->>'status'='resource_limit' or row_limit.sentinels>0 or row_limit.total>100000 then
    jsonb_build_object('status','resource_limit','limit',jsonb_build_object('sessions',100000,'classified_days',100000,'series_buckets',5000),
      'observed_at_least',jsonb_build_object('classified_days',least(row_limit.total,100001)))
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
revoke all on function public.attendance_labor_history_summary(uuid,date,date,uuid,uuid,text,text,text,boolean) from public,anon,service_role;
grant execute on function public.attendance_labor_history_summary(uuid,date,date,uuid,uuid,text,text,text,boolean) to authenticated;
