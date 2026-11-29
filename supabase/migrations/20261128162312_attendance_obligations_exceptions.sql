-- QR-027: conservative, auditable labor exceptions and obligation lookup.
-- This records operational evidence only; it does not calculate absences/payroll.
create table public.attendance_labor_exceptions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  employee_id uuid,
  branch_id uuid,
  scope text generated always as (
    case when employee_id is not null then 'employee'
         when branch_id is not null then 'branch' else 'company' end
  ) stored,
  exception_type text not null check (exception_type in (
    'vacation', 'authorized_permission', 'incapacity', 'non_working_day', 'schedule_exception'
  )),
  status text not null check (status in ('authorized', 'registered')),
  starts_on date not null,
  ends_on date not null,
  starts_at_local time,
  ends_at_local time,
  reason_code text not null check (reason_code in ('approved', 'legal_reference', 'operational', 'other')),
  reference_code text check (reference_code is null or length(trim(reference_code)) between 1 and 100),
  recorded_by uuid not null references auth.users(id) on delete restrict,
  recorded_at timestamptz not null default clock_timestamp(),
  created_at timestamptz not null default clock_timestamp(),
  unique(company_id, id),
  foreign key(company_id, employee_id) references public.employees(company_id, id) on delete restrict,
  foreign key(company_id, branch_id) references public.branches(company_id, id) on delete restrict,
  check (ends_on >= starts_on),
  check ((starts_at_local is null) = (ends_at_local is null)),
  check (starts_at_local is null or (starts_on = ends_on and starts_at_local <> ends_at_local)),
  check (starts_at_local is null or exception_type in ('authorized_permission', 'schedule_exception')),
  check ((exception_type = 'incapacity') = (status = 'registered')),
  check (exception_type <> 'non_working_day' or employee_id is null),
  check (exception_type = 'non_working_day' or employee_id is not null),
  check (exception_type not in ('authorized_permission', 'schedule_exception') or starts_at_local is null or employee_id is not null),
  check (employee_id is null or branch_id is null)
);

create index attendance_labor_exceptions_company_dates_idx
  on public.attendance_labor_exceptions(company_id, starts_on, ends_on);
create index attendance_labor_exceptions_employee_dates_idx
  on public.attendance_labor_exceptions(company_id, employee_id, starts_on, ends_on)
  where employee_id is not null;
create index attendance_labor_exceptions_branch_dates_idx
  on public.attendance_labor_exceptions(company_id, branch_id, starts_on, ends_on)
  where branch_id is not null;

alter table public.attendance_labor_exceptions enable row level security;
revoke all on public.attendance_labor_exceptions from public, anon, authenticated, service_role;
grant select on public.attendance_labor_exceptions to authenticated;
create policy attendance_labor_exceptions_read on public.attendance_labor_exceptions
  for select to authenticated
  using (
    (employee_id is not null and exists (
      select 1 from public.employees e
       where e.company_id = attendance_labor_exceptions.company_id
         and e.id = attendance_labor_exceptions.employee_id
         and e.auth_user_id = (select auth.uid())
         and e.active
    ))
    or (branch_id is not null and private.can_manage_branch(company_id, branch_id, 'attendance.read'))
    or (branch_id is null and employee_id is null and private.has_company_permission(company_id, 'company.read'))
    or (employee_id is not null and private.has_company_permission(company_id, 'employees.read') and exists (
      select 1 from public.employees e join public.schedule_assignments a
        on a.company_id=e.company_id and a.employee_id=e.id
       where e.company_id=attendance_labor_exceptions.company_id
         and e.id=attendance_labor_exceptions.employee_id
         and a.branch_id is not null
         and private.can_manage_branch(e.company_id,a.branch_id,'attendance.read')
    ))
  );
create policy attendance_labor_exceptions_no_direct_write on public.attendance_labor_exceptions
  for all to authenticated using (false) with check (false);

create or replace function private.guard_attendance_labor_exception()
returns trigger language plpgsql set search_path = '' as $$
declare lock_key text; scope_value text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'labor exception evidence is append-only' using errcode='42501';
  end if;
  scope_value := case when new.employee_id is not null then 'employee' when new.branch_id is not null then 'branch' else 'company' end;
  lock_key := new.company_id::text || ':' || scope_value || ':' ||
    coalesce(new.employee_id::text, new.branch_id::text, 'company');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(lock_key, 0));
  if exists (
    select 1 from public.attendance_labor_exceptions x
     where x.company_id=new.company_id and x.scope=scope_value
       and coalesce(x.employee_id::text,x.branch_id::text,'company') =
           coalesce(new.employee_id::text,new.branch_id::text,'company')
       and x.starts_on <= new.ends_on and new.starts_on <= x.ends_on
  ) then
    raise exception 'overlapping labor exception exists for this scope' using errcode='23P01';
  end if;
  return new;
end
$$;
revoke all on function private.guard_attendance_labor_exception() from public, anon, authenticated, service_role;
create trigger attendance_labor_exception_append_only
  before insert or update or delete on public.attendance_labor_exceptions
  for each row execute function private.guard_attendance_labor_exception();
create trigger audit_attendance_labor_exceptions after insert on public.attendance_labor_exceptions
  for each row execute function private.write_audit_log();

create or replace function public.record_attendance_labor_exception(
  p_company_id uuid,
  p_exception_type text,
  p_starts_on date,
  p_ends_on date,
  p_employee_id uuid default null,
  p_branch_id uuid default null,
  p_starts_at_local time default null,
  p_ends_at_local time default null,
  p_reason_code text default 'other',
  p_reference_code text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare actor uuid; derived_status text; emp public.employees%rowtype;
begin
  actor := (select auth.uid());
  if actor is null then raise exception 'authentication required' using errcode='42501'; end if;
  if p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on then
    raise exception 'invalid local date range' using errcode='22023';
  end if;
  if p_exception_type not in ('vacation','authorized_permission','incapacity','non_working_day','schedule_exception') then
    raise exception 'unsupported exception type' using errcode='22023';
  end if;
  if p_reason_code not in ('approved','legal_reference','operational','other') then
    raise exception 'unsupported reason code' using errcode='22023';
  end if;
  if (p_starts_at_local is null) <> (p_ends_at_local is null)
     or (p_starts_at_local is not null and (p_starts_on <> p_ends_on or p_starts_at_local = p_ends_at_local)) then
    raise exception 'partial exceptions require one date and distinct local times' using errcode='22023';
  end if;
  if p_starts_at_local is not null and p_exception_type not in ('authorized_permission','schedule_exception') then
    raise exception 'only permissions and schedule exceptions may be partial' using errcode='22023';
  end if;
  if p_exception_type='non_working_day' then
    if p_employee_id is not null then raise exception 'non-working day scope must be company or branch' using errcode='22023'; end if;
    if p_branch_id is null then
      if not private.has_company_permission(p_company_id,'company.manage') then raise exception 'company management permission required' using errcode='42501'; end if;
    elsif not private.can_manage_branch(p_company_id,p_branch_id,'schedules.manage') then
      raise exception 'schedule management permission required' using errcode='42501';
    end if;
  else
    if p_employee_id is null or p_branch_id is not null then raise exception 'employee scope is required' using errcode='22023'; end if;
    select e.* into emp from public.employees e where e.company_id=p_company_id and e.id=p_employee_id;
    if not found then raise exception 'employee not found in company' using errcode='23503'; end if;
    if emp.hired_on is not null and p_starts_on < emp.hired_on then raise exception 'exception predates known employment' using errcode='22023'; end if;
    if emp.terminated_on is not null and p_ends_on > emp.terminated_on then raise exception 'exception exceeds known employment' using errcode='22023'; end if;
    if p_exception_type='schedule_exception' then
      if not exists(select 1 from public.schedule_assignments a where a.company_id=p_company_id and a.employee_id=p_employee_id and a.starts_on<=p_starts_on and (a.ends_on is null or a.ends_on>=p_ends_on) and private.can_manage_branch(a.company_id,a.branch_id,'schedules.manage')) then raise exception 'schedule management permission required for employee assignment scope' using errcode='42501'; end if;
    elsif not private.has_company_permission(p_company_id,'employees.manage') then
      raise exception 'employee management permission required' using errcode='42501';
    end if;
  end if;
  derived_status := case when p_exception_type='incapacity' then 'registered' else 'authorized' end;
  insert into public.attendance_labor_exceptions(company_id,employee_id,branch_id,exception_type,status,starts_on,ends_on,starts_at_local,ends_at_local,reason_code,reference_code,recorded_by)
    values(p_company_id,p_employee_id,p_branch_id,p_exception_type,derived_status,p_starts_on,p_ends_on,p_starts_at_local,p_ends_at_local,p_reason_code,nullif(trim(p_reference_code),''),actor)
    returning id into actor;
  return actor;
end
$$;
revoke all on function public.record_attendance_labor_exception(uuid,text,date,date,uuid,uuid,time,time,text,text) from public, anon, service_role;
grant execute on function public.record_attendance_labor_exception(uuid,text,date,date,uuid,uuid,time,time,text,text) to authenticated;

create or replace function public.get_attendance_obligation(
  p_company_id uuid, p_employee_id uuid, p_local_work_date date
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid()); emp public.employees%rowtype;
  sess public.attendance_sessions%rowtype; assignment public.schedule_assignments%rowtype;
  day_row public.schedule_template_days%rowtype; session_count integer; assignment_count integer;
  start_at timestamptz; end_at timestamptz; exception_start timestamptz; exception_end timestamptz;
  branch uuid; zone text; status_value text; template_valid boolean; shift_start_local time;
  exception_count integer; exceptions jsonb := '[]'::jsonb; selected_exception public.attendance_labor_exceptions%rowtype;
  scheduled boolean := false; partial_covered_minutes integer; info jsonb;
begin
  if actor is null then raise exception 'authentication required' using errcode='42501'; end if;
  if p_local_work_date is null then raise exception 'local work date is required' using errcode='22023'; end if;
  select e.* into emp from public.employees e where e.company_id=p_company_id and e.id=p_employee_id;
  if not found then raise exception 'employee not found in company' using errcode='42501'; end if;
  if not (emp.auth_user_id=actor and emp.active and (emp.terminated_on is null or p_local_work_date<=emp.terminated_on)) and not (
    private.has_company_permission(p_company_id,'attendance.read') and (
      private.has_company_permission(p_company_id,'company.read') or exists (
        select 1 from public.schedule_assignments a where a.company_id=p_company_id and a.employee_id=p_employee_id and a.starts_on<=p_local_work_date and (a.ends_on is null or a.ends_on>=p_local_work_date) and private.can_manage_branch(p_company_id,a.branch_id,'attendance.read')
      ) or exists (
        select 1 from public.attendance_sessions s where s.company_id=p_company_id and s.employee_id=p_employee_id and s.local_work_date=p_local_work_date and private.can_manage_branch(p_company_id,s.branch_id,'attendance.read')
      )
    )
  ) then raise exception 'attendance read permission required for employee scope' using errcode='42501'; end if;

  select count(*)::integer into session_count from public.attendance_sessions s where s.company_id=p_company_id and s.employee_id=p_employee_id and s.local_work_date=p_local_work_date;
  select count(*)::integer into assignment_count from public.schedule_assignments a where a.company_id=p_company_id and a.employee_id=p_employee_id and a.starts_on<=p_local_work_date and (a.ends_on is null or a.ends_on>=p_local_work_date);
  if session_count=1 then select s.* into sess from public.attendance_sessions s where s.company_id=p_company_id and s.employee_id=p_employee_id and s.local_work_date=p_local_work_date; end if;
  if assignment_count=1 then select a.* into assignment from public.schedule_assignments a where a.company_id=p_company_id and a.employee_id=p_employee_id and a.starts_on<=p_local_work_date and (a.ends_on is null or a.ends_on>=p_local_work_date); end if;
  branch := case when session_count=1 then sess.branch_id when assignment_count=1 then assignment.branch_id else null end;
  zone := case when session_count=1 then sess.timezone when assignment_count=1 then assignment.timezone else null end;

  if session_count>1 or assignment_count>1 or (session_count=1 and assignment_count=1 and
      (sess.branch_id<>assignment.branch_id or (sess.assignment_id is not null and sess.assignment_id<>assignment.id))) then
    status_value := 'contradictory';
  elsif zone is not null and not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=zone) then
    status_value := 'insufficient_historical_information';
  elsif emp.hired_on is not null and p_local_work_date<emp.hired_on then
    status_value := 'outside_employment_period';
  elsif emp.terminated_on is not null and p_local_work_date>emp.terminated_on then
    status_value := 'outside_employment_period';
  elsif session_count=1 and sess.scheduled_start_at is not null and sess.scheduled_end_at is not null then
    start_at:=sess.scheduled_start_at; end_at:=sess.scheduled_end_at; scheduled:=true;
    status_value := 'obligation_confirmed';
  elsif session_count=1 then
    status_value := 'insufficient_historical_information';
  elsif assignment_count=1 and assignment.kind='fixed' and assignment.template_id is not null then
    select exists(select 1 from public.schedule_templates t where t.company_id=p_company_id and t.id=assignment.template_id and t.effective_from<=p_local_work_date and (t.effective_to is null or t.effective_to>=p_local_work_date)) into template_valid;
    select d.* into day_row from public.schedule_template_days d join public.schedule_templates t on t.company_id=d.company_id and t.id=d.template_id
     where d.company_id=p_company_id and d.template_id=assignment.template_id and d.iso_weekday=extract(isodow from p_local_work_date)::integer and t.effective_from<=p_local_work_date and (t.effective_to is null or t.effective_to>=p_local_work_date);
    if not found and template_valid then status_value := 'non_obligatory';
    elsif not found then status_value := 'insufficient_historical_information';
    elsif day_row.start_local is null or day_row.end_local is null then status_value := 'insufficient_historical_information';
    else
      start_at := (p_local_work_date + day_row.start_local) at time zone assignment.timezone;
      end_at := (p_local_work_date + day_row.end_local + case when day_row.end_local<=day_row.start_local then interval '1 day' else interval '0 day' end) at time zone assignment.timezone;
      if p_local_work_date=(clock_timestamp() at time zone assignment.timezone)::date and assignment.created_at>start_at then
        start_at:=null; end_at:=null; status_value:='insufficient_historical_information';
      else
        scheduled:=true; status_value:='obligation_confirmed';
      end if;
    end if;
  elsif assignment_count=1 and assignment.kind='fixed' and assignment.template_id is null then status_value:='insufficient_historical_information';
  elsif assignment_count=1 and assignment.kind='variable' then status_value:='insufficient_historical_information';
  else status_value:='insufficient_historical_information';
  end if;

  if assignment_count=1 and assignment.template_id is not null and day_row.id is null then
    select d.* into day_row from public.schedule_template_days d join public.schedule_templates t on t.company_id=d.company_id and t.id=d.template_id
     where d.company_id=p_company_id and d.template_id=assignment.template_id and d.iso_weekday=extract(isodow from p_local_work_date)::integer and t.effective_from<=p_local_work_date and (t.effective_to is null or t.effective_to>=p_local_work_date);
  end if;

  select count(*)::integer, coalesce(jsonb_agg(jsonb_build_object('id',x.id,'type',x.exception_type,'status',x.status,'scope',x.scope,'startsOn',x.starts_on,'endsOn',x.ends_on,'startsAtLocal',x.starts_at_local,'endsAtLocal',x.ends_at_local,'reasonCode',x.reason_code,'referenceCode',x.reference_code,'recordedAt',x.recorded_at) order by x.recorded_at), '[]'::jsonb)
    into exception_count, exceptions
    from public.attendance_labor_exceptions x
   where x.company_id=p_company_id and x.starts_on<=p_local_work_date and x.ends_on>=p_local_work_date
     and (x.employee_id=p_employee_id or (branch is not null and x.branch_id=branch) or (x.employee_id is null and x.branch_id is null));
  if exception_count>1 then status_value:='contradictory';
  elsif exception_count=1 and status_value not in ('contradictory','outside_employment_period') then
    select x.* into selected_exception from public.attendance_labor_exceptions x where x.company_id=p_company_id and x.starts_on<=p_local_work_date and x.ends_on>=p_local_work_date and (x.employee_id=p_employee_id or (branch is not null and x.branch_id=branch) or (x.employee_id is null and x.branch_id is null)) limit 1;
    if selected_exception.exception_type='incapacity' then status_value:='registered_exception';
    elsif selected_exception.starts_at_local is null and scheduled then status_value:='authorized_exception';
    elsif selected_exception.starts_at_local is null and selected_exception.exception_type='non_working_day' then status_value:='non_obligatory';
    elsif selected_exception.starts_at_local is not null and scheduled and zone is not null then
      shift_start_local := (start_at at time zone zone)::time;
      exception_start := (p_local_work_date + selected_exception.starts_at_local +
        case when (end_at at time zone zone)::date>(start_at at time zone zone)::date and selected_exception.starts_at_local<shift_start_local then interval '1 day' else interval '0 day' end) at time zone zone;
      exception_end := (p_local_work_date + selected_exception.ends_at_local +
        case when (end_at at time zone zone)::date>(start_at at time zone zone)::date and selected_exception.starts_at_local<shift_start_local then interval '1 day' else interval '0 day' end +
        case when selected_exception.ends_at_local<=selected_exception.starts_at_local then interval '1 day' else interval '0 day' end) at time zone zone;
      if exception_start < end_at and start_at < exception_end then
        partial_covered_minutes := greatest(0, floor(extract(epoch from (least(exception_end,end_at)-greatest(exception_start,start_at)))/60)::integer);
        status_value:='partial_exception';
      else status_value:='contradictory'; end if;
    elsif selected_exception.starts_at_local is not null and scheduled then status_value:='insufficient_historical_information';
    elsif selected_exception.starts_at_local is not null then status_value:='insufficient_historical_information';
    end if;
  elsif not scheduled and status_value not in ('contradictory','outside_employment_period','non_obligatory') then
    status_value:='insufficient_historical_information';
  end if;

  info:=jsonb_build_object(
    'status',status_value,'companyId',p_company_id,'employeeId',p_employee_id,'localWorkDate',p_local_work_date,
    'branchId',branch,'timezone',zone,'timezoneSource',case when zone is null then null when session_count=1 then 'attendance_snapshot' else 'schedule_assignment' end,
    'scheduled',scheduled,'scheduledStartAt',start_at,'scheduledEndAt',end_at,
    'scheduledMinutes',case when session_count=1 then sess.scheduled_minutes when day_row.scheduled_minutes is not null then day_row.scheduled_minutes when assignment_count=1 then assignment.planned_minutes else null end,
    'entryToleranceMinutes',case when session_count=1 then sess.late_tolerance_minutes when assignment_count=1 and assignment.template_id is not null then greatest(coalesce((select t.entry_tolerance_minutes from public.schedule_templates t where t.company_id=p_company_id and t.id=assignment.template_id),0),coalesce((select case when r.settings->>'lateGraceMinutes' ~ '^[0-9]{1,4}$' then least(1440,(r.settings->>'lateGraceMinutes')::integer) else 0 end from public.labor_rule_sets r where r.company_id=p_company_id and r.effective_from<=p_local_work_date and (r.effective_to is null or r.effective_to>=p_local_work_date) order by r.effective_from desc limit 1),0)) else null end,
    'plannedBreaks',case when assignment_count=1 and assignment.template_id is not null then coalesce((select jsonb_agg(jsonb_build_object('startsAtLocal',b.planned_start_local,'endsAtLocal',b.planned_end_local,'minutes',b.planned_minutes) order by b.planned_start_local) from public.schedule_template_breaks b where b.company_id=p_company_id and b.template_day_id=day_row.id),'[]'::jsonb) else '[]'::jsonb end,
    'partialCoveredMinutes',partial_covered_minutes,
    'exceptions',exceptions,'exceptionCount',exception_count,
    'warning','La ausencia de una excepción registrada no demuestra que no exista una justificación. Este resultado no calcula faltas ni nómina.'
  );
  return info;
end
$$;
revoke all on function public.get_attendance_obligation(uuid,uuid,date) from public, anon, service_role;
grant execute on function public.get_attendance_obligation(uuid,uuid,date) to authenticated;
