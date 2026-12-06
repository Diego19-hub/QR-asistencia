-- QR-065.2: elapsed time in an unresolved session is not finalized work.
-- Presence and break durations remain observable, but effective work, schedule
-- delta and detected overtime are unavailable until the attendance is closed
-- and every break is complete.
begin;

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
select company_id,session_id,employee_id,local_work_date,timezone,status,started_at,ended_at,scheduled_minutes,
  floor(presence_seconds/60)::integer as presence_minutes,
  floor(non_work_break_seconds/60)::integer as non_work_break_minutes,
  floor(all_break_seconds/60)::integer as all_break_minutes,
  case when status='open' or has_incomplete_breaks then null
    else floor(greatest(0::numeric,presence_seconds-non_work_break_seconds)/60)::integer end as effective_work_minutes,
  case when status='open' or has_incomplete_breaks or scheduled_minutes is null then null
    else floor(greatest(0::numeric,presence_seconds-non_work_break_seconds)/60)::integer-scheduled_minutes end as schedule_delta_minutes,
  case when scheduled_start_at is null then null
    else floor(greatest(0::numeric,extract(epoch from(started_at-scheduled_start_at))-coalesce(late_tolerance_minutes,0)::numeric*60)/60)::integer end as lateness_minutes,
  case when scheduled_end_at is null or ended_at is null then null
    else floor(greatest(0::numeric,extract(epoch from(scheduled_end_at-ended_at))-coalesce(early_departure_tolerance_minutes,0)::numeric*60)/60)::integer end as early_departure_minutes,
  case when status='open' or has_incomplete_breaks or scheduled_minutes is null then null
    else greatest(0,floor(greatest(0::numeric,presence_seconds-non_work_break_seconds)/60)::integer-scheduled_minutes) end as detected_overtime_minutes,
  scheduled_start_at,scheduled_end_at,late_tolerance_minutes,early_departure_tolerance_minutes,branch_id,assignment_id,has_incomplete_breaks
from session_seconds;

revoke all on public.attendance_session_totals from public,anon;
grant select on public.attendance_session_totals to authenticated;
commit;
