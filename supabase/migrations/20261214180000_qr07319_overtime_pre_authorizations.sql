-- QR-073.19: anticipatory overtime authorization, separate from work evidence.
begin;

create table public.overtime_pre_authorizations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  branch_id uuid not null,
  employee_id uuid not null,
  local_work_date date not null,
  authorized_minutes integer not null check (authorized_minutes between 1 and 1440),
  reason text not null check (length(trim(reason)) between 3 and 500),
  status text not null default 'authorized' check (status in ('authorized','reviewed','cancelled')),
  request_id uuid not null,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  reviewed_by uuid references auth.users(id) on delete restrict,
  reviewed_at timestamptz,
  session_id uuid,
  observed_schedule_excess_minutes integer check (observed_schedule_excess_minutes is null or observed_schedule_excess_minutes >= 0),
  effective_work_minutes integer check (effective_work_minutes is null or effective_work_minutes >= 0),
  unique (company_id, id),
  unique (company_id, request_id, employee_id),
  foreign key (company_id, branch_id) references public.branches(company_id, id) on delete restrict,
  foreign key (company_id, employee_id) references public.employees(company_id, id) on delete restrict,
  foreign key (company_id, session_id) references public.attendance_sessions(company_id, id) on delete restrict,
  check ((status = 'reviewed' and reviewed_at is not null and reviewed_by is not null and session_id is not null)
    or (status <> 'reviewed' and reviewed_at is null and reviewed_by is null and session_id is null
      and observed_schedule_excess_minutes is null and effective_work_minutes is null))
);

create unique index overtime_pre_authorizations_one_active_day
  on public.overtime_pre_authorizations(company_id, employee_id, local_work_date)
  where status in ('authorized','reviewed');
create index overtime_pre_authorizations_company_date
  on public.overtime_pre_authorizations(company_id, local_work_date desc, status);

alter table public.overtime_pre_authorizations enable row level security;
revoke all on public.overtime_pre_authorizations from public, anon, authenticated, service_role;
grant select on public.overtime_pre_authorizations to authenticated;
create policy overtime_pre_authorizations_manager_read on public.overtime_pre_authorizations
  for select to authenticated using (private.has_company_permission(company_id, 'overtime.manage'));
create policy overtime_pre_authorizations_employee_read on public.overtime_pre_authorizations
  for select to authenticated using (
    exists (select 1 from public.employees e join public.company_memberships m
      on m.company_id=e.company_id and m.user_id=e.auth_user_id
      where e.company_id=overtime_pre_authorizations.company_id
        and e.id=overtime_pre_authorizations.employee_id and e.auth_user_id=(select auth.uid())
        and e.active and m.active and m.role='employee')
  );

create trigger audit_overtime_pre_authorizations
  after insert or update or delete on public.overtime_pre_authorizations
  for each row execute function private.write_audit_log();

create or replace function public.create_overtime_pre_authorizations(
  p_company_id uuid, p_request_id uuid, p_work_date date,
  p_employee_ids uuid[], p_minutes integer, p_reason text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  target_employee_id uuid;
  assignment_row public.schedule_assignments%rowtype;
  assignment_id uuid;
  assignment_count integer;
  existing_row public.overtime_pre_authorizations%rowtype;
  local_today date;
  existing_count integer;
begin
  if actor is null or not private.has_company_permission(p_company_id, 'overtime.manage') then
    raise exception 'permission denied' using errcode='42501';
  end if;
  if p_request_id is null or p_work_date is null or p_minutes not between 1 and 1440
     or length(trim(coalesce(p_reason,''))) not between 3 and 500
     or coalesce(cardinality(p_employee_ids),0) not between 1 and 50 then
    raise exception 'invalid overtime authorization' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_company_id::text || ':' || p_request_id::text, 0));
  if (select count(distinct x) from unnest(p_employee_ids) as ids(x)) <> cardinality(p_employee_ids) then
    raise exception 'duplicate employee' using errcode='22023';
  end if;

  select count(*) into existing_count from public.overtime_pre_authorizations p
    where p.company_id=p_company_id and p.request_id=p_request_id;
  if existing_count > 0 then
    if existing_count <> cardinality(p_employee_ids) or exists (
      select 1 from unnest(p_employee_ids) as ids(employee_id) where not exists (
      select 1 from public.overtime_pre_authorizations p where p.company_id=p_company_id
          and p.request_id=p_request_id and p.employee_id=ids.employee_id and p.local_work_date=p_work_date
          and p.authorized_minutes=p_minutes and p.reason=trim(p_reason))) then
      raise exception 'idempotency key reused with different payload' using errcode='23505';
    end if;
    return (select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('id',p.id,'employee_id',p.employee_id,'status',p.status)), '[]'::jsonb))
      from public.overtime_pre_authorizations p where p.company_id=p_company_id and p.request_id=p_request_id);
  end if;

  for target_employee_id in select ids.employee_id from unnest(p_employee_ids) as ids(employee_id) order by ids.employee_id loop
    if not exists (select 1 from public.employees e where e.company_id=p_company_id and e.id=target_employee_id
      and e.active and (e.hired_on is null or e.hired_on <= p_work_date)
      and (e.terminated_on is null or e.terminated_on >= p_work_date)) then
      raise exception 'employee unavailable' using errcode='42501';
    end if;
    select count(*), (array_agg(a.id order by a.starts_on desc))[1]
      into assignment_count, assignment_id
      from public.schedule_assignments a where a.company_id=p_company_id and a.employee_id=target_employee_id
        and a.starts_on <= p_work_date and (a.ends_on is null or a.ends_on >= p_work_date);
    if assignment_count <> 1 then raise exception 'effective schedule assignment unavailable or ambiguous' using errcode='23514'; end if;
    select * into assignment_row from public.schedule_assignments a
      where a.company_id=p_company_id and a.id=assignment_id for share;
    local_today := (clock_timestamp() at time zone assignment_row.timezone)::date;
    if p_work_date < local_today then
      raise exception 'work date is in the past for employee timezone' using errcode='22023';
    end if;
    if exists (select 1 from public.attendance_sessions s where s.company_id=p_company_id
      and s.employee_id=target_employee_id and (s.local_work_date=p_work_date or s.status='open')) then
      raise exception 'attendance already exists or is open' using errcode='23505';
    end if;
    insert into public.overtime_pre_authorizations(company_id,branch_id,employee_id,local_work_date,
      authorized_minutes,reason,request_id,created_by)
    values (p_company_id,assignment_row.branch_id,target_employee_id,p_work_date,p_minutes,trim(p_reason),p_request_id,actor);
  end loop;
  return (select jsonb_build_object('items', jsonb_agg(jsonb_build_object('id',p.id,'employee_id',p.employee_id,'status',p.status)))
    from public.overtime_pre_authorizations p where p.company_id=p_company_id and p.request_id=p_request_id);
end;
$$;
revoke all on function public.create_overtime_pre_authorizations(uuid,uuid,date,uuid[],integer,text) from public,anon,authenticated,service_role;
grant execute on function public.create_overtime_pre_authorizations(uuid,uuid,date,uuid[],integer,text) to authenticated;

create or replace function public.review_overtime_pre_authorization(
  p_company_id uuid, p_pre_authorization_id uuid, p_session_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  preauth public.overtime_pre_authorizations%rowtype;
  session_row public.attendance_sessions%rowtype;
  totals_row public.attendance_session_totals%rowtype;
  effective_minutes integer;
  observed_excess_minutes integer;
  authorization_id uuid;
begin
  if actor is null or not private.has_company_permission(p_company_id, 'overtime.manage') then
    raise exception 'permission denied' using errcode='42501';
  end if;
  select * into preauth from public.overtime_pre_authorizations p
    where p.company_id=p_company_id and p.id=p_pre_authorization_id for update;
  if not found then raise exception 'authorization unavailable' using errcode='P0002'; end if;
  if preauth.status='reviewed' then
    if preauth.session_id <> p_session_id then raise exception 'authorization already linked' using errcode='23505'; end if;
    return jsonb_build_object('id',preauth.id,'status',preauth.status,'session_id',preauth.session_id,
      'effective_work_minutes',preauth.effective_work_minutes,'idempotent',true);
  end if;
  if preauth.status <> 'authorized' then raise exception 'authorization is not reviewable' using errcode='23514'; end if;
  select * into session_row from public.attendance_sessions s where s.company_id=p_company_id
    and s.id=p_session_id and s.employee_id=preauth.employee_id and s.local_work_date=preauth.local_work_date
    and s.branch_id=preauth.branch_id for update;
  if not found or session_row.status='open' then raise exception 'closed matching attendance session required' using errcode='23514'; end if;
  select t.* into totals_row from public.attendance_session_totals t
    where t.company_id=p_company_id and t.session_id=p_session_id;
  if not found then raise exception 'attendance totals unavailable' using errcode='P0002'; end if;
  if totals_row.pending_review or exists (select 1 from public.attendance_breaks b
    where b.company_id=p_company_id and b.session_id=p_session_id and b.is_incomplete) then
    raise exception 'attendance review is still pending' using errcode='23514';
  end if;
  effective_minutes := totals_row.effective_work_minutes;
  observed_excess_minutes := case when totals_row.schedule_delta_minutes is null then null
    else greatest(0,totals_row.schedule_delta_minutes)::integer end;
  if exists (select 1 from public.overtime_authorizations a where a.company_id=p_company_id
    and a.session_id=p_session_id and a.status in ('pending','approved')) then
    raise exception 'an existing overtime authorization prevents duplicate review' using errcode='23505';
  end if;
  insert into public.overtime_authorizations(company_id,session_id,minutes,status,requested_by,decided_by,reason,requested_at,decided_at)
    values (p_company_id,p_session_id,preauth.authorized_minutes,'approved',actor,actor,preauth.reason,clock_timestamp(),clock_timestamp())
    returning id into authorization_id;
  update public.overtime_pre_authorizations set status='reviewed',reviewed_by=actor,reviewed_at=clock_timestamp(),
    session_id=p_session_id,effective_work_minutes=effective_minutes,
    observed_schedule_excess_minutes=observed_excess_minutes
    where company_id=p_company_id and id=preauth.id;
  return jsonb_build_object('id',preauth.id,'status','reviewed','session_id',p_session_id,
    'effective_work_minutes',effective_minutes,'overtime_authorization_id',authorization_id,'idempotent',false);
end;
$$;
revoke all on function public.review_overtime_pre_authorization(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.review_overtime_pre_authorization(uuid,uuid,uuid) to authenticated;

-- Serialize direct legacy writes and preauthorization review on the session row.
-- The review RPC checks for prior pending/approved rows; this trigger makes the
-- same invariant hold when the two paths race or a later direct approval occurs.
create or replace function private.guard_overtime_authorization_pre_authorization_conflict()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='UPDATE' and new.company_id is not distinct from old.company_id
    and new.session_id is not distinct from old.session_id and new.status is not distinct from old.status then
    return new;
  end if;
  if new.status in ('pending','approved') then
    perform s.id from public.attendance_sessions s
      where s.company_id=new.company_id and s.id=new.session_id for update;
    if exists (select 1 from public.overtime_pre_authorizations p where p.company_id=new.company_id
      and p.session_id=new.session_id and p.status='reviewed') then
      raise exception 'overtime session already has a reviewed preauthorization' using errcode='23505';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_overtime_authorization_pre_authorization_conflict() from public,anon,authenticated,service_role;
create trigger overtime_authorization_pre_authorization_guard
  before insert or update on public.overtime_authorizations
  for each row execute function private.guard_overtime_authorization_pre_authorization_conflict();

alter table public.attendance_notifications
  drop constraint attendance_notifications_source_table_check,
  add constraint attendance_notifications_source_table_check check (source_table in (
    'attendance_adjustments','attendance_disputes','attendance_dispute_statements',
    'attendance_correction_responses','attendance_correction_resolutions',
    'attendance_owner_direct_entries','attendance_owner_direct_acknowledgements','overtime_pre_authorizations')),
  drop constraint attendance_notifications_event_type_check,
  add constraint attendance_notifications_event_type_check check (event_type in (
    'request_created','request_reviewed','dispute_opened','dispute_statement_added','agreement_accepted',
    'agreement_rejected','correction_applied','proposal_superseded','owner_direct_recorded',
    'owner_direct_acknowledged','overtime_authorized','overtime_reviewed')),
  add constraint attendance_notifications_overtime_check check (
    (source_table='overtime_pre_authorizations' and event_type in ('overtime_authorized','overtime_reviewed')
      and adjustment_id is null and session_id is null)
    or source_table <> 'overtime_pre_authorizations');

create or replace function private.notify_overtime_pre_authorization()
returns trigger language plpgsql security definer set search_path = '' as $$
declare event_name text;
begin
  event_name := case when tg_op='INSERT' then 'overtime_authorized' else 'overtime_reviewed' end;
  if tg_op='INSERT' or (old.status is distinct from new.status and new.status='reviewed') then
    insert into public.attendance_notifications(recipient_user_id,company_id,branch_id,employee_id,
      adjustment_id,session_id,source_table,source_id,event_type,required_permission)
    select e.auth_user_id,new.company_id,new.branch_id,new.employee_id,null,null,
      'overtime_pre_authorizations',new.id,event_name,'employee.self'
    from public.employees e join public.company_memberships m
      on m.company_id=e.company_id and m.user_id=e.auth_user_id
    where e.company_id=new.company_id and e.id=new.employee_id and e.active
      and e.auth_user_id is not null and e.auth_user_id is distinct from coalesce(new.reviewed_by,new.created_by)
      and m.role='employee' and m.active
    on conflict (recipient_user_id,source_table,source_id,event_type) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function private.notify_overtime_pre_authorization() from public,anon,authenticated,service_role;
create trigger overtime_pre_authorization_notify after insert or update on public.overtime_pre_authorizations
  for each row execute function private.notify_overtime_pre_authorization();

comment on table public.overtime_pre_authorizations is
  'Anticipatory overtime authorization, separate from attendance evidence; linked to an existing closed session only during post-work review.';
commit;
