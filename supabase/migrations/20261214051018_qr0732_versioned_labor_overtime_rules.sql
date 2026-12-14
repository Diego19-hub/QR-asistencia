-- QR-073.2: legal weekly limits are effective-dated by the work date. The
-- projection is additive: it does not edit attendance evidence or truncate
-- actual/scheduled/overtime minutes.
begin;

create or replace function private.mexican_labor_weekly_limits(p_work_date date)
returns table(ordinary_limit_minutes integer, article_66_overtime_limit_minutes integer, article_68_additional_limit_minutes integer)
language sql immutable strict set search_path = '' as $$
  select case
      when p_work_date < date '2026-01-01' then null::integer
      when p_work_date < date '2027-01-01' then 48 * 60
      when p_work_date < date '2028-01-01' then 46 * 60
      when p_work_date < date '2029-01-01' then 44 * 60
      when p_work_date < date '2030-01-01' then 42 * 60
      else 40 * 60
    end,
    case
      when p_work_date < date '2026-01-01' then null::integer
      when p_work_date < date '2028-01-01' then 9 * 60
      when p_work_date < date '2029-01-01' then 10 * 60
      when p_work_date < date '2030-01-01' then 11 * 60
      else 12 * 60
    end,
    case when p_work_date < date '2026-05-01' then null::integer else 4 * 60 end
$$;
revoke all on function private.mexican_labor_weekly_limits(date) from public, anon;
grant execute on function private.mexican_labor_weekly_limits(date) to authenticated;

create or replace function private.mexican_daily_ordinary_limit(
  p_start timestamptz,p_end timestamptz,p_timezone text
) returns integer language plpgsql stable strict set search_path = '' as $$
declare
  local_start timestamp;
  local_end timestamp;
  current_day date;
  night_start timestamptz;
  night_end timestamptz;
  night_seconds numeric := 0;
begin
  if not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=p_timezone) then return null; end if;
  local_start := p_start at time zone p_timezone;
  local_end := p_end at time zone p_timezone;
  if local_end<=local_start or local_end-local_start>interval '24 hours' then return null; end if;

  for current_day in
    select g.day_value::date
    from pg_catalog.generate_series((local_start::date-1)::timestamp,local_end::date::timestamp,interval '1 day') as g(day_value)
  loop
    night_start := (current_day::timestamp+time '20:00') at time zone p_timezone;
    night_end := ((current_day+1)::timestamp+time '06:00') at time zone p_timezone;
    night_seconds := night_seconds + greatest(0::numeric,
      extract(epoch from (least(p_end,night_end)-greatest(p_start,night_start))));
  end loop;

  if night_seconds>=210*60 then return 420; end if;
  if night_seconds=0 then return 480; end if;
  return 450;
end $$;
revoke all on function private.mexican_daily_ordinary_limit(timestamptz,timestamptz,text) from public, anon;
grant execute on function private.mexican_daily_ordinary_limit(timestamptz,timestamptz,text) to authenticated;

create or replace view public.attendance_labor_week_totals with (security_invoker=true) as
with session_rows as (
  select t.company_id,t.employee_id,t.session_id,t.local_work_date,t.timezone,
    date_trunc('week',t.local_work_date::timestamp)::date as week_start,
    t.status,t.has_incomplete_breaks,t.effective_work_minutes,t.scheduled_minutes,t.scheduled_start_at,t.scheduled_end_at,
    s.labor_rule_set_id,
    private.mexican_daily_ordinary_limit(t.scheduled_start_at,t.scheduled_end_at,t.timezone) as daily_ordinary_limit_minutes,
    case when permission.can_view_authorizations then coalesce(approved.minutes,0)::bigint else null::bigint end as authorized_overtime_minutes
  from public.attendance_session_totals t
  join public.attendance_sessions s on s.company_id=t.company_id and s.id=t.session_id
  cross join lateral (select private.has_company_permission(t.company_id,'overtime.manage') as can_view_authorizations) permission
  left join lateral (
    select sum(a.minutes)::bigint as minutes
    from public.overtime_authorizations a
    where a.company_id=t.company_id and a.session_id=t.session_id and a.status='approved'
  ) approved on permission.can_view_authorizations
), workdays as (
  select company_id,employee_id,week_start,local_work_date,
    sum(effective_work_minutes)::bigint as effective_work_minutes,
    sum(scheduled_minutes)::bigint as scheduled_minutes,
    sum(authorized_overtime_minutes)::bigint as authorized_overtime_minutes,
    sum(greatest(0,effective_work_minutes-scheduled_minutes))::bigint as schedule_excess_minutes,
    case when count(distinct daily_ordinary_limit_minutes)=1 and bool_and(daily_ordinary_limit_minutes is not null)
      then min(daily_ordinary_limit_minutes) else null end as daily_ordinary_limit_minutes,
    bool_and(status='closed' and not has_incomplete_breaks and effective_work_minutes is not null) as complete,
    bool_and(scheduled_minutes is not null) as has_schedule,
    count(distinct daily_ordinary_limit_minutes)=1 and bool_and(daily_ordinary_limit_minutes is not null) as has_daily_classification,
    bool_and(authorized_overtime_minutes is not null) as authorized_overtime_available
  from session_rows
  group by company_id,employee_id,week_start,local_work_date
), classified_days as (
  select d.*,
    case when complete and has_daily_classification
      then greatest(0,effective_work_minutes-daily_ordinary_limit_minutes)::bigint end as daily_overtime_minutes,
    case when complete and has_daily_classification
      then greatest(0,effective_work_minutes-daily_ordinary_limit_minutes-240)::bigint end as daily_overtime_over_article_66_minutes,
    case when complete and has_daily_classification
      then greatest(0,effective_work_minutes-720)::bigint end as daily_work_over_12h_minutes
  from workdays d
), week_aggregates as (
  select company_id,employee_id,week_start,week_start+6 as week_end,
    sum(effective_work_minutes)::bigint as effective_work_minutes,
    sum(scheduled_minutes)::bigint as scheduled_minutes,
    sum(schedule_excess_minutes)::bigint as schedule_excess_minutes,
    sum(daily_overtime_minutes)::bigint as daily_overtime_minutes,
    sum(daily_overtime_over_article_66_minutes)::bigint as daily_overtime_over_article_66_minutes,
    sum(daily_work_over_12h_minutes)::bigint as daily_work_over_12h_minutes,
    max(daily_overtime_minutes)::bigint as max_daily_overtime_minutes,
    count(*) filter(where daily_overtime_minutes>0)::integer as days_with_daily_overtime,
    greatest(0,count(*) filter(where daily_overtime_minutes>0)-4)::integer as days_over_article_66_frequency,
    array_agg(distinct case daily_ordinary_limit_minutes
      when 480 then 'day' when 420 then 'night' when 450 then 'mixed' end)
      filter(where daily_ordinary_limit_minutes is not null) as daily_workday_classifications,
    sum(authorized_overtime_minutes)::bigint as authorized_overtime_minutes,
    bool_and(complete) as complete,
    bool_and(has_schedule) as has_schedule,
    bool_and(has_daily_classification) as has_daily_classification,
    bool_and(authorized_overtime_available) as authorized_overtime_available
  from classified_days
  group by company_id,employee_id,week_start
), weekly as (
  select a.*,
    (select array_agg(distinct sr.timezone order by sr.timezone)
       from session_rows sr
      where sr.company_id=a.company_id and sr.employee_id=a.employee_id and sr.week_start=a.week_start) as workweek_timezones,
    (select array_agg(distinct sr.labor_rule_set_id)
       from session_rows sr
      where sr.company_id=a.company_id and sr.employee_id=a.employee_id
        and sr.week_start=a.week_start
        and sr.labor_rule_set_id is not null) as labor_rule_set_ids
  from week_aggregates a
), limits as (
  select w.*,
    start_limit.ordinary_limit_minutes as start_ordinary_limit_minutes,
    end_limit.ordinary_limit_minutes as end_ordinary_limit_minutes,
    start_limit.article_66_overtime_limit_minutes as start_overtime_limit_minutes,
    end_limit.article_66_overtime_limit_minutes as end_overtime_limit_minutes,
    start_limit.article_68_additional_limit_minutes as start_article_68_limit_minutes,
    end_limit.article_68_additional_limit_minutes as end_article_68_limit_minutes
  from weekly w
  cross join lateral private.mexican_labor_weekly_limits(w.week_start) start_limit
  cross join lateral private.mexican_labor_weekly_limits(w.week_end) end_limit
)
select company_id,employee_id,
  case when cardinality(workweek_timezones)=1 then workweek_timezones[1] else null end as timezone,
  workweek_timezones,week_start,week_end,
  effective_work_minutes,scheduled_minutes,
  case when complete and has_schedule then schedule_excess_minutes else null end as schedule_excess_minutes,
  case when complete and has_daily_classification then daily_overtime_minutes else null end as daily_overtime_minutes,
  case when complete and has_daily_classification then max_daily_overtime_minutes else null end as max_daily_overtime_minutes,
  case when complete and has_daily_classification then days_with_daily_overtime else null end as days_with_daily_overtime,
  case when complete and has_daily_classification then days_over_article_66_frequency else null end as days_over_article_66_frequency,
  case when complete and has_daily_classification then daily_overtime_over_article_66_minutes else null end as daily_overtime_over_article_66_minutes,
  case when complete and has_daily_classification then daily_work_over_12h_minutes else null end as daily_work_over_12h_minutes,
  daily_workday_classifications,
  start_ordinary_limit_minutes as ordinary_limit_minutes,
  start_overtime_limit_minutes as article_66_overtime_limit_minutes,
  start_article_68_limit_minutes as article_68_additional_limit_minutes,
  case when start_ordinary_limit_minutes is null or end_ordinary_limit_minutes is null
         or start_ordinary_limit_minutes is distinct from end_ordinary_limit_minutes
         or start_overtime_limit_minutes is distinct from end_overtime_limit_minutes
         or start_article_68_limit_minutes is distinct from end_article_68_limit_minutes
         or cardinality(workweek_timezones)>1
         or not complete or not has_schedule or not has_daily_classification then null::bigint
       else greatest(0,effective_work_minutes-start_ordinary_limit_minutes)::bigint
  end as weekly_overtime_minutes,
  case when start_ordinary_limit_minutes is null or end_ordinary_limit_minutes is null then null
       when start_ordinary_limit_minutes is distinct from end_ordinary_limit_minutes
         or start_overtime_limit_minutes is distinct from end_overtime_limit_minutes then null
       when start_article_68_limit_minutes is distinct from end_article_68_limit_minutes then null
       when cardinality(workweek_timezones)>1 then null
       when not complete or not has_schedule or not has_daily_classification then null
       when daily_overtime_minutes>0 and effective_work_minutes>start_ordinary_limit_minutes then null
       else greatest(daily_overtime_minutes,effective_work_minutes-start_ordinary_limit_minutes,0)::bigint
  end as legal_overtime_minutes,
  case when start_ordinary_limit_minutes is null or end_ordinary_limit_minutes is null then null
       when start_ordinary_limit_minutes is distinct from end_ordinary_limit_minutes
         or start_overtime_limit_minutes is distinct from end_overtime_limit_minutes then null
       when start_article_68_limit_minutes is distinct from end_article_68_limit_minutes then null
       when cardinality(workweek_timezones)>1 then null
       when not complete or not has_schedule or not has_daily_classification then null
       else greatest(0,effective_work_minutes-start_ordinary_limit_minutes-start_overtime_limit_minutes)::bigint
  end as weekly_overtime_over_article_66_limit_minutes,
  case when start_ordinary_limit_minutes is null or end_ordinary_limit_minutes is null then null
       when start_ordinary_limit_minutes is distinct from end_ordinary_limit_minutes
         or start_overtime_limit_minutes is distinct from end_overtime_limit_minutes then null
       when start_article_68_limit_minutes is distinct from end_article_68_limit_minutes then null
       when cardinality(workweek_timezones)>1 then null
       when not complete or not has_schedule or not has_daily_classification then null
       else greatest(0,effective_work_minutes-start_ordinary_limit_minutes-start_overtime_limit_minutes-start_article_68_limit_minutes)::bigint
  end as weekly_overtime_over_article_68_limit_minutes,
  case when authorized_overtime_available then authorized_overtime_minutes else null::bigint end as authorized_overtime_minutes,
  authorized_overtime_available,
  case when start_ordinary_limit_minutes is null or end_ordinary_limit_minutes is null
         or start_overtime_limit_minutes is null or end_overtime_limit_minutes is null
         or start_ordinary_limit_minutes is distinct from end_ordinary_limit_minutes
         or start_overtime_limit_minutes is distinct from end_overtime_limit_minutes
         or start_article_68_limit_minutes is distinct from end_article_68_limit_minutes
         or cardinality(workweek_timezones)>1
         or not complete or not has_schedule or not has_daily_classification then null::text[]
       else array_remove(array[
         case when daily_overtime_over_article_66_minutes>0 then 'article_66_daily_four_hour_limit'::text end,
         case when days_over_article_66_frequency>0 then 'article_66_four_days_per_week'::text end,
         case when daily_work_over_12h_minutes>0 then 'article_68_twelve_hour_daily_limit'::text end,
         case when greatest(0,effective_work_minutes-start_ordinary_limit_minutes
             - start_overtime_limit_minutes - start_article_68_limit_minutes)>0
           then 'article_68_weekly_additional_limit'::text end
       ],null::text)
  end as possible_noncompliance_flags,
  case when start_ordinary_limit_minutes is null or end_ordinary_limit_minutes is null
         or start_overtime_limit_minutes is null or end_overtime_limit_minutes is null then 'law_profile_unavailable'
       when start_ordinary_limit_minutes is distinct from end_ordinary_limit_minutes
         or start_overtime_limit_minutes is distinct from end_overtime_limit_minutes
         or start_article_68_limit_minutes is distinct from end_article_68_limit_minutes then 'crosses_statutory_change_review_required'
       when cardinality(workweek_timezones)>1 then 'multiple_workweek_timezones_review_required'
       when not complete then 'incomplete_week'
       when not has_schedule then 'schedule_snapshot_required'
       when not has_daily_classification then 'daily_schedule_time_snapshot_required'
       when daily_overtime_minutes>0 and effective_work_minutes>start_ordinary_limit_minutes then 'daily_weekly_overtime_overlap_review_required'
       else 'provisional_legal_classification'
  end as classification_status,
  labor_rule_set_ids
from limits;

revoke all on public.attendance_labor_week_totals from public,anon;
grant select on public.attendance_labor_week_totals to authenticated;

comment on function private.mexican_labor_weekly_limits(date) is
  'LFT decree 2026-05-01 weekly ordinary and Article 66/68 overtime ceilings by local work date; pre-2026 deliberately has no profile.';
comment on function private.mexican_daily_ordinary_limit(timestamptz,timestamptz,text) is
  'Returns 8/7/7.5-hour daily ordinary cap from historical scheduled time in the work timezone; null when the shift interval/timezone cannot be classified.';
comment on view public.attendance_labor_week_totals is
  'Weekly effective-time projection over immutable attendance/session snapshots. Separates schedule delta, daily/weekly overtime, legal overtime, approved overtime, limit signals and possible noncompliance flags. The legal total is withheld when daily and weekly overtime overlap without an agreed allocation. ISO Monday-Sunday grouping matches attendance_period_totals; legal interpretation remains provisional.';

commit;
