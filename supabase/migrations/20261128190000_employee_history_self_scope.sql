-- QR-031: self-scoped read access to existing historical metrics.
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
  if not private.has_company_permission(p_company_id,'attendance.read') and not (
    p_branch_id is null and p_employee_id is not null and p_employee_status='active'
    and exists (
      select 1 from public.employees e join public.company_memberships m on m.company_id=e.company_id
      where e.company_id=p_company_id and e.id=p_employee_id and e.auth_user_id=actor and e.active
        and m.user_id=actor and m.active and m.role='employee'
    )
  ) then raise exception 'attendance read permission required' using errcode='42501'; end if;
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
  if actor is null or (not private.has_company_permission(p_company_id,'attendance.read') and not (
    p_branch_id is null and p_employee_id is not null and p_employee_status='active'
    and exists (
      select 1 from public.employees e join public.company_memberships m on m.company_id=e.company_id
      where e.company_id=p_company_id and e.id=p_employee_id and e.auth_user_id=actor and e.active
        and m.user_id=actor and m.active and m.role='employee'
    )
  )) then raise exception 'attendance read permission required' using errcode='42501'; end if;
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


-- Personal portal entry point: company is validated against the authenticated employee membership;
-- the employee identity is derived exclusively from auth.uid().
create or replace function public.my_attendance_history_summary(
  p_company_id uuid, p_from date, p_to date, p_group_by text, p_status text default 'all'
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  own_employee_id uuid;
  resolved_from date;
begin
  if actor is null then raise exception 'authentication required' using errcode='42501'; end if;
  if p_company_id is null or p_to is null or p_group_by not in ('day','week','month','year')
    or p_status not in ('all','open','closed','incomplete','unscheduled','incidents') then
    raise exception 'invalid personal attendance summary query' using errcode='22023';
  end if;
  if not exists(select 1 from public.company_memberships m where m.company_id=p_company_id and m.user_id=actor and m.active and m.role='employee') then
    raise exception 'active employee membership required' using errcode='42501';
  end if;
  select e.id into own_employee_id from public.employees e
    where e.company_id=p_company_id and e.auth_user_id=actor and e.active;
  if own_employee_id is null or (select count(*) from public.employees e where e.company_id=p_company_id and e.auth_user_id=actor and e.active)<>1 then
    raise exception 'one active linked employee profile is required' using errcode='42501';
  end if;
  resolved_from := p_from;
  if resolved_from is null then
    resolved_from := public.attendance_history_first_date(p_company_id,null,own_employee_id,'active');
  end if;
  resolved_from := coalesce(resolved_from,p_to);
  if resolved_from>p_to then raise exception 'invalid personal attendance date range' using errcode='22023'; end if;
  return public.attendance_labor_history_summary(p_company_id,resolved_from,p_to,null,own_employee_id,'active',p_status,p_group_by,true);
end
$$;
revoke all on function public.my_attendance_history_summary(uuid,date,date,text,text) from public,anon,service_role;
grant execute on function public.my_attendance_history_summary(uuid,date,date,text,text) to authenticated;
