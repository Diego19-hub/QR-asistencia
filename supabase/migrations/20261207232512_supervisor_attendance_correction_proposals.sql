-- QR-065.8: scoped Supervisor proposals; Owner and Employee remain the only agreement parties.
-- This migration does not grant attendance.review_adjustments or enable correction application.

alter table public.attendance_adjustments
  drop constraint attendance_adjustments_proposer_party_check;
alter table public.attendance_adjustments
  add constraint attendance_adjustments_proposer_party_check
  check (proposer_party in ('employee','owner','supervisor','unsupported'));

create or replace function private.prepare_attendance_adjustment_request()
returns trigger language plpgsql security definer set search_path = '' as $$
declare session_row public.attendance_sessions%rowtype; actor uuid:=(select auth.uid());
begin
  if actor is null then raise exception 'authenticated requester required' using errcode='42501'; end if;
  select * into session_row from public.attendance_sessions s where s.company_id=new.company_id and s.id=new.session_id for update;
  if not found then raise exception 'adjustment session not found' using errcode='23503'; end if;
  if not (
    exists(select 1 from public.employees e join public.company_memberships m on m.company_id=e.company_id
      where e.company_id=session_row.company_id and e.id=session_row.employee_id and e.active and e.auth_user_id=actor
        and m.user_id=actor and m.active and m.role='employee')
    or (exists(select 1 from public.company_memberships m where m.company_id=session_row.company_id and m.user_id=actor and m.active and m.role='owner')
      and private.can_manage_branch(session_row.company_id,session_row.branch_id,'attendance.adjust'))
    or (exists(select 1 from public.company_memberships m where m.company_id=session_row.company_id and m.user_id=actor and m.active and m.role='supervisor')
      and private.can_manage_branch(session_row.company_id,session_row.branch_id,'attendance.adjust'))
  ) then raise exception 'attendance adjustment scope denied' using errcode='42501'; end if;
  if new.reason is null or length(trim(new.reason))<5 or jsonb_typeof(new.proposed_events) is distinct from 'array' then
    raise exception 'invalid attendance adjustment' using errcode='22023'; end if;
  new.employee_id:=session_row.employee_id; new.requested_by:=actor; new.created_at:=statement_timestamp(); new.status:='pending';
  new.reviewed_by:=null; new.reviewed_at:=null; new.review_note:=null;
  new.evidence_event_ids:=coalesce((select array_agg(e.id order by e.sequence_no,e.id) from public.attendance_events e
    where e.company_id=session_row.company_id and e.session_id=session_row.id),'{}'::uuid[]);
  new.evidence_captured_at:=statement_timestamp();
  new.original_values:=pg_catalog.jsonb_build_object(
    'session',pg_catalog.jsonb_build_object('id',session_row.id,'employee_id',session_row.employee_id,'branch_id',session_row.branch_id,
      'local_work_date',session_row.local_work_date,'timezone',session_row.timezone,'status',session_row.status,'started_at',session_row.started_at,
      'ended_at',session_row.ended_at,'scheduled_start_at',session_row.scheduled_start_at,'scheduled_end_at',session_row.scheduled_end_at,
      'scheduled_minutes',session_row.scheduled_minutes,'late_tolerance_minutes',session_row.late_tolerance_minutes,
      'early_departure_tolerance_minutes',session_row.early_departure_tolerance_minutes,'assignment_id',session_row.assignment_id),
    'events',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',e.id,'event_type',e.event_type,
      'occurred_at',e.occurred_at,'sequence_no',e.sequence_no) order by e.sequence_no,e.id) from public.attendance_events e
      where e.company_id=session_row.company_id and e.session_id=session_row.id),'[]'::jsonb),
    'breaks',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',b.id,'break_rule_id',b.break_rule_id,
      'started_at',b.started_at,'ended_at',b.ended_at,'counts_as_work',b.counts_as_work,'is_incomplete',b.is_incomplete)
      order by b.started_at,b.id) from public.attendance_breaks b where b.company_id=session_row.company_id and b.session_id=session_row.id),'[]'::jsonb),
    'totals',(select pg_catalog.to_jsonb(t) from public.attendance_session_totals t where t.company_id=session_row.company_id and t.session_id=session_row.id),
    'authorized_overtime',pg_catalog.jsonb_build_object('minutes',coalesce((select sum(o.minutes)::integer from public.overtime_authorizations o
      where o.company_id=session_row.company_id and o.session_id=session_row.id and o.status='approved'),0),
      'items',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',o.id,'minutes',o.minutes,'status',o.status) order by o.id)
        from public.overtime_authorizations o where o.company_id=session_row.company_id and o.session_id=session_row.id and o.status='approved'),'[]'::jsonb)));
  return new;
end $$;
revoke all on function private.prepare_attendance_adjustment_request() from public,anon,authenticated,service_role;

create or replace function private.prepare_attendance_agreement_proposal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  session_row public.attendance_sessions%rowtype;
  current_resolution public.attendance_correction_resolutions%rowtype;
  scheduled_break_rules jsonb := '[]'::jsonb;
  classification_values jsonb;
  is_employee boolean;
  is_owner boolean;
  is_supervisor boolean;
  impact jsonb;
begin
  select * into session_row from public.attendance_sessions s
    where s.company_id=new.company_id and s.id=new.session_id for update;
  if not found or session_row.status='open' then
    raise exception 'only finalized or pending-review sessions can be agreed' using errcode='23514';
  end if;
  is_employee := exists(select 1 from public.employees e join public.company_memberships m
      on m.company_id=e.company_id and m.user_id=e.auth_user_id
    where e.company_id=session_row.company_id and e.id=session_row.employee_id and e.active and e.auth_user_id=actor
      and m.active and m.role='employee');
  is_owner := exists(select 1 from public.company_memberships m where m.company_id=session_row.company_id
      and m.user_id=actor and m.active and m.role='owner')
    and private.can_manage_branch(session_row.company_id,session_row.branch_id,'attendance.adjust');
  is_supervisor := exists(select 1 from public.company_memberships m where m.company_id=session_row.company_id
      and m.user_id=actor and m.active and m.role='supervisor')
    and private.can_manage_branch(session_row.company_id,session_row.branch_id,'attendance.adjust');
  if not is_employee and not is_owner and not is_supervisor then
    raise exception 'only the employee or authorized owner can propose a correction' using errcode='42501';
  end if;
  if exists(select 1 from public.attendance_adjustments a join public.attendance_disputes d on d.adjustment_id=a.id
    where a.company_id=new.company_id and a.session_id=new.session_id) then
    raise exception 'a disputed session cannot be resolved by bilateral agreement' using errcode='42501';
  end if;
  new.proposer_party := case when is_employee then 'employee' when is_owner then 'owner' else 'supervisor' end;
  select r.* into current_resolution from public.attendance_correction_resolutions r
    where r.company_id=new.company_id and r.session_id=new.session_id order by r.resolution_version desc limit 1;
  new.based_on_resolution_id := current_resolution.id;
  new.proposal_version := coalesce((select max(a.proposal_version)+1 from public.attendance_adjustments a
    where a.company_id=new.company_id and a.session_id=new.session_id),1);
  new.proposal_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('company_id',new.company_id,'session_id',new.session_id,
      'proposal_version',new.proposal_version,'based_on_resolution_id',new.based_on_resolution_id,
      'reason',new.reason,'proposed_events',new.proposed_events)::text,'UTF8'),'sha256'),'hex');
  if current_resolution.id is not null then
    new.original_values := new.original_values || pg_catalog.jsonb_build_object(
      'source_evidence',pg_catalog.jsonb_build_object('events',new.original_values->'events','breaks',new.original_values->'breaks'),
      'events',current_resolution.effective_events,'breaks',current_resolution.effective_breaks,
      'totals',(select pg_catalog.to_jsonb(t) from public.attendance_session_totals t where t.company_id=new.company_id and t.session_id=new.session_id));
    new.evidence_event_ids := coalesce((select array_agg(e.id order by e.sequence_no,e.id) from public.attendance_events e
      where e.company_id=new.company_id and e.session_id=new.session_id),'{}'::uuid[]);
  else
    new.original_values := new.original_values || pg_catalog.jsonb_build_object(
      'source_evidence',pg_catalog.jsonb_build_object('events',new.original_values->'events','breaks',new.original_values->'breaks'));
  end if;
  -- Historical template breaks are immutable after assignment. They can
  -- classify a wholly omitted scheduled break only when no actual break row
  -- exists and the proposal contains the complete scheduled set.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'break_rule_id',sb.break_rule_id,'counts_as_work',br.counts_as_work,
      'planned_start_local',sb.planned_start_local,'planned_end_local',sb.planned_end_local,
      'planned_minutes',sb.planned_minutes) order by sb.planned_start_local,sb.id),'[]'::jsonb)
    into scheduled_break_rules
  from public.schedule_assignments a
  join public.schedule_template_days d on d.company_id=a.company_id and d.template_id=a.template_id
    and d.iso_weekday=extract(isodow from session_row.local_work_date)::smallint
  join public.schedule_template_breaks sb on sb.company_id=d.company_id and sb.template_day_id=d.id
  join public.break_rules br on br.company_id=sb.company_id and br.id=sb.break_rule_id
  where a.company_id=session_row.company_id and a.id=session_row.assignment_id;
  new.original_values := new.original_values || pg_catalog.jsonb_build_object('scheduled_break_rules',scheduled_break_rules);
  classification_values := new.original_values;
  if jsonb_array_length(coalesce(new.original_values->'breaks','[]'::jsonb))=0
    and jsonb_array_length(scheduled_break_rules)>0
    and (select count(*) from jsonb_array_elements(new.proposed_events) ev(value) where ev.value->>'event_type'='break_start')=jsonb_array_length(scheduled_break_rules) then
    classification_values := jsonb_set(new.original_values,'{breaks}',scheduled_break_rules,true);
  end if;
  impact := private.classify_attendance_adjustment_impact(classification_values,new.proposed_events,new.evidence_captured_at);
  new.impact_classification := impact->>'classification';
  new.impact_reasons := impact->'reasons';
  new.impact_rules_version := 'qr021-v1';
  new.impact_evidence := impact->'evidence';
  new.impact_classified_at := statement_timestamp();
  return new;
end $$;
revoke all on function private.prepare_attendance_agreement_proposal() from public,anon,authenticated,service_role;

create or replace function private.apply_attendance_correction_agreement(p_adjustment_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  item public.attendance_adjustments%rowtype;
  session_row public.attendance_sessions%rowtype;
  employee_accept public.attendance_correction_responses%rowtype;
  owner_accept public.attendance_correction_responses%rowtype;
  prior public.attendance_correction_resolutions%rowtype;
  resolution_id uuid;
  next_version integer;
  proposed_break jsonb;
  baseline_break jsonb;
  baseline_breaks jsonb;
  start_at timestamptz;
  break_index integer:=0;
  effective_breaks jsonb:='[]'::jsonb;
  enabled boolean;
begin
  select * into item from public.attendance_adjustments a where a.id=p_adjustment_id for update;
  if not found then return null; end if;
  select * into session_row from public.attendance_sessions s where s.company_id=item.company_id and s.id=item.session_id for update;
  select c.application_enabled into enabled from private.attendance_correction_feature_config c where c.singleton=true;
  if not coalesce(enabled,false) or item.status<>'pending'
    or item.proposer_party not in ('employee','owner','supervisor') then return null; end if;
  -- A later proposal for this session supersedes every un-applied proposal,
  -- even if both parties had already accepted an older version.
  if exists(select 1 from public.attendance_adjustments newer
    where newer.company_id=item.company_id and newer.session_id=item.session_id
      and newer.proposal_version>item.proposal_version) then return null; end if;
  -- A bilateral agreement may record a complete, interpretable timeline even if
  -- historical schedule metrics are unavailable. Keep those metrics unknown in
  -- the projection; block structural/evidence failures that prevent interpreting
  -- the proposed sequence at all.
  if item.impact_classification='indeterminada' and (
    jsonb_array_length(coalesce(item.impact_reasons,'[]'::jsonb))=0 or exists(
      select 1 from jsonb_array_elements_text(item.impact_reasons) as r(value)
      where r.value in ('evidencia_sin_fecha_de_captura_verificable','propuesta_o_evidencia_no_interpretable',
        'faltan_indicadores_laborales_historicos','limite_de_eventos_de_propuesta_excedido',
        'no_hay_evidencia_original_de_asistencia','se_eliminan_todos_los_eventos_de_asistencia',
        'formato_de_evento_propuesto_invalido','tipo_o_fecha_de_evento_propuesto_invalido','secuencia_temporal_invalida',
        'transicion_de_eventos_invalida','secuencia_sin_entrada_valida','jornada_propuesta_sin_cierre_verificable',
        'evidencia_original_sin_entrada_verificable','no_hay_regla_historica_para_descansos_propuestos',
        'regla_de_descanso_historica_incompleta','descanso_propuesto_sin_cierre','error_al_interpretar_evidencia_laboral',
        'impacto_no_determinable_con_evidencia_disponible'))
  ) then return null; end if;
  if exists(select 1 from public.attendance_disputes d
    join public.attendance_adjustments disputed on disputed.company_id=d.company_id and disputed.id=d.adjustment_id
    where d.company_id=item.company_id and disputed.session_id=item.session_id) then return null; end if;
  select r.* into prior from public.attendance_correction_resolutions r where r.company_id=item.company_id and r.session_id=item.session_id
    order by r.resolution_version desc limit 1;
  if prior.id is distinct from item.based_on_resolution_id then return null; end if;
  select r.* into employee_accept from public.attendance_correction_responses r where r.adjustment_id=item.id
    and r.proposal_version=item.proposal_version and r.party='employee' and r.decision='accepted';
  select r.* into owner_accept from public.attendance_correction_responses r where r.adjustment_id=item.id
    and r.proposal_version=item.proposal_version and r.party='owner' and r.decision='accepted';
  if employee_accept.id is null or owner_accept.id is null or employee_accept.actor_user_id=owner_accept.actor_user_id then return null; end if;
  if exists(select 1 from public.attendance_correction_responses r where r.adjustment_id=item.id
    and r.proposal_version=item.proposal_version and r.decision='rejected') then return null; end if;
  if not exists(select 1 from public.employees e join public.company_memberships m on m.company_id=e.company_id and m.user_id=e.auth_user_id
      where e.company_id=item.company_id and e.id=item.employee_id and e.active and e.auth_user_id=employee_accept.actor_user_id and m.active and m.role='employee')
    or not exists(select 1 from public.company_memberships m where m.company_id=item.company_id and m.user_id=owner_accept.actor_user_id and m.active and m.role='owner')
    or not exists(select 1 from public.company_memberships m where m.company_id=item.company_id
      and m.user_id=owner_accept.actor_user_id and m.active and m.role='owner'
      and coalesce((select o.allowed from public.membership_permission_overrides o where o.company_id=m.company_id
        and o.membership_id=m.id and o.permission_code='attendance.review_adjustments'),
        exists(select 1 from public.role_permissions rp where rp.role=m.role and rp.permission_code='attendance.review_adjustments'))) then return null; end if;
  baseline_breaks:=coalesce(item.original_values->'breaks','[]'::jsonb);
  if jsonb_array_length(baseline_breaks)=0
    and jsonb_array_length(coalesce(item.original_values->'scheduled_break_rules','[]'::jsonb))>0
    and (select count(*) from jsonb_array_elements(item.proposed_events) ev(value) where ev.value->>'event_type'='break_start')=jsonb_array_length(item.original_values->'scheduled_break_rules') then
    baseline_breaks:=item.original_values->'scheduled_break_rules';
  end if;
  for proposed_break in select value from jsonb_array_elements(item.proposed_events) loop
    if proposed_break->>'event_type'='break_start' then
      start_at:=(proposed_break->>'occurred_at')::timestamptz;
    elsif proposed_break->>'event_type'='break_end' then
      break_index:=break_index+1;
      baseline_break:=baseline_breaks->(break_index-1);
      if baseline_break is null or baseline_break->>'counts_as_work' not in ('true','false') or start_at is null then return null; end if;
      effective_breaks:=effective_breaks||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'break_rule_id',baseline_break->'break_rule_id','counts_as_work',(baseline_break->>'counts_as_work')::boolean,
        'started_at',start_at,'ended_at',(proposed_break->>'occurred_at')::timestamptz,'is_incomplete',false));
      start_at:=null;
    end if;
  end loop;
  if start_at is not null or break_index<>jsonb_array_length(baseline_breaks) then return null; end if;
  select coalesce(max(r.resolution_version),0)+1 into next_version from public.attendance_correction_resolutions r
    where r.company_id=item.company_id and r.session_id=item.session_id;
  insert into public.attendance_correction_resolutions(company_id,session_id,resolution_version,adjustment_id,
    proposal_version,proposal_hash,base_resolution_id,effective_events,effective_breaks,impact_classification,impact_reasons,
    employee_acceptance_id,owner_acceptance_id,applied_by)
  values(item.company_id,item.session_id,next_version,item.id,item.proposal_version,item.proposal_hash,item.based_on_resolution_id,
    item.proposed_events,effective_breaks,item.impact_classification,item.impact_reasons,
    employee_accept.id,owner_accept.id,(select auth.uid())) returning id into resolution_id;
  return resolution_id;
end $$;
revoke all on function private.apply_attendance_correction_agreement(uuid) from public,anon,authenticated,service_role;

create or replace function private.respond_to_attendance_correction(
  p_adjustment_id uuid,p_proposal_version integer,p_proposal_hash text,p_decision text,p_reason text,p_idempotency_key uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid:=(select auth.uid());
  item public.attendance_adjustments%rowtype;
  session_row public.attendance_sessions%rowtype;
  side text;
  existing public.attendance_correction_responses%rowtype;
  response_id uuid;
  resolution_id uuid;
begin
  if actor is null or (select auth.role())<>'authenticated' then raise exception 'authentication required' using errcode='42501'; end if;
  if p_decision not in ('accepted','rejected') or p_idempotency_key is null
    or (p_decision='rejected' and (p_reason is null or length(trim(p_reason))<5))
    or (p_decision='accepted' and p_reason is not null) then raise exception 'invalid response' using errcode='22023'; end if;
  select * into item from public.attendance_adjustments a where a.id=p_adjustment_id for update;
  if not found or item.proposal_version<>p_proposal_version or item.proposal_hash<>p_proposal_hash then
    raise exception 'proposal version is stale or unavailable' using errcode='40001'; end if;
  if item.status<>'pending' then raise exception 'legacy administrative review cannot apply a correction' using errcode='42501'; end if;
  select * into session_row from public.attendance_sessions s where s.company_id=item.company_id and s.id=item.session_id for update;
  if exists(select 1 from public.employees e join public.company_memberships m on m.company_id=e.company_id and m.user_id=e.auth_user_id
      where e.company_id=item.company_id and e.id=item.employee_id and e.active and e.auth_user_id=actor and m.active and m.role='employee') then
    side:='employee';
  elsif exists(select 1 from public.company_memberships m where m.company_id=item.company_id and m.user_id=actor and m.active and m.role='owner')
      and private.can_manage_branch(item.company_id,session_row.branch_id,'attendance.review_adjustments') then side:='owner';
  else raise exception 'only the affected employee and authorized owner may respond' using errcode='42501'; end if;
  if side=item.proposer_party then
    select * into existing from public.attendance_correction_responses r where r.adjustment_id=item.id and r.proposal_version=item.proposal_version and r.party=side;
    if existing.id is null then raise exception 'proposer acceptance record is missing' using errcode='42501'; end if;
    if existing.decision<>p_decision or existing.reason is distinct from nullif(trim(p_reason), '') then
      raise exception 'proposal creator cannot alter the original assent' using errcode='42501'; end if;
    select r.id into resolution_id from public.attendance_correction_resolutions r where r.company_id=item.company_id and r.adjustment_id=item.id;
    if resolution_id is null and existing.decision='accepted' then resolution_id:=private.apply_attendance_correction_agreement(item.id); end if;
    return pg_catalog.jsonb_build_object('responseId',existing.id,'duplicate',true,'applied',resolution_id is not null,'resolutionId',resolution_id);
  end if;
  if exists(select 1 from public.attendance_correction_responses r where r.adjustment_id=item.id
    and r.proposal_version=item.proposal_version and r.decision='rejected') then
    raise exception 'a rejected proposal requires a new version' using errcode='42501'; end if;
  select * into existing from public.attendance_correction_responses r where r.actor_user_id=actor and r.idempotency_key=p_idempotency_key;
  if existing.id is not null then
    if existing.adjustment_id<>item.id or existing.proposal_hash<>item.proposal_hash or existing.decision<>p_decision or existing.reason is distinct from nullif(trim(p_reason), '') then
      raise exception 'idempotency key reused with different response' using errcode='23505'; end if;
    select r.id into resolution_id from public.attendance_correction_resolutions r where r.company_id=item.company_id and r.adjustment_id=item.id;
    if resolution_id is null and existing.decision='accepted' then resolution_id:=private.apply_attendance_correction_agreement(item.id); end if;
    return pg_catalog.jsonb_build_object('responseId',existing.id,'duplicate',true,'applied',resolution_id is not null,'resolutionId',resolution_id);
  end if;
  select * into existing from public.attendance_correction_responses r where r.adjustment_id=item.id and r.proposal_version=item.proposal_version and r.party=side;
  if existing.id is not null then
    if existing.actor_user_id=actor and existing.proposal_hash=item.proposal_hash and existing.decision=p_decision and existing.reason is not distinct from nullif(trim(p_reason), '') then
      select r.id into resolution_id from public.attendance_correction_resolutions r where r.company_id=item.company_id and r.adjustment_id=item.id;
      if resolution_id is null and existing.decision='accepted' then resolution_id:=private.apply_attendance_correction_agreement(item.id); end if;
      return pg_catalog.jsonb_build_object('responseId',existing.id,'duplicate',true,'applied',resolution_id is not null,'resolutionId',resolution_id);
    end if;
    raise exception 'party already responded to this proposal version' using errcode='23505';
  end if;
  if exists(select 1 from public.attendance_adjustments newer
    where newer.company_id=item.company_id and newer.session_id=item.session_id
      and newer.proposal_version>item.proposal_version) then
    raise exception 'proposal version was superseded' using errcode='40001'; end if;
  if item.based_on_resolution_id is distinct from (select r.id from public.attendance_correction_resolutions r
    where r.company_id=item.company_id and r.session_id=item.session_id order by r.resolution_version desc limit 1) then
    raise exception 'proposal is based on a superseded correction' using errcode='40001'; end if;
  if exists(select 1 from public.attendance_disputes d
    join public.attendance_adjustments disputed on disputed.company_id=d.company_id and disputed.id=d.adjustment_id
    where d.company_id=item.company_id and disputed.session_id=item.session_id) then
    raise exception 'disputed correction requires independent resolution' using errcode='42501'; end if;
  insert into public.attendance_correction_responses(company_id,adjustment_id,proposal_version,proposal_hash,party,actor_user_id,decision,reason,idempotency_key)
  values(item.company_id,item.id,item.proposal_version,item.proposal_hash,side,actor,p_decision,nullif(trim(p_reason),''),p_idempotency_key)
  returning id into response_id;
  if p_decision='accepted' then resolution_id:=private.apply_attendance_correction_agreement(item.id); end if;
  return pg_catalog.jsonb_build_object('responseId',response_id,'duplicate',false,'applied',resolution_id is not null,
    'resolutionId',resolution_id,'applicationEnabled',(select c.application_enabled from private.attendance_correction_feature_config c where c.singleton=true),
    'impactClassification',item.impact_classification,
    'pendingReason',case when resolution_id is not null then null
      when item.impact_classification='indeterminada' then 'evidence_insufficient'
      when exists(select 1 from public.attendance_disputes d
        join public.attendance_adjustments disputed on disputed.company_id=d.company_id and disputed.id=d.adjustment_id
        where d.company_id=item.company_id and disputed.session_id=item.session_id) then 'disputed'
      when item.based_on_resolution_id is distinct from (select r.id from public.attendance_correction_resolutions r where r.company_id=item.company_id and r.session_id=item.session_id order by r.resolution_version desc limit 1) then 'stale_base'
      else 'feature_disabled_or_waiting_for_other_party' end);
end $$;
revoke all on function private.respond_to_attendance_correction(uuid,integer,text,text,text,uuid) from public,anon,service_role;
grant execute on function private.respond_to_attendance_correction(uuid,integer,text,text,text,uuid) to authenticated;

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
  elsif exists(select 1 from public.company_memberships m where m.company_id=p_company_id and m.user_id=actor and m.active and m.role='supervisor')
    and private.can_manage_branch(p_company_id,p_branch_id,'attendance.adjust') then
    if assignment_row.id is not null and assignment_row.branch_id<>p_branch_id then
      raise exception 'requested branch conflicts with historical schedule assignment' using errcode='42501'; end if;
    if assignment_row.id is null and employee_row.branch_id is distinct from p_branch_id then
      raise exception 'employee branch is outside supervisor scope' using errcode='42501'; end if;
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
    'correctionApplied',false,'originalEvidence','none','timezoneSource',timezone_source,'proposerParty',created.proposer_party);
end $$;
revoke all on function public.create_unrecorded_attendance_correction(uuid,uuid,uuid,date,text,jsonb,text,uuid) from public,anon,service_role;
grant execute on function public.create_unrecorded_attendance_correction(uuid,uuid,uuid,date,text,jsonb,text,uuid) to authenticated;

create or replace function public.get_supervisor_attendance_correction_branches(p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := (select auth.uid()); membership_id_value uuid; result jsonb;
begin
  if actor is null or (select auth.role()) <> 'authenticated' then raise exception 'authentication required' using errcode='42501'; end if;
  select m.id into membership_id_value from public.company_memberships m
    join public.supervisors s on s.company_id=m.company_id and s.membership_id=m.id
    where m.company_id=p_company_id and m.user_id=actor and m.active and m.role='supervisor'
      and private.has_company_permission(m.company_id,'attendance.adjust');
  if membership_id_value is null then raise exception 'active supervisor adjustment permission required' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'timezone',b.timezone) order by b.name),'[]'::jsonb)
    into result from public.supervisor_branches sb join public.branches b on b.company_id=sb.company_id and b.id=sb.branch_id
    where sb.company_id=p_company_id and sb.membership_id=membership_id_value and b.active;
  return jsonb_build_object('branches',coalesce(result,'[]'::jsonb));
end $$;
revoke all on function public.get_supervisor_attendance_correction_branches(uuid) from public,anon,service_role;
grant execute on function public.get_supervisor_attendance_correction_branches(uuid) to authenticated;

create or replace function public.list_supervisor_attendance_adjustments(
  p_company_id uuid,p_branch_ids uuid[],p_employee_id uuid default null,p_limit integer default 20,p_offset integer default 0
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := (select auth.uid()); membership_id_value uuid; result_items jsonb; total_count integer;
begin
  if actor is null or (select auth.role()) <> 'authenticated' then raise exception 'authentication required' using errcode='42501'; end if;
  if p_company_id is null or p_branch_ids is null or cardinality(p_branch_ids) not between 1 and 100
    or p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 5000 then
    raise exception 'invalid supervisor adjustment scope or page' using errcode='22023'; end if;
  select m.id into membership_id_value from public.company_memberships m join public.supervisors s
    on s.company_id=m.company_id and s.membership_id=m.id
    where m.company_id=p_company_id and m.user_id=actor and m.active and m.role='supervisor'
      and private.has_company_permission(m.company_id,'attendance.adjust');
  if membership_id_value is null or exists(
    select 1 from unnest(p_branch_ids) requested(branch_id)
    where not private.can_manage_branch(p_company_id,requested.branch_id,'attendance.adjust')
  ) then raise exception 'supervisor adjustment scope denied' using errcode='42501'; end if;
  if p_employee_id is not null and not exists(select 1 from public.employees e where e.company_id=p_company_id
    and e.id=p_employee_id and e.active and exists(select 1 from public.supervisor_branches sb
      where sb.company_id=p_company_id and sb.membership_id=membership_id_value and sb.branch_id=e.branch_id)) then
    raise exception 'employee is outside supervisor adjustment scope' using errcode='42501'; end if;
  select count(*)::integer into total_count from public.attendance_adjustments a
    join public.attendance_sessions s on s.company_id=a.company_id and s.id=a.session_id
    where a.company_id=p_company_id and s.branch_id=any(p_branch_ids)
      and (p_employee_id is null or a.employee_id=p_employee_id);
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',page.id,'employeeId',page.employee_id,'employeeNumber',page.employee_number,
    'employeeName',page.employee_name,'branchId',page.branch_id,'branchName',page.branch_name,
    'workDate',page.local_work_date,'sourceKind',page.source_kind,'status',page.status,
    'impactClassification',page.impact_classification,'proposerParty',page.proposer_party,
    'proposalVersion',page.proposal_version,'employeeDecision',page.employee_decision,
    'ownerDecision',page.owner_decision,'disputed',page.disputed,'applied',page.applied,'superseded',page.superseded,
    'createdAt',page.created_at) order by page.created_at desc,page.id desc),'[]'::jsonb)
    into result_items from (
      select a.id,a.employee_id,e.employee_number,trim(concat_ws(' ',e.first_name,e.last_name)) employee_name,
        s.branch_id,b.name branch_name,s.local_work_date,a.source_kind,a.status,a.impact_classification,a.proposer_party,
        a.proposal_version,a.created_at,
        (select r.decision from public.attendance_correction_responses r where r.adjustment_id=a.id
          and r.proposal_version=a.proposal_version and r.party='employee' order by r.created_at desc limit 1) employee_decision,
        (select r.decision from public.attendance_correction_responses r where r.adjustment_id=a.id
          and r.proposal_version=a.proposal_version and r.party='owner' order by r.created_at desc limit 1) owner_decision,
        exists(select 1 from public.attendance_disputes d where d.company_id=a.company_id and d.adjustment_id=a.id) disputed,
        exists(select 1 from public.attendance_correction_resolutions r where r.company_id=a.company_id and r.adjustment_id=a.id) applied,
        exists(select 1 from public.attendance_adjustments newer where newer.company_id=a.company_id
          and newer.session_id=a.session_id and newer.proposal_version>a.proposal_version) superseded
      from public.attendance_adjustments a
      join public.attendance_sessions s on s.company_id=a.company_id and s.id=a.session_id
      join public.employees e on e.company_id=a.company_id and e.id=a.employee_id
      join public.branches b on b.company_id=s.company_id and b.id=s.branch_id
      where a.company_id=p_company_id and s.branch_id=any(p_branch_ids)
        and (p_employee_id is null or a.employee_id=p_employee_id)
      order by a.created_at desc,a.id desc limit p_limit offset p_offset
    ) page;
  return jsonb_build_object('items',coalesce(result_items,'[]'::jsonb),'total',coalesce(total_count,0));
end $$;
revoke all on function public.list_supervisor_attendance_adjustments(uuid,uuid[],uuid,integer,integer) from public,anon,service_role;
grant execute on function public.list_supervisor_attendance_adjustments(uuid,uuid[],uuid,integer,integer) to authenticated;

comment on function public.list_supervisor_attendance_adjustments(uuid,uuid[],uuid,integer,integer) is
  'Returns minimal correction status metadata for active supervisors with attendance.adjust, revalidating branch scope on each request; never returns proposal contents or evidence.';
