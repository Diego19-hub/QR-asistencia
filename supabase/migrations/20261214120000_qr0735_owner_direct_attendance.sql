-- QR-073.5: append-only Owner capture that reuses attendance sessions/events.
begin;

insert into public.permissions(code, description)
values ('attendance.record_direct', 'Registrar directamente una jornada cumplida como Owner')
on conflict (code) do nothing;
insert into public.role_permissions(role, permission_code)
values ('owner', 'attendance.record_direct')
on conflict do nothing;

alter table public.attendance_sessions
  drop constraint attendance_sessions_origin_kind_check,
  add constraint attendance_sessions_origin_kind_check
    check (origin_kind in ('qr_scan', 'agreed_correction', 'owner_direct')),
  drop constraint attendance_sessions_correction_evidence_check,
  add constraint attendance_sessions_correction_evidence_check check (
    (origin_kind = 'qr_scan' and correction_evidence_summary is null)
    or (origin_kind = 'agreed_correction' and correction_evidence_summary is not null)
    or (origin_kind = 'owner_direct' and correction_evidence_summary is null)
  );

-- A direct event has no scanner device. The session provenance below is its source.
alter table public.attendance_events alter column device_id drop not null;

create table private.attendance_owner_direct_batches (
  company_id uuid not null references public.companies(id) on delete restrict,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  request_id uuid not null,
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  result jsonb,
  created_at timestamptz not null default statement_timestamp(),
  primary key (company_id, actor_user_id, request_id)
);
alter table private.attendance_owner_direct_batches enable row level security;
revoke all on private.attendance_owner_direct_batches from public, anon, authenticated, service_role;

create table public.attendance_owner_direct_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  session_id uuid not null,
  employee_id uuid not null,
  branch_id uuid not null,
  local_work_date date not null,
  created_by uuid not null references auth.users(id) on delete restrict,
  captured_at timestamptz not null default statement_timestamp(),
  record_version integer not null default 1 check (record_version > 0),
  record_hash text not null check (record_hash ~ '^[0-9a-f]{64}$'),
  schedule_assignment_id uuid,
  schedule_template_confirmed boolean not null default false,
  idempotency_key uuid not null,
  unique (company_id, id),
  unique (company_id, session_id),
  unique (company_id, employee_id, local_work_date),
  unique (company_id, idempotency_key),
  foreign key (company_id, session_id) references public.attendance_sessions(company_id, id) on delete restrict,
  foreign key (company_id, employee_id) references public.employees(company_id, id) on delete restrict,
  foreign key (company_id, branch_id) references public.branches(company_id, id) on delete restrict,
  foreign key (company_id, schedule_assignment_id) references public.schedule_assignments(company_id, id) on delete restrict
);
create index attendance_owner_direct_employee_date
  on public.attendance_owner_direct_entries(company_id, employee_id, local_work_date desc);
alter table public.attendance_owner_direct_entries enable row level security;
revoke all on public.attendance_owner_direct_entries from public, anon, service_role;
revoke insert, update, delete, truncate, references, trigger on public.attendance_owner_direct_entries from authenticated, service_role;
grant select on public.attendance_owner_direct_entries to authenticated;
create policy attendance_owner_direct_entries_read on public.attendance_owner_direct_entries
for select to authenticated using (
  private.can_manage_branch(company_id, branch_id, 'attendance.read')
);

-- Employees need only the exact version tuple used for the acknowledgement;
-- the append-only provenance ledger remains directly readable by authorized managers.
create function public.owner_direct_acknowledgement_statuses(p_company_id uuid, p_session_ids uuid[])
returns table(session_id uuid, record_version integer, record_hash text, captured_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select entry.session_id,entry.record_version,entry.record_hash,entry.captured_at
  from public.attendance_owner_direct_entries entry
  where entry.company_id=p_company_id
    and entry.session_id=any(p_session_ids)
    and cardinality(p_session_ids) between 1 and 500
    and (
      private.can_manage_branch(entry.company_id,entry.branch_id,'attendance.read')
      or exists (
        select 1 from public.employees employee
        join public.company_memberships membership on membership.company_id=employee.company_id
          and membership.user_id=employee.auth_user_id and membership.role='employee' and membership.active
        where employee.company_id=entry.company_id and employee.id=entry.employee_id
          and employee.auth_user_id=(select auth.uid()) and employee.active
      )
    )
$$;
revoke all on function public.owner_direct_acknowledgement_statuses(uuid,uuid[]) from public,anon,service_role;
grant execute on function public.owner_direct_acknowledgement_statuses(uuid,uuid[]) to authenticated;
comment on function public.owner_direct_acknowledgement_statuses(uuid,uuid[]) is
  'Returns only the version tuple required to display/submit Owner Direct acknowledgement; RLS keeps the full evidence ledger manager-scoped.';

create table public.attendance_owner_direct_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  session_id uuid not null,
  employee_id uuid not null,
  record_version integer not null check (record_version > 0),
  record_hash text not null check (record_hash ~ '^[0-9a-f]{64}$'),
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  acknowledged_at timestamptz not null default statement_timestamp(),
  unique (company_id, id),
  unique (company_id, session_id, record_version, actor_user_id),
  foreign key (company_id, session_id) references public.attendance_sessions(company_id, id) on delete restrict,
  foreign key (company_id, employee_id) references public.employees(company_id, id) on delete restrict
);
alter table public.attendance_owner_direct_acknowledgements enable row level security;
revoke all on public.attendance_owner_direct_acknowledgements from public, anon, service_role;
revoke insert, update, delete, truncate, references, trigger on public.attendance_owner_direct_acknowledgements from authenticated, service_role;
grant select on public.attendance_owner_direct_acknowledgements to authenticated;
create policy attendance_owner_direct_acknowledgements_read on public.attendance_owner_direct_acknowledgements
for select to authenticated using (
  private.can_manage_branch(company_id,
    (select s.branch_id from public.attendance_sessions s where s.company_id=attendance_owner_direct_acknowledgements.company_id and s.id=attendance_owner_direct_acknowledgements.session_id),
    'attendance.read')
  or actor_user_id=(select auth.uid())
);

create function private.reject_owner_direct_evidence_mutation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'owner direct attendance evidence is append-only' using errcode='55000';
end
$$;
revoke all on function private.reject_owner_direct_evidence_mutation() from public, anon, authenticated, service_role;
create trigger attendance_owner_direct_entries_append_only
before update or delete on public.attendance_owner_direct_entries
for each row execute function private.reject_owner_direct_evidence_mutation();
create trigger attendance_owner_direct_acknowledgements_append_only
before update or delete on public.attendance_owner_direct_acknowledgements
for each row execute function private.reject_owner_direct_evidence_mutation();

-- Serialize QR and direct session creation for this employee/work date. Existing
-- QR-on-QR behavior is unchanged; a direct capture conflicts with any QR session.
create function private.guard_owner_direct_session_conflict()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    new.company_id::text || ':' || new.employee_id::text || ':' || new.local_work_date::text, 0));
  if new.origin_kind='owner_direct' then
    if exists (select 1 from public.attendance_sessions s where s.company_id=new.company_id
        and s.employee_id=new.employee_id and (s.local_work_date=new.local_work_date or s.status='open')) then
      raise exception 'attendance session already exists for employee/date or remains open' using errcode='23505';
    end if;
  elsif exists (select 1 from public.attendance_sessions s where s.company_id=new.company_id
      and s.employee_id=new.employee_id and s.local_work_date=new.local_work_date and s.origin_kind='owner_direct') then
    raise exception 'owner direct attendance conflicts with this work date' using errcode='23505';
  end if;
  return new;
end
$$;
revoke all on function private.guard_owner_direct_session_conflict() from public, anon, authenticated, service_role;
create trigger attendance_owner_direct_session_conflict
before insert on public.attendance_sessions
for each row execute function private.guard_owner_direct_session_conflict();

-- device_id is NULL only for a direct session whose immutable ledger identifies
-- the authenticated Owner. QR and terminal events retain their existing checks.
create or replace function private.enforce_attendance_event_actor_source()
returns trigger language plpgsql security definer set search_path = '' as $$
declare source_type text; owner_user uuid; session_origin text; direct_actor uuid;
begin
  select d.device_type,m.user_id into source_type,owner_user
  from public.authorized_devices d
  left join public.company_memberships m on d.device_type='owner_scanner'
    and m.company_id=d.company_id and m.id=d.owner_membership_id
  where d.company_id=new.company_id and d.id=new.device_id;
  select s.origin_kind into session_origin from public.attendance_sessions s
    where s.company_id=new.company_id and s.id=new.session_id;
  if new.device_id is null then
    select x.created_by into direct_actor from public.attendance_owner_direct_entries x
      where x.company_id=new.company_id and x.session_id=new.session_id;
    if session_origin is distinct from 'owner_direct' or direct_actor is null
       or new.recorded_by is distinct from direct_actor then
      raise exception 'device-less event requires matching Owner direct evidence' using errcode='23514';
    end if;
    return new;
  end if;
  if session_origin='owner_direct' then
    raise exception 'owner direct events cannot use a scanner device' using errcode='23514';
  end if;
  if source_type='autonomous_terminal' and new.recorded_by is not null then
    raise exception 'terminal event cannot be attributed to a human user' using errcode='23514';
  end if;
  if source_type in ('supervisor','owner_scanner') and new.recorded_by is null then
    raise exception 'authenticated scanner event requires its actor' using errcode='23514';
  end if;
  if source_type='owner_scanner' and new.recorded_by is distinct from owner_user then
    raise exception 'owner scanner event actor mismatch' using errcode='23514';
  end if;
  return new;
end
$$;
revoke all on function private.enforce_attendance_event_actor_source() from public, anon, authenticated, service_role;

create or replace view public.attendance_session_totals with (security_invoker=true) as
with base as (
  select s.company_id,s.id as session_id,s.employee_id,s.branch_id,s.assignment_id,s.local_work_date,s.timezone,s.status,
    s.started_at,s.ended_at,s.scheduled_start_at,s.scheduled_end_at,s.scheduled_minutes,s.late_tolerance_minutes,
    s.early_departure_tolerance_minutes,s.origin_kind,r.id as applied_resolution_id,r.effective_events,r.effective_breaks,
    r.resolution_version,r.applied_at as resolution_applied_at,r.impact_classification as resolution_impact
  from public.attendance_sessions s
  left join lateral (select x.* from public.attendance_correction_resolutions x where x.company_id=s.company_id and x.session_id=s.id order by x.resolution_version desc limit 1) r on true
  where s.origin_kind in ('qr_scan','owner_direct') or r.id is not null
), effective as (
  select b.*,case when b.applied_resolution_id is null then b.started_at else (select min((ev.value->>'occurred_at')::timestamptz) from jsonb_array_elements(b.effective_events) ev(value) where ev.value->>'event_type'='clock_in') end effective_start,
    case when b.applied_resolution_id is null then b.ended_at else (select max((ev.value->>'occurred_at')::timestamptz) from jsonb_array_elements(b.effective_events) ev(value) where ev.value->>'event_type'='clock_out') end effective_end,
    case when b.applied_resolution_id is null then null::jsonb else b.effective_breaks end correction_breaks
  from base b
), measures as (
  select e.*,
    case when e.applied_resolution_id is not null then coalesce((
      select sum(greatest(0::numeric, extract(epoch from ((x.value->>'ended_at')::timestamptz - (x.value->>'started_at')::timestamptz))))
      from jsonb_array_elements(e.correction_breaks) x(value)),0::numeric) else coalesce(rb.all_seconds,0::numeric) end all_seconds,
    case when e.applied_resolution_id is not null then coalesce((
      select sum(greatest(0::numeric, extract(epoch from ((x.value->>'ended_at')::timestamptz - (x.value->>'started_at')::timestamptz))))
        filter(where x.value->>'counts_as_work'='false')
      from jsonb_array_elements(e.correction_breaks) x(value)),0::numeric) else coalesce(rb.non_work_seconds,0::numeric) end non_work_seconds,
    case when e.applied_resolution_id is not null then false else coalesce(rb.incomplete,false) end has_incomplete_breaks
  from effective e left join lateral (select sum(greatest(0::numeric,extract(epoch from(coalesce(br.ended_at,statement_timestamp())-br.started_at)))) all_seconds,
    sum(greatest(0::numeric,extract(epoch from(coalesce(br.ended_at,statement_timestamp())-br.started_at)))) filter(where not br.counts_as_work) non_work_seconds,
    bool_or(br.is_incomplete) incomplete from public.attendance_breaks br where br.company_id=e.company_id and br.session_id=e.session_id) rb on true
)
select m.company_id,m.session_id,m.employee_id,m.local_work_date,m.timezone,
  case when m.applied_resolution_id is not null then 'closed'::public.attendance_session_status when m.status='pending_review' then 'open'::public.attendance_session_status else m.status end status,
  m.effective_start started_at,m.effective_end ended_at,m.scheduled_minutes,
  floor(greatest(0::numeric,extract(epoch from(coalesce(m.effective_end,statement_timestamp())-m.effective_start)))/60)::integer presence_minutes,
  floor(m.non_work_seconds/60)::integer non_work_break_minutes,floor(m.all_seconds/60)::integer all_break_minutes,
  case when m.applied_resolution_id is not null then floor(greatest(0::numeric,extract(epoch from(m.effective_end-m.effective_start))-m.non_work_seconds)/60)::integer
    when m.status in ('open','pending_review') or m.has_incomplete_breaks then null
    else floor(greatest(0::numeric,extract(epoch from(m.effective_end-m.effective_start))-m.non_work_seconds)/60)::integer end effective_work_minutes,
  case when m.applied_resolution_id is not null and m.scheduled_minutes is not null then floor(greatest(0::numeric,extract(epoch from(m.effective_end-m.effective_start))-m.non_work_seconds)/60)::integer-m.scheduled_minutes
    when m.status in ('open','pending_review') or m.has_incomplete_breaks or m.scheduled_minutes is null then null
    else floor(greatest(0::numeric,extract(epoch from(m.effective_end-m.effective_start))-m.non_work_seconds)/60)::integer-m.scheduled_minutes end schedule_delta_minutes,
  case when m.scheduled_start_at is null then null else floor(greatest(0::numeric,extract(epoch from(m.effective_start-m.scheduled_start_at))-coalesce(m.late_tolerance_minutes,0)::numeric*60)/60)::integer end lateness_minutes,
  case when m.scheduled_end_at is null or m.effective_end is null then null else floor(greatest(0::numeric,extract(epoch from(m.scheduled_end_at-m.effective_end))-coalesce(m.early_departure_tolerance_minutes,0)::numeric*60)/60)::integer end early_departure_minutes,
  case when (m.applied_resolution_id is null and (m.status in ('open','pending_review') or m.has_incomplete_breaks)) or m.scheduled_minutes is null then null
    else greatest(0,floor(greatest(0::numeric,extract(epoch from(m.effective_end-m.effective_start))-m.non_work_seconds)/60)::integer-m.scheduled_minutes) end detected_overtime_minutes,
  m.scheduled_start_at,m.scheduled_end_at,m.late_tolerance_minutes,m.early_departure_tolerance_minutes,m.branch_id,m.assignment_id,
  m.has_incomplete_breaks,(m.status='pending_review' and m.applied_resolution_id is null) pending_review,
  m.applied_resolution_id,coalesce(m.effective_events,(select coalesce(jsonb_agg(jsonb_build_object('id',ev.id,'event_type',ev.event_type,'occurred_at',ev.occurred_at,'sequence_no',ev.sequence_no) order by ev.sequence_no),'[]'::jsonb) from public.attendance_events ev where ev.company_id=m.company_id and ev.session_id=m.session_id)) effective_events,
  coalesce(m.effective_breaks,(select coalesce(jsonb_agg(jsonb_build_object('id',br.id,'break_rule_id',br.break_rule_id,'counts_as_work',br.counts_as_work,'started_at',br.started_at,'ended_at',br.ended_at,'is_incomplete',br.is_incomplete) order by br.started_at,br.id),'[]'::jsonb) from public.attendance_breaks br where br.company_id=m.company_id and br.session_id=m.session_id)) effective_breaks,
  m.resolution_version,m.resolution_applied_at,m.resolution_impact,m.origin_kind
from measures m;
revoke all on public.attendance_session_totals from public, anon;
grant select on public.attendance_session_totals to authenticated;

create function public.create_owner_direct_attendance_batch(
  p_company_id uuid, p_branch_id uuid, p_request_id uuid, p_items jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid()); item jsonb; ev jsonb; events jsonb; event_count integer;
  emp record; branch_row public.branches%rowtype; assignment record; rule_row public.labor_rule_sets%rowtype;
  session_id uuid; event_id uuid; event_no integer; previous_at timestamptz; event_at timestamptz;
  work_date date; effective_timezone text; payload_hash text; stored private.attendance_owner_direct_batches%rowtype;
  result_items jsonb := '[]'::jsonb; event_state integer; event_kind public.attendance_event_type;
  scheduled_start timestamptz; scheduled_end timestamptz; scheduled_minutes integer;
  entry_tolerance smallint; early_tolerance smallint; key uuid; break_id uuid; record_digest text; direct_entry_id uuid;
begin
  if actor is null then raise exception 'authenticated Owner required' using errcode='42501'; end if;
  if p_request_id is null or jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'invalid direct attendance batch' using errcode='22023';
  end if;
  if not exists(select 1 from public.company_memberships m where m.company_id=p_company_id and m.user_id=actor
      and m.active and m.role='owner')
     or not private.has_company_permission(p_company_id,'attendance.record_direct')
     or not private.can_manage_branch(p_company_id,p_branch_id,'attendance.record_direct') then
    raise exception 'Owner direct attendance permission denied' using errcode='42501';
  end if;
  select * into branch_row from public.branches b where b.company_id=p_company_id and b.id=p_branch_id and b.active;
  if not found then raise exception 'active branch not found' using errcode='42501'; end if;
  payload_hash:=pg_catalog.encode(extensions.digest(convert_to(p_items::text,'UTF8'),'sha256'),'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_company_id::text||':'||actor::text||':'||p_request_id::text,1));
  select * into stored from private.attendance_owner_direct_batches b where b.company_id=p_company_id
    and b.actor_user_id=actor and b.request_id=p_request_id for update;
  if found then
    if stored.payload_hash<>payload_hash then raise exception 'idempotency key reused with different payload' using errcode='23505'; end if;
    return stored.result;
  end if;
  insert into private.attendance_owner_direct_batches(company_id,actor_user_id,request_id,payload_hash)
    values(p_company_id,actor,p_request_id,payload_hash);

  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) is distinct from 'object'
       or jsonb_typeof(item->'events') is distinct from 'array'
       or coalesce((item->>'ownerConfirmed')::boolean,false) is not true
       or item->>'employeeId' is null or item->>'workDate' is null
       or jsonb_typeof(item->'scheduleTemplateConfirmed') is distinct from 'boolean' then
      raise exception 'invalid or unconfirmed owner direct attendance item' using errcode='22023';
    end if;
    work_date:=(item->>'workDate')::date;
    select e.id,e.branch_id,e.active,e.hired_on,e.terminated_on into emp from public.employees e
      where e.company_id=p_company_id and e.id=(item->>'employeeId')::uuid for share;
    if not found or not emp.active or emp.branch_id is distinct from p_branch_id
       or (emp.hired_on is not null and work_date<emp.hired_on)
       or (emp.terminated_on is not null and work_date>emp.terminated_on) then
      raise exception 'employee is not active in the authorized branch on this date' using errcode='42501';
    end if;
    if exists(select 1 from public.attendance_owner_direct_entries x where x.company_id=p_company_id
      and x.employee_id=emp.id and x.local_work_date=work_date)
      or exists(select 1 from public.attendance_sessions s where s.company_id=p_company_id and s.employee_id=emp.id
      and (s.local_work_date=work_date or s.status='open')) then
      raise exception 'attendance session already exists for employee/date or remains open' using errcode='23505';
    end if;
    if exists(select 1 from jsonb_array_elements(p_items) x(value)
      where x.value->>'employeeId'=item->>'employeeId' and x.value->>'workDate'=item->>'workDate'
      and x.value is distinct from item) then
      raise exception 'duplicate employee/date within direct attendance batch' using errcode='23505';
    end if;
    events:=item->'events'; event_count:=jsonb_array_length(events);
    if event_count<2 or event_count>40 then raise exception 'invalid attendance movement count' using errcode='22023'; end if;
    event_state:=0; previous_at:=null; event_no:=0;
    for ev in select value from jsonb_array_elements(events) loop
      event_no:=event_no+1;
      if coalesce(ev->>'occurredAt','') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then
        raise exception 'attendance movement requires an explicit timezone offset' using errcode='22023';
      end if;
      event_at:=(ev->>'occurredAt')::timestamptz;
      event_kind:=(ev->>'eventType')::public.attendance_event_type;
      if event_at>statement_timestamp() or (previous_at is not null and event_at<=previous_at) then
        raise exception 'attendance movements must be past and strictly ordered' using errcode='22023';
      end if;
      if event_no=1 and event_kind<>'clock_in' then raise exception 'first movement must be clock_in' using errcode='22023'; end if;
      if event_no=event_count and event_kind<>'clock_out' then raise exception 'last movement must be clock_out' using errcode='22023'; end if;
      if event_kind='clock_in' then
        if event_state<>0 then raise exception 'invalid movement sequence' using errcode='22023'; end if; event_state:=1;
      elsif event_kind='break_start' then
        if event_state<>1 then raise exception 'invalid movement sequence' using errcode='22023'; end if; event_state:=2;
      elsif event_kind='break_end' then
        if event_state<>2 then raise exception 'invalid movement sequence' using errcode='22023'; end if; event_state:=1;
      elsif event_kind='clock_out' then
        if event_state<>1 then raise exception 'invalid movement sequence or unfinished break' using errcode='22023'; end if; event_state:=3;
      end if;
      if coalesce(ev->>'breakRuleId','')<>'' then
        if event_kind not in ('break_start','break_end') then raise exception 'break rule only applies to break movements' using errcode='22023'; end if;
        break_id:=(ev->>'breakRuleId')::uuid;
        if not exists(select 1 from public.break_rules br where br.company_id=p_company_id and br.id=break_id
          and br.effective_from<=work_date and (br.effective_to is null or br.effective_to>=work_date)) then
          raise exception 'break rule is not valid for this work date' using errcode='22023';
        end if;
      end if;
      previous_at:=event_at;
    end loop;
    if event_state<>3 then raise exception 'attendance session must end with clock_out' using errcode='22023'; end if;

    select a.id,a.timezone,
      case when a.template_id is null then a.planned_start_local else sd.start_local end as start_local,
      case when a.template_id is null then a.planned_end_local else sd.end_local end as end_local,
      case when a.template_id is null then a.planned_minutes else sd.scheduled_minutes end as day_minutes,
      coalesce(t.entry_tolerance_minutes,0) as day_entry_tolerance
    into assignment
    from public.schedule_assignments a
    left join public.schedule_templates t on t.company_id=a.company_id and t.id=a.template_id
    left join public.schedule_template_days sd on sd.company_id=a.company_id and sd.template_id=a.template_id
      and sd.iso_weekday=extract(isodow from work_date)::smallint
    where a.company_id=p_company_id and a.employee_id=emp.id and a.branch_id=p_branch_id
      and a.starts_on<=work_date and (a.ends_on is null or a.ends_on>=work_date)
    order by a.starts_on desc,a.id limit 1;
    effective_timezone:=coalesce(assignment.timezone,branch_row.timezone);
    if work_date>(statement_timestamp() at time zone effective_timezone)::date then
      raise exception 'future attendance date is not allowed' using errcode='22023';
    end if;
    if ((events->0->>'occurredAt')::timestamptz at time zone effective_timezone)::date<>work_date then
      raise exception 'work date must match local clock-in date' using errcode='22023';
    end if;
    if coalesce((item->>'scheduleTemplateConfirmed')::boolean,false) and assignment.id is null then
      raise exception 'no historical schedule is available to confirm' using errcode='22023';
    end if;
    if assignment.id is not null then
      scheduled_minutes:=assignment.day_minutes;
      scheduled_start:=case when assignment.start_local is null then null else (work_date+assignment.start_local) at time zone effective_timezone end;
      scheduled_end:=case when assignment.end_local is null then null else
        ((work_date+case when assignment.end_local<=assignment.start_local then 1 else 0 end)+assignment.end_local) at time zone effective_timezone end;
      entry_tolerance:=assignment.day_entry_tolerance;
    else
      scheduled_minutes:=null; scheduled_start:=null; scheduled_end:=null; entry_tolerance:=0;
    end if;
    select r.* into rule_row from public.labor_rule_sets r where r.company_id=p_company_id
      and r.effective_from<=work_date and (r.effective_to is null or r.effective_to>=work_date)
      order by r.effective_from desc limit 1;
    if rule_row.id is not null then
      entry_tolerance:=greatest(entry_tolerance,case when rule_row.settings->>'lateGraceMinutes' ~ '^[0-9]{1,4}$'
        then least(1440,(rule_row.settings->>'lateGraceMinutes')::integer) else 0 end)::smallint;
      early_tolerance:=case when rule_row.settings->>'earlyDepartureGraceMinutes' ~ '^[0-9]{1,4}$'
        then least(1440,(rule_row.settings->>'earlyDepartureGraceMinutes')::integer)::smallint else 0::smallint end;
    else early_tolerance:=0; end if;

    insert into public.attendance_sessions(company_id,employee_id,branch_id,assignment_id,labor_rule_set_id,
      local_work_date,timezone,scheduled_start_at,scheduled_end_at,scheduled_minutes,late_tolerance_minutes,
      early_departure_tolerance_minutes,status,origin_kind,correction_evidence_summary)
    values(p_company_id,emp.id,p_branch_id,assignment.id,rule_row.id,work_date,effective_timezone,
      scheduled_start,scheduled_end,scheduled_minutes,entry_tolerance,early_tolerance,'open','owner_direct',null)
    returning id into session_id;
    key:=md5(p_company_id::text||':'||actor::text||':'||p_request_id::text||':'||emp.id::text||':'||work_date::text)::uuid;
    record_digest:=pg_catalog.encode(extensions.digest(convert_to(item::text,'UTF8'),'sha256'),'hex');
    insert into public.attendance_owner_direct_entries(company_id,session_id,employee_id,branch_id,local_work_date,
      created_by,record_version,record_hash,schedule_assignment_id,schedule_template_confirmed,idempotency_key)
    values(p_company_id,session_id,emp.id,p_branch_id,work_date,actor,1,
      record_digest,assignment.id,
      coalesce((item->>'scheduleTemplateConfirmed')::boolean,false),key)
    returning id into direct_entry_id;
    event_no:=0;
    for ev in select value from jsonb_array_elements(events) loop
      event_no:=event_no+1; event_kind:=(ev->>'eventType')::public.attendance_event_type;
      break_id:=nullif(ev->>'breakRuleId','')::uuid;
      insert into public.attendance_events(company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,idempotency_key,metadata)
      values(p_company_id,session_id,event_kind,event_no,(ev->>'occurredAt')::timestamptz,actor,null,
        md5(p_company_id::text||':'||actor::text||':'||p_request_id::text||':'||emp.id::text||':'||work_date::text||':'||event_no::text)::uuid,
        jsonb_build_object('source_kind','owner_direct','owner_direct_entry_id',direct_entry_id)
          || case when break_id is null then '{}'::jsonb else jsonb_build_object('break_rule_id',break_id) end)
      returning id into event_id;
    end loop;
    result_items:=result_items||jsonb_build_array(jsonb_build_object('employeeId',emp.id,'workDate',work_date,
      'sessionId',session_id,'recordVersion',1,'recordHash',record_digest));
  end loop;
  stored.result:=jsonb_build_object('items',result_items,'capturedAt',statement_timestamp());
  update private.attendance_owner_direct_batches set result=stored.result where company_id=p_company_id
    and actor_user_id=actor and request_id=p_request_id;
  return stored.result;
end
$$;
revoke all on function public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb) from public, anon, service_role;
grant execute on function public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb) to authenticated;
comment on function public.create_owner_direct_attendance_batch(uuid,uuid,uuid,jsonb) is
  'Atomically records explicit Owner-confirmed actual movements as append-only owner_direct evidence; schedule snapshots inform indicators but never create movements.';

create function public.acknowledge_owner_direct_attendance(
  p_session_id uuid, p_record_version integer, p_record_hash text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid:=(select auth.uid()); entry public.attendance_owner_direct_entries%rowtype; ack public.attendance_owner_direct_acknowledgements%rowtype;
begin
  if actor is null then raise exception 'employee authentication required' using errcode='42501'; end if;
  select x.* into entry from public.attendance_owner_direct_entries x
    join public.employees e on e.company_id=x.company_id and e.id=x.employee_id
    join public.company_memberships m on m.company_id=e.company_id and m.user_id=actor and m.active and m.role='employee'
    where x.session_id=p_session_id and e.auth_user_id=actor and e.active for share of x;
  if not found then raise exception 'owner direct attendance not available to this Employee' using errcode='42501'; end if;
  if p_record_version is distinct from entry.record_version or p_record_hash is distinct from entry.record_hash then
    raise exception 'attendance record version is stale' using errcode='40001';
  end if;
  insert into public.attendance_owner_direct_acknowledgements(company_id,session_id,employee_id,record_version,record_hash,actor_user_id)
    values(entry.company_id,entry.session_id,entry.employee_id,entry.record_version,entry.record_hash,actor)
    on conflict (company_id,session_id,record_version,actor_user_id) do nothing;
  select a.* into ack from public.attendance_owner_direct_acknowledgements a where a.company_id=entry.company_id
    and a.session_id=entry.session_id and a.record_version=entry.record_version and a.actor_user_id=actor;
  if ack.record_hash<>entry.record_hash then raise exception 'attendance acknowledgement hash conflict' using errcode='40001'; end if;
  return jsonb_build_object('acknowledgementId',ack.id,'sessionId',entry.session_id,'recordVersion',entry.record_version,
    'recordHash',entry.record_hash,'acknowledgedAt',ack.acknowledged_at);
end
$$;
revoke all on function public.acknowledge_owner_direct_attendance(uuid,integer,text) from public, anon, service_role;
grant execute on function public.acknowledge_owner_direct_attendance(uuid,integer,text) to authenticated;
comment on function public.acknowledge_owner_direct_attendance(uuid,integer,text) is
  'Employee acknowledgement is append-only and bound to the exact owner_direct record version and digest.';

select pg_catalog.pg_notify('pgrst','reload schema');
commit;
