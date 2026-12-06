-- QR-065.5: a no-source request uses an explicitly tagged correction case,
-- never a fabricated QR event. The case is hidden from labor projections until
-- bilateral application creates its effective projection in QR-065.4's ledger.
begin;

alter table public.attendance_sessions
  add column origin_kind text not null default 'qr_scan',
  add column correction_evidence_summary text,
  add constraint attendance_sessions_origin_kind_check check (origin_kind in ('qr_scan','agreed_correction')),
  add constraint attendance_sessions_correction_evidence_check check (
    (origin_kind='qr_scan' and correction_evidence_summary is null)
    or (origin_kind='agreed_correction' and correction_evidence_summary is not null)
  );

alter table public.attendance_adjustments alter column session_id drop not null;
alter table public.attendance_adjustments add column source_kind text not null default 'recorded_session'
  check (source_kind in ('recorded_session','no_original_session'));
alter table public.attendance_adjustments drop constraint if exists attendance_adjustments_source_session_check;
alter table public.attendance_adjustments add constraint attendance_adjustments_source_session_check
  check ((source_kind='recorded_session' and session_id is not null) or source_kind='no_original_session');
alter table public.attendance_correction_resolutions add column source_kind text not null default 'recorded_session'
  check (source_kind in ('recorded_session','no_original_session'));

create or replace function private.guard_agreed_correction_case()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' then raise exception 'correction case evidence is append-only' using errcode='42501'; end if;
  if old.origin_kind='agreed_correction' and (
    new.origin_kind is distinct from old.origin_kind or new.company_id is distinct from old.company_id
    or new.employee_id is distinct from old.employee_id or new.branch_id is distinct from old.branch_id
    or new.assignment_id is distinct from old.assignment_id or new.local_work_date is distinct from old.local_work_date
    or new.timezone is distinct from old.timezone or new.correction_evidence_summary is distinct from old.correction_evidence_summary
  ) then raise exception 'correction case context is immutable' using errcode='42501'; end if;
  return new;
end $$;
revoke all on function private.guard_agreed_correction_case() from public,anon,authenticated,service_role;
create trigger agreed_correction_case_context_immutable before update or delete on public.attendance_sessions
for each row when (old.origin_kind='agreed_correction') execute function private.guard_agreed_correction_case();

create or replace function private.reject_raw_events_for_agreed_correction()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.attendance_sessions s where s.company_id=new.company_id and s.id=new.session_id and s.origin_kind='agreed_correction') then
    raise exception 'agreed correction projections do not create original scan events' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function private.reject_raw_events_for_agreed_correction() from public,anon,authenticated,service_role;
create trigger agreed_correction_no_raw_events before insert on public.attendance_events
for each row execute function private.reject_raw_events_for_agreed_correction();
create trigger agreed_correction_no_raw_breaks before insert on public.attendance_breaks
for each row execute function private.reject_raw_events_for_agreed_correction();

create or replace function private.guard_adjustment_source_kind()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.source_kind is distinct from old.source_kind then raise exception 'correction evidence source is immutable' using errcode='42501'; end if;
  if new.session_id is distinct from old.session_id then raise exception 'correction case reference is immutable' using errcode='42501'; end if;
  return new;
end $$;
revoke all on function private.guard_adjustment_source_kind() from public,anon,authenticated,service_role;
create trigger attendance_adjustment_source_kind_immutable before update on public.attendance_adjustments
for each row execute function private.guard_adjustment_source_kind();

-- A correction-projection row cannot be followed by a second QR-origin row for
-- the same work date. If ordinary evidence appeared while consent was pending,
-- the apply-time check rejects the agreement instead of merging it.
create or replace function private.reject_duplicate_qr_after_agreed_correction()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.origin_kind='qr_scan' and exists(
    select 1 from public.attendance_sessions s
    join public.attendance_correction_resolutions r on r.company_id=s.company_id and r.session_id=s.id
    where s.company_id=new.company_id and s.employee_id=new.employee_id and s.local_work_date=new.local_work_date
      and s.origin_kind='agreed_correction'
  ) then raise exception 'attendance for this work date was incorporated by an agreed correction' using errcode='23505'; end if;
  return new;
end $$;
revoke all on function private.reject_duplicate_qr_after_agreed_correction() from public,anon,authenticated,service_role;
create trigger qr_scan_rejects_corrected_work_date before insert on public.attendance_sessions
for each row execute function private.reject_duplicate_qr_after_agreed_correction();

create or replace function public.create_unrecorded_attendance_correction(
  p_company_id uuid,p_employee_id uuid,p_branch_id uuid,p_work_date date,
  p_reason text,p_proposed_events jsonb,p_evidence_summary text,p_request_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid()); employee_row public.employees%rowtype; branch_row public.branches%rowtype;
  assignment_row public.schedule_assignments%rowtype; assignment_count integer; session_id_value uuid;
  existing_case public.attendance_sessions%rowtype;
  existing public.attendance_adjustments%rowtype; created public.attendance_adjustments%rowtype;
  event_item jsonb; event_time timestamptz; first_at timestamptz; last_at timestamptz;
  expected text[] := array[]::text[]; event_types text[]; state text := 'start'; timezone_source text;
  start_local time; end_local time; scheduled_start timestamptz; scheduled_end timestamptz;
  labor_rule_id uuid; request_context jsonb; summary text;
begin
  if actor is null or (select auth.role())<>'authenticated' then raise exception 'authentication required' using errcode='42501'; end if;
  if p_company_id is null or p_employee_id is null or p_work_date is null or p_reason is null
    or length(trim(p_reason)) not between 5 and 2000 or p_request_id is null
    or jsonb_typeof(p_proposed_events) is distinct from 'array' or jsonb_array_length(p_proposed_events) not between 2 and 20
    or (p_evidence_summary is not null and length(trim(p_evidence_summary))>2000) then
    raise exception 'invalid correction request' using errcode='22023'; end if;

  select e.* into employee_row from public.employees e where e.company_id=p_company_id and e.id=p_employee_id and e.active for update;
  if not found then raise exception 'employee unavailable' using errcode='42501'; end if;
  select a.* into assignment_row from public.schedule_assignments a where a.company_id=p_company_id and a.employee_id=p_employee_id
    and a.starts_on<=p_work_date and (a.ends_on is null or a.ends_on>=p_work_date) order by a.starts_on desc limit 1;
  get diagnostics assignment_count = row_count;
  if (select count(*) from public.schedule_assignments a where a.company_id=p_company_id and a.employee_id=p_employee_id
      and a.starts_on<=p_work_date and (a.ends_on is null or a.ends_on>=p_work_date))>1 then
    raise exception 'ambiguous historical schedule assignment' using errcode='22023'; end if;

  if exists(select 1 from public.company_memberships m where m.company_id=p_company_id and m.user_id=actor and m.active and m.role='employee')
    and employee_row.auth_user_id=actor then
    if assignment_row.id is not null then p_branch_id:=assignment_row.branch_id; timezone_source:='historical_assignment';
    else p_branch_id:=employee_row.branch_id; timezone_source:='current_employee_branch_unverified_historically'; end if;
  elsif exists(select 1 from public.company_memberships m where m.company_id=p_company_id and m.user_id=actor and m.active and m.role='owner')
    and private.can_manage_branch(p_company_id,p_branch_id,'attendance.adjust') then
    if assignment_row.id is not null and assignment_row.branch_id<>p_branch_id then
      raise exception 'requested branch conflicts with historical schedule assignment' using errcode='42501'; end if;
    timezone_source:=case when assignment_row.id is null then 'branch_timezone_at_request_unverified_historically' else 'historical_assignment' end;
  else raise exception 'correction request scope denied' using errcode='42501'; end if;

  select b.* into branch_row from public.branches b where b.company_id=p_company_id and b.id=p_branch_id;
  if not found or (assignment_row.id is not null and assignment_row.timezone is null) then raise exception 'historical branch unavailable' using errcode='42501'; end if;
  if p_branch_id is null or p_branch_id<>employee_row.branch_id and assignment_row.id is null and
    not exists(select 1 from public.company_memberships m where m.company_id=p_company_id and m.user_id=actor and m.active and m.role='owner') then
    raise exception 'employee branch context unavailable' using errcode='42501'; end if;
  if not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=coalesce(assignment_row.timezone,branch_row.timezone)) then
    raise exception 'timezone unavailable' using errcode='22023'; end if;

  select array_agg(x.value->>'event_type' order by x.ordinality) into event_types
    from jsonb_array_elements(p_proposed_events) with ordinality x(value,ordinality);
  if event_types[1]<>'clock_in' or event_types[array_length(event_types,1)]<>'clock_out' then
    raise exception 'correction timeline must start with clock_in and end with clock_out' using errcode='22023'; end if;
  for event_item in select x.value from jsonb_array_elements(p_proposed_events) with ordinality x(value,ordinality) order by x.ordinality loop
    if jsonb_typeof(event_item) is distinct from 'object' or (select count(*) from jsonb_object_keys(event_item))<>2
      or not(event_item?'event_type') or not(event_item?'occurred_at') or event_item->>'event_type' not in ('clock_in','break_start','break_end','clock_out')
      or jsonb_typeof(event_item->'occurred_at') is distinct from 'string'
      or (event_item->>'occurred_at') !~ '.*(Z|[+-][0-9]{2}:[0-9]{2})$' then raise exception 'invalid correction event shape' using errcode='22023'; end if;
    begin event_time:=(event_item->>'occurred_at')::timestamptz; exception when others then raise exception 'invalid correction timestamp' using errcode='22023'; end;
    if first_at is null then first_at:=event_time; end if;
    if last_at is not null and event_time<=last_at then raise exception 'correction events must be strictly chronological' using errcode='22023'; end if;
    last_at:=event_time;
    case state
      when 'start' then if event_item->>'event_type'<>'clock_in' then raise exception 'invalid labor event sequence' using errcode='22023'; end if; state:='work';
      when 'work' then if event_item->>'event_type'='break_start' then state:='break'; elsif event_item->>'event_type'='clock_out' then state:='done'; else raise exception 'invalid labor event sequence' using errcode='22023'; end if;
      when 'break' then if event_item->>'event_type'<>'break_end' then raise exception 'invalid labor event sequence' using errcode='22023'; end if; state:='work';
      when 'done' then raise exception 'events cannot follow clock_out' using errcode='22023';
    end case;
  end loop;
  if state<>'done' or p_work_date >= (statement_timestamp() at time zone coalesce(assignment_row.timezone,branch_row.timezone))::date
    or (first_at at time zone coalesce(assignment_row.timezone,branch_row.timezone))::date<>p_work_date
    or (last_at at time zone coalesce(assignment_row.timezone,branch_row.timezone))::date>p_work_date+1
    or last_at-first_at>interval '24 hours' then raise exception 'invalid work date or shift duration' using errcode='22023'; end if;
  if exists(select 1 from public.attendance_sessions s where s.company_id=p_company_id and s.employee_id=p_employee_id
    and s.ended_at is not null and tstzrange(s.started_at,s.ended_at,'[)') && tstzrange(first_at,last_at,'[)')) then
    raise exception 'proposed work period overlaps another attendance session' using errcode='23P01'; end if;

  summary:=coalesce(nullif(trim(p_evidence_summary),''),'Sin evidencia original de escaneo; declaración sujeta a acuerdo expreso.')||case
    when timezone_source='historical_assignment' then ' Zona horaria tomada de la asignación laboral histórica.'
    else ' Zona horaria tomada de la sucursal actual; no se pudo verificar históricamente.' end;

  select * into existing from public.attendance_adjustments a where a.requested_by=actor and a.client_request_id=p_request_id;
  if found then
    if existing.source_kind<>'no_original_session' or existing.reason<>trim(p_reason) or existing.proposed_events<>p_proposed_events
      or existing.original_values->>'evidence_summary' is distinct from summary
      or not exists(select 1 from public.attendance_sessions s where s.id=existing.session_id and s.local_work_date=p_work_date and s.branch_id=p_branch_id) then
      raise exception 'request id reused with different content' using errcode='22023'; end if;
    return jsonb_build_object('id',existing.id,'sessionId',existing.session_id,'duplicate',true,'correctionApplied',exists(select 1 from public.attendance_correction_resolutions r where r.adjustment_id=existing.id));
  end if;
  if exists(select 1 from public.attendance_sessions s where s.company_id=p_company_id and s.employee_id=p_employee_id
    and s.local_work_date=p_work_date and s.origin_kind='qr_scan') then raise exception 'original attendance evidence exists for this work date' using errcode='23505'; end if;
  if exists(select 1 from public.attendance_sessions s where s.company_id=p_company_id and s.employee_id=p_employee_id and s.status='open') then
    raise exception 'employee has an operational shift that must be resolved first' using errcode='23514'; end if;
  if exists(select 1 from public.attendance_adjustments a join public.attendance_sessions s on s.company_id=a.company_id and s.id=a.session_id
    where a.company_id=p_company_id and a.employee_id=p_employee_id and a.source_kind='no_original_session'
      and s.local_work_date=p_work_date and (
        exists(select 1 from public.attendance_disputes d where d.adjustment_id=a.id)
        or (a.status='pending' and not exists(select 1 from public.attendance_correction_resolutions r where r.adjustment_id=a.id)))) then
    raise exception 'an unresolved unrecorded-day correction already exists' using errcode='23505'; end if;
  select s.* into existing_case from public.attendance_sessions s where s.company_id=p_company_id and s.employee_id=p_employee_id
    and s.local_work_date=p_work_date and s.origin_kind='agreed_correction' for update;

  start_local:=assignment_row.planned_start_local; end_local:=assignment_row.planned_end_local;
  if assignment_row.id is null then
    select id into labor_rule_id from public.labor_rule_sets where company_id=p_company_id and effective_from<=p_work_date
      and (effective_to is null or effective_to>=p_work_date) order by effective_from desc limit 1;
  end if;
  if assignment_row.id is not null then
    if assignment_row.planned_start_local is not null then scheduled_start:=(p_work_date+assignment_row.planned_start_local) at time zone assignment_row.timezone; end if;
    if assignment_row.planned_end_local is not null then scheduled_end:=((p_work_date+case when assignment_row.planned_end_local<=assignment_row.planned_start_local then 1 else 0 end)+assignment_row.planned_end_local) at time zone assignment_row.timezone; end if;
    select id into labor_rule_id from public.labor_rule_sets where company_id=p_company_id and effective_from<=p_work_date
      and (effective_to is null or effective_to>=p_work_date) order by effective_from desc limit 1;
  end if;
  if existing_case.id is not null then
    if existing_case.branch_id<>p_branch_id or existing_case.timezone<>coalesce(assignment_row.timezone,branch_row.timezone) then
      raise exception 'correction case branch or timezone context changed; historical evidence must be reviewed' using errcode='40001'; end if;
    session_id_value:=existing_case.id;
  else
    insert into public.attendance_sessions(company_id,employee_id,branch_id,assignment_id,labor_rule_set_id,local_work_date,timezone,
      scheduled_start_at,scheduled_end_at,scheduled_minutes,status,started_at,ended_at,origin_kind,correction_evidence_summary)
    values(p_company_id,p_employee_id,p_branch_id,assignment_row.id,labor_rule_id,p_work_date,coalesce(assignment_row.timezone,branch_row.timezone),
      scheduled_start,scheduled_end,assignment_row.planned_minutes,'closed',statement_timestamp(),statement_timestamp(),'agreed_correction',
      summary) returning id into session_id_value;
  end if;
  insert into public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events,client_request_id,source_kind)
    values(p_company_id,session_id_value,actor,trim(p_reason),p_proposed_events,p_request_id,'no_original_session') returning * into created;
  return jsonb_build_object('id',created.id,'sessionId',session_id_value,'status',created.status,'impactClassification',created.impact_classification,
    'proposalVersion',created.proposal_version,'proposalHash',created.proposal_hash,'createdAt',created.created_at,'duplicate',false,
    'correctionApplied',false,'originalEvidence','none','timezoneSource',timezone_source);
end $$;
revoke all on function public.create_unrecorded_attendance_correction(uuid,uuid,uuid,date,text,jsonb,text,uuid) from public,anon,service_role;
grant execute on function public.create_unrecorded_attendance_correction(uuid,uuid,uuid,date,text,jsonb,text,uuid) to authenticated;

create or replace function private.mark_no_source_agreement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.source_kind='no_original_session' or exists(select 1 from public.attendance_sessions s where s.company_id=new.company_id and s.id=new.session_id and s.origin_kind='agreed_correction') then
    if new.session_id is null or not exists(select 1 from public.attendance_sessions s where s.company_id=new.company_id and s.id=new.session_id and s.origin_kind='agreed_correction') then
      raise exception 'no-original correction requires an explicitly tagged correction case' using errcode='23514';
    end if;
    new.source_kind:='no_original_session';
    new.original_values:=jsonb_build_object('source_kind','no_original_session','original_session_exists',false,
      'events',jsonb_build_array(),'breaks',jsonb_build_array(),'employee_id',new.employee_id,
      'session',jsonb_build_object('original_session_exists',false,'branch_id',(select s.branch_id from public.attendance_sessions s where s.id=new.session_id),
        'local_work_date',(select s.local_work_date from public.attendance_sessions s where s.id=new.session_id),
        'timezone',(select s.timezone from public.attendance_sessions s where s.id=new.session_id),'origin_kind','agreed_correction_case'),
      'local_work_date',(select s.local_work_date from public.attendance_sessions s where s.id=new.session_id),
      'branch_id',(select s.branch_id from public.attendance_sessions s where s.id=new.session_id),
      'timezone',(select s.timezone from public.attendance_sessions s where s.id=new.session_id),
      'evidence_summary',(select s.correction_evidence_summary from public.attendance_sessions s where s.id=new.session_id),
      'prior_resolution_id',new.based_on_resolution_id,
      'scheduled_break_rules',coalesce(new.original_values->'scheduled_break_rules','[]'::jsonb));
    new.evidence_event_ids:='{}'::uuid[];
    new.impact_classification:='indeterminada';
    new.impact_reasons:=jsonb_build_array('jornada_declarada_sin_evidencia_original','horario_historico_no_verificable');
    new.impact_rules_version:='qr0655-v1';
    new.impact_evidence:=jsonb_build_object('originalEvidence','none','proposedEventsValidated',true);
  end if;
  return new;
end $$;
revoke all on function private.mark_no_source_agreement() from public,anon,authenticated,service_role;
create trigger zzzz_qr0655_mark_no_source_agreement before insert on public.attendance_adjustments
for each row execute function private.mark_no_source_agreement();

create or replace function private.validate_no_source_correction_resolution()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  sess public.attendance_sessions%rowtype; item public.attendance_adjustments%rowtype; employee_lock uuid;
  first_at timestamptz; last_at timestamptz; event_item jsonb; event_type_value text; state text:='start'; local_tz text;
begin
  select * into sess from public.attendance_sessions s where s.company_id=new.company_id and s.id=new.session_id for update;
  select * into item from public.attendance_adjustments a where a.company_id=new.company_id and a.id=new.adjustment_id;
  if sess.origin_kind<>'agreed_correction' then
    if item.source_kind<>'recorded_session' then raise exception 'correction source/session mismatch' using errcode='23514'; end if;
    new.source_kind:='recorded_session';
    return new;
  end if;
  if item.source_kind<>'no_original_session' or item.session_id<>sess.id then
    raise exception 'unrecorded correction source/session mismatch' using errcode='23514'; end if;
  select e.id into employee_lock from public.employees e where e.company_id=sess.company_id and e.id=sess.employee_id for update;
  if not found then raise exception 'correction employee unavailable' using errcode='23503'; end if;
  if exists(select 1 from public.attendance_sessions s where s.company_id=sess.company_id and s.employee_id=sess.employee_id
    and s.id<>sess.id and s.origin_kind='qr_scan' and s.local_work_date=sess.local_work_date) then
    raise exception 'original attendance appeared after the proposal; create a new correction request against that evidence' using errcode='40001'; end if;
  if exists(select 1 from public.attendance_sessions s where s.company_id=sess.company_id and s.employee_id=sess.employee_id
    and s.id<>sess.id and s.origin_kind='qr_scan' and s.status='open') then
    raise exception 'an operational shift is open' using errcode='23514'; end if;
  for event_item in select value from jsonb_array_elements(new.effective_events) loop
    event_type_value:=event_item->>'event_type';
    if event_type_value not in ('clock_in','break_start','break_end','clock_out') or jsonb_typeof(event_item->'occurred_at') is distinct from 'string' then
      raise exception 'invalid effective event sequence' using errcode='22023'; end if;
    if first_at is null then first_at:=(event_item->>'occurred_at')::timestamptz; end if;
    if last_at is not null and (event_item->>'occurred_at')::timestamptz<=last_at then raise exception 'effective timeline is not chronological' using errcode='22023'; end if;
    last_at:=(event_item->>'occurred_at')::timestamptz;
    case state
      when 'start' then if event_type_value<>'clock_in' then raise exception 'timeline must start with clock_in' using errcode='22023'; end if; state:='work';
      when 'work' then if event_type_value='break_start' then state:='break'; elsif event_type_value='clock_out' then state:='done'; else raise exception 'invalid effective event transition' using errcode='22023'; end if;
      when 'break' then if event_type_value<>'break_end' then raise exception 'invalid effective break transition' using errcode='22023'; end if; state:='work';
      when 'done' then raise exception 'events cannot follow clock_out' using errcode='22023';
    end case;
  end loop;
  if state<>'done' or last_at-first_at>interval '24 hours' then raise exception 'effective labor span is invalid' using errcode='22023'; end if;
  local_tz:=sess.timezone;
  if (first_at at time zone local_tz)::date<>sess.local_work_date or (last_at at time zone local_tz)::date>sess.local_work_date+1 then
    raise exception 'effective event dates do not match the work-date context' using errcode='22023'; end if;
  if exists(select 1 from public.attendance_sessions s where s.company_id=sess.company_id and s.employee_id=sess.employee_id
    and s.id<>sess.id and s.origin_kind='qr_scan' and s.ended_at is not null
    and tstzrange(s.started_at,s.ended_at,'[)') && tstzrange(first_at,last_at,'[)')) then
    raise exception 'effective timeline overlaps another labor record' using errcode='23P01'; end if;
  if exists(select 1 from public.attendance_disputes d where d.adjustment_id=item.id) then
    raise exception 'disputed correction requires independent resolution' using errcode='42501'; end if;
  new.source_kind:='no_original_session';
  return new;
end $$;
revoke all on function private.validate_no_source_correction_resolution() from public,anon,authenticated,service_role;
create trigger attendance_resolution_no_source_validation before insert on public.attendance_correction_resolutions
for each row execute function private.validate_no_source_correction_resolution();

-- Only complete source sessions and applied correction projections participate
-- in labor totals. Pending no-source proposals remain visible in the correction
-- ledger, not as attendance or absence rows.
create or replace view public.attendance_session_totals with (security_invoker=true) as
with base as (
  select s.company_id,s.id as session_id,s.employee_id,s.branch_id,s.assignment_id,s.local_work_date,s.timezone,s.status,
    s.started_at,s.ended_at,s.scheduled_start_at,s.scheduled_end_at,s.scheduled_minutes,s.late_tolerance_minutes,
    s.early_departure_tolerance_minutes,s.origin_kind,r.id as applied_resolution_id,r.effective_events,r.effective_breaks,
    r.resolution_version,r.applied_at as resolution_applied_at,r.impact_classification as resolution_impact
  from public.attendance_sessions s
  left join lateral (select x.* from public.attendance_correction_resolutions x where x.company_id=s.company_id and x.session_id=s.id order by x.resolution_version desc limit 1) r on true
  where s.origin_kind='qr_scan' or r.id is not null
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
revoke all on public.attendance_session_totals from public,anon;
grant select on public.attendance_session_totals to authenticated;

create or replace function public.attendance_export_snapshot(
  p_company_id uuid,p_from date,p_to date,p_branch_id uuid default null,p_employee_id uuid default null,
  p_employee_status text default 'all',p_status text default 'all',p_own boolean default false
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  result:=public.attendance_export_snapshot_qr0654_base(p_company_id,p_from,p_to,p_branch_id,p_employee_id,p_employee_status,p_status,p_own);
  if result->>'status'<>'complete' then return result; end if;
  select jsonb_set(result,'{sessions}',coalesce(jsonb_agg(
    jsonb_set(item.value,'{session}',item.value->'session'||jsonb_build_object(
      'applied_resolution_id',t.applied_resolution_id,'effective_events',t.effective_events,'effective_breaks',t.effective_breaks,
      'resolution_version',r.resolution_version,'resolution_applied_at',r.applied_at,
      'resolution_impact',r.impact_classification,'origin_kind',t.origin_kind
    ),true) order by t.local_work_date desc,t.session_id desc),'[]'::jsonb)) into result
  from jsonb_array_elements(result->'sessions') as item(value)
  join public.attendance_session_totals t on t.company_id=p_company_id and t.session_id=(item.value->'session'->>'session_id')::uuid
  left join public.attendance_correction_resolutions r on r.company_id=t.company_id and r.id=t.applied_resolution_id;
  return jsonb_set(result,'{limitations}',coalesce(result->'limitations','[]'::jsonb)||
    jsonb_build_array('Los movimientos originales permanecen inmutables; las correcciones aplicadas se muestran como proyección versionada. Las jornadas incorporadas por acuerdo se identifican sin evidencia original de escaneo.'));
end $$;
revoke all on function public.attendance_export_snapshot(uuid,date,date,uuid,uuid,text,text,boolean) from public,anon,service_role;
grant execute on function public.attendance_export_snapshot(uuid,date,date,uuid,uuid,text,text,boolean) to authenticated;

commit;
