-- Corrections remain review requests only. They never rewrite attendance rows.
alter table public.attendance_adjustments
  add column employee_id uuid,
  add column evidence_event_ids uuid[] not null default '{}'::uuid[],
  add column original_values jsonb;

update public.attendance_adjustments a
set employee_id = s.employee_id,
    evidence_event_ids = coalesce((
      select array_agg(e.id order by e.sequence_no, e.id)
      from public.attendance_events e
      where e.company_id = a.company_id and e.session_id = a.session_id
    ), '{}'::uuid[]),
    original_values = jsonb_build_object(
      'session', jsonb_build_object(
        'id', s.id, 'employee_id', s.employee_id, 'branch_id', s.branch_id,
        'local_work_date', s.local_work_date, 'timezone', s.timezone, 'status', s.status,
        'started_at', s.started_at, 'ended_at', s.ended_at,
        'scheduled_start_at', s.scheduled_start_at, 'scheduled_end_at', s.scheduled_end_at,
        'assignment_id', s.assignment_id
      ),
      'events', coalesce((
        select jsonb_agg(jsonb_build_object('id', e.id, 'event_type', e.event_type,
          'occurred_at', e.occurred_at, 'sequence_no', e.sequence_no) order by e.sequence_no, e.id)
        from public.attendance_events e where e.company_id = a.company_id and e.session_id = a.session_id
      ), '[]'::jsonb),
      'breaks', coalesce((
        select jsonb_agg(jsonb_build_object('id', b.id, 'break_rule_id', b.break_rule_id,
          'started_at', b.started_at, 'ended_at', b.ended_at,
          'counts_as_work', b.counts_as_work, 'is_incomplete', b.is_incomplete) order by b.started_at, b.id)
        from public.attendance_breaks b where b.company_id = a.company_id and b.session_id = a.session_id
      ), '[]'::jsonb),
      'totals', (select to_jsonb(t) from public.attendance_session_totals t
        where t.company_id = a.company_id and t.session_id = a.session_id)
    )
from public.attendance_sessions s
where s.company_id = a.company_id and s.id = a.session_id;

alter table public.attendance_adjustments
  alter column employee_id set not null,
  alter column original_values set not null,
  add constraint attendance_adjustments_company_employee_fk
    foreign key (company_id, employee_id) references public.employees(company_id, id) on delete restrict;

create or replace function private.prepare_attendance_adjustment_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  session_row public.attendance_sessions%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'authenticated requester required' using errcode = '42501';
  end if;
  select * into session_row from public.attendance_sessions s
    where s.company_id = new.company_id and s.id = new.session_id;
  if not found then
    raise exception 'adjustment session not found' using errcode = '23503';
  end if;
  if not private.can_manage_branch(session_row.company_id, session_row.branch_id, 'attendance.adjust') then
    raise exception 'attendance adjustment scope denied' using errcode = '42501';
  end if;
  if new.reason is null or length(trim(new.reason)) < 5 then
    raise exception 'adjustment reason is required' using errcode = '22023';
  end if;
  if jsonb_typeof(new.proposed_events) is distinct from 'array' then
    raise exception 'proposed events must be an array' using errcode = '22023';
  end if;

  new.employee_id := session_row.employee_id;
  new.requested_by := (select auth.uid());
  new.created_at := clock_timestamp();
  new.status := 'pending';
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.review_note := null;
  new.evidence_event_ids := coalesce((
    select array_agg(e.id order by e.sequence_no, e.id)
    from public.attendance_events e
    where e.company_id = session_row.company_id and e.session_id = session_row.id
  ), '{}'::uuid[]);
  new.original_values := jsonb_build_object(
    'session', jsonb_build_object(
      'id', session_row.id, 'employee_id', session_row.employee_id, 'branch_id', session_row.branch_id,
      'local_work_date', session_row.local_work_date, 'timezone', session_row.timezone, 'status', session_row.status,
      'started_at', session_row.started_at, 'ended_at', session_row.ended_at,
      'scheduled_start_at', session_row.scheduled_start_at, 'scheduled_end_at', session_row.scheduled_end_at,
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
      where t.company_id = session_row.company_id and t.session_id = session_row.id)
  );
  return new;
end;
$$;
revoke all on function private.prepare_attendance_adjustment_request() from public, anon, authenticated;
create trigger attendance_adjustment_request_snapshot
  before insert on public.attendance_adjustments
  for each row execute function private.prepare_attendance_adjustment_request();

create or replace function private.guard_attendance_adjustment_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  branch_id uuid;
begin
  if tg_op = 'DELETE' then
    raise exception 'attendance adjustment history is append-only' using errcode = '42501';
  end if;
  if new.company_id is distinct from old.company_id
    or new.session_id is distinct from old.session_id
    or new.employee_id is distinct from old.employee_id
    or new.evidence_event_ids is distinct from old.evidence_event_ids
    or new.original_values is distinct from old.original_values
    or new.proposed_events is distinct from old.proposed_events
    or new.reason is distinct from old.reason
    or new.requested_by is distinct from old.requested_by
    or new.created_at is distinct from old.created_at then
    raise exception 'attendance adjustment evidence is immutable' using errcode = '42501';
  end if;
  if new.status is not distinct from old.status then
    if new.reviewed_by is distinct from old.reviewed_by
      or new.reviewed_at is distinct from old.reviewed_at
      or new.review_note is distinct from old.review_note then
      raise exception 'review fields require a status transition' using errcode = '42501';
    end if;
    return new;
  end if;
  if old.status <> 'pending' or new.status not in ('approved', 'rejected')
    or (select auth.uid()) is null
    or new.reviewed_by is distinct from (select auth.uid())
    or new.reviewed_at is null then
    raise exception 'invalid attendance adjustment transition' using errcode = '42501';
  end if;
  select s.branch_id into branch_id from public.attendance_sessions s
    where s.company_id = old.company_id and s.id = old.session_id;
  if branch_id is null or not private.can_manage_branch(old.company_id, branch_id, 'attendance.review_adjustments') then
    raise exception 'attendance adjustment review scope denied' using errcode = '42501';
  end if;
  if old.requested_by = (select auth.uid()) then
    raise exception 'requester cannot review their own adjustment' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_attendance_adjustment_request() from public, anon, authenticated;
create trigger attendance_adjustment_request_guard
  before update or delete on public.attendance_adjustments
  for each row execute function private.guard_attendance_adjustment_request();

create or replace function private.review_attendance_adjustment(
  p_adjustment_id uuid, p_approve boolean, p_review_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  item public.attendance_adjustments%rowtype;
  review_branch_id uuid;
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'review decision is required' using errcode = '22023'; end if;
  select * into item from public.attendance_adjustments a where a.id = p_adjustment_id for update;
  if not found then raise exception 'adjustment not found' using errcode = 'P0002'; end if;
  if item.requested_by = (select auth.uid()) then
    raise exception 'requester cannot review their own adjustment' using errcode = '42501';
  end if;
  if item.status <> 'pending' then raise exception 'adjustment is already resolved' using errcode = '23514'; end if;
  select s.branch_id into review_branch_id from public.attendance_sessions s
    where s.company_id = item.company_id and s.id = item.session_id;
  if review_branch_id is null or not private.can_manage_branch(item.company_id, review_branch_id, 'attendance.review_adjustments') then
    raise exception 'permission denied' using errcode = '42501';
  end if;

  -- Approval is a review-state transition only; no attendance result is applied here.
  update public.attendance_adjustments set
    status = case when p_approve then 'approved' else 'rejected' end,
    reviewed_by = (select auth.uid()), reviewed_at = clock_timestamp(),
    review_note = nullif(trim(p_review_note), '')
  where id = p_adjustment_id;
  return p_adjustment_id;
end;
$$;
revoke all on function private.review_attendance_adjustment(uuid, boolean, text) from public, anon, authenticated;
grant execute on function private.review_attendance_adjustment(uuid, boolean, text) to authenticated;

comment on column public.attendance_adjustments.employee_id is 'Employee resolved from the referenced original attendance session at request time.';
comment on column public.attendance_adjustments.evidence_event_ids is 'Immutable original attendance event IDs referenced as request evidence.';
comment on column public.attendance_adjustments.original_values is 'Server-generated immutable snapshot of the referenced session, original events, breaks, and totals at request time.';
comment on function private.review_attendance_adjustment(uuid, boolean, text) is 'Transitions request review state and writes audit via trigger; never applies proposed events to attendance.';
