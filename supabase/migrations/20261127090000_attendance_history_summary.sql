-- Full-period attendance aggregates, evaluated under the caller's grants and RLS.
-- The session totals view aggregates breaks by this pair for every matching session.
create index if not exists attendance_breaks_company_session_idx
  on public.attendance_breaks(company_id, session_id);

drop function if exists public.attendance_history_summary(uuid,date,date,uuid,uuid,text,text,text);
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
  select * from filtered limit 100001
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
  when row_count.total > 100000 then jsonb_build_object(
    'status', 'resource_limit',
    'limit', jsonb_build_object('sessions', 100000, 'series_buckets', 5000),
    'observed_at_least', jsonb_build_object('sessions', least(row_count.total, 100001), 'series_buckets', least(bucket_count.total, 5001))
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

revoke all on function public.attendance_history_summary(uuid,date,date,uuid,uuid,text,text,text,boolean) from public, anon;
grant execute on function public.attendance_history_summary(uuid,date,date,uuid,uuid,text,text,text,boolean) to authenticated;
