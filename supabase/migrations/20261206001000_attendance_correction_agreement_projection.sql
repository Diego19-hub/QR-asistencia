-- QR-065.4: two-party, version-bound agreement and append-only labor projection.
-- Original attendance_sessions/events/breaks are never updated by this flow.
begin;

create table private.attendance_correction_feature_config (
  singleton boolean primary key default true check (singleton),
  application_enabled boolean not null default false,
  changed_at timestamptz not null default statement_timestamp()
);
insert into private.attendance_correction_feature_config(singleton, application_enabled)
values (true, false);
alter table private.attendance_correction_feature_config enable row level security;
revoke all on private.attendance_correction_feature_config from public, anon, authenticated, service_role;
comment on table private.attendance_correction_feature_config is
  'Server-only switch for applying two-party attendance correction agreements; stays false in every distributed environment by default.';

alter table public.attendance_adjustments
  add constraint attendance_adjustments_company_id_key unique(company_id,id);

create table public.attendance_correction_resolutions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  session_id uuid not null,
  resolution_version integer not null check (resolution_version > 0),
  adjustment_id uuid not null,
  proposal_version integer not null check (proposal_version > 0),
  proposal_hash text not null check (proposal_hash ~ '^[0-9a-f]{64}$'),
  base_resolution_id uuid,
  effective_events jsonb not null check (jsonb_typeof(effective_events) = 'array'),
  effective_breaks jsonb not null check (jsonb_typeof(effective_breaks) = 'array'),
  impact_classification text not null check (impact_classification in ('favorable','neutral','perjudicial','indeterminada')),
  impact_reasons jsonb not null check (jsonb_typeof(impact_reasons) = 'array'),
  employee_acceptance_id uuid not null,
  owner_acceptance_id uuid not null,
  applied_by uuid not null references auth.users(id) on delete restrict,
  applied_at timestamptz not null default statement_timestamp(),
  unique(company_id,id),
  unique(company_id, session_id, resolution_version),
  unique(company_id, adjustment_id),
  foreign key(company_id, adjustment_id) references public.attendance_adjustments(company_id, id) on delete restrict,
  foreign key(company_id, session_id) references public.attendance_sessions(company_id, id) on delete restrict,
  foreign key(company_id, base_resolution_id) references public.attendance_correction_resolutions(company_id, id) on delete restrict
);

create table public.attendance_correction_responses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  adjustment_id uuid not null,
  proposal_version integer not null check (proposal_version > 0),
  proposal_hash text not null check (proposal_hash ~ '^[0-9a-f]{64}$'),
  party text not null check (party in ('employee','owner')),
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  decision text not null check (decision in ('accepted','rejected')),
  reason text,
  idempotency_key uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  unique(adjustment_id, proposal_version, party),
  unique(actor_user_id, idempotency_key),
  unique(company_id, id),
  foreign key(company_id, adjustment_id) references public.attendance_adjustments(company_id, id) on delete restrict,
  check ((decision = 'accepted' and reason is null) or (decision = 'rejected' and length(trim(reason)) >= 5))
);

alter table public.attendance_correction_resolutions
  add constraint attendance_correction_resolutions_employee_acceptance_fk
    foreign key(company_id, employee_acceptance_id) references public.attendance_correction_responses(company_id, id) on delete restrict,
  add constraint attendance_correction_resolutions_owner_acceptance_fk
    foreign key(company_id, owner_acceptance_id) references public.attendance_correction_responses(company_id, id) on delete restrict;

alter table public.attendance_adjustments
  add column proposal_version integer,
  add column proposal_hash text,
  add column proposer_party text,
  add column based_on_resolution_id uuid;

with ranked as (
  select a.id, row_number() over (partition by a.company_id, a.session_id order by a.created_at, a.id)::integer as version,
    a.company_id, a.session_id, a.reason, a.proposed_events, a.requested_by
  from public.attendance_adjustments a
)
update public.attendance_adjustments a
set proposal_version = ranked.version,
    proposer_party = case
      when exists (select 1 from public.employees e where e.company_id=ranked.company_id and e.id=a.employee_id and e.auth_user_id=ranked.requested_by) then 'employee'
      when exists (select 1 from public.company_memberships m where m.company_id=ranked.company_id and m.user_id=ranked.requested_by and m.role='owner') then 'owner'
      else 'unsupported'
    end,
    proposal_hash = pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
      pg_catalog.jsonb_build_object('company_id', ranked.company_id, 'session_id', ranked.session_id,
        'proposal_version', ranked.version, 'reason', ranked.reason, 'proposed_events', ranked.proposed_events)::text,
      'UTF8'), 'sha256'), 'hex')
from ranked where ranked.id=a.id;

alter table public.attendance_adjustments
  alter column proposal_version set not null,
  alter column proposal_hash set not null,
  alter column proposer_party set not null,
  add constraint attendance_adjustments_proposal_hash_check check (proposal_hash ~ '^[0-9a-f]{64}$'),
  add constraint attendance_adjustments_proposer_party_check check (proposer_party in ('employee','owner','unsupported')),
  add constraint attendance_adjustments_base_resolution_fk foreign key(company_id,based_on_resolution_id)
    references public.attendance_correction_resolutions(company_id,id) on delete restrict;

create index attendance_correction_resolutions_latest on public.attendance_correction_resolutions(company_id,session_id,resolution_version desc);
create index attendance_correction_responses_adjustment on public.attendance_correction_responses(company_id,adjustment_id,proposal_version,party);
alter table public.attendance_correction_resolutions enable row level security;
alter table public.attendance_correction_responses enable row level security;
revoke all on public.attendance_correction_resolutions, public.attendance_correction_responses from public, anon, authenticated, service_role;
grant select on public.attendance_correction_resolutions, public.attendance_correction_responses to authenticated;

create policy attendance_correction_resolutions_authorized_read on public.attendance_correction_resolutions
for select to authenticated using (
  private.can_manage_branch(company_id, (select s.branch_id from public.attendance_sessions s where s.company_id=attendance_correction_resolutions.company_id and s.id=attendance_correction_resolutions.session_id), 'attendance.read')
  or exists (select 1 from public.attendance_sessions s join public.employees e on e.company_id=s.company_id and e.id=s.employee_id
    where s.company_id=attendance_correction_resolutions.company_id and s.id=attendance_correction_resolutions.session_id and e.auth_user_id=(select auth.uid()))
);
create policy attendance_correction_responses_authorized_read on public.attendance_correction_responses
for select to authenticated using (
  exists (select 1 from public.attendance_adjustments a join public.attendance_sessions s on s.company_id=a.company_id and s.id=a.session_id
    where a.company_id=attendance_correction_responses.company_id and a.id=attendance_correction_responses.adjustment_id
      and (private.can_manage_branch(a.company_id,s.branch_id,'attendance.read')
        or exists(select 1 from public.employees e where e.company_id=a.company_id and e.id=a.employee_id and e.auth_user_id=(select auth.uid()))))
);

-- QR-020's snapshot trigger originally accepted only an administrator-side
-- requester. Keep its server snapshot, but admit exactly the affected employee
-- or an Owner with adjustment permission for this branch.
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
drop policy attendance_adjustments_submit on public.attendance_adjustments;
create policy attendance_adjustments_submit on public.attendance_adjustments for insert to authenticated
with check (requested_by=(select auth.uid()) and exists(
  select 1 from public.attendance_sessions s where s.company_id=attendance_adjustments.company_id
    and s.id=attendance_adjustments.session_id
    and private.can_manage_branch(s.company_id,s.branch_id,'attendance.adjust')
));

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
  if not is_employee and not is_owner then
    raise exception 'only the employee or authorized owner can propose a correction' using errcode='42501';
  end if;
  if exists(select 1 from public.attendance_adjustments a join public.attendance_disputes d on d.adjustment_id=a.id
    where a.company_id=new.company_id and a.session_id=new.session_id) then
    raise exception 'a disputed session cannot be resolved by bilateral agreement' using errcode='42501';
  end if;
  new.proposer_party := case when is_employee then 'employee' else 'owner' end;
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
create trigger zzz_attendance_agreement_proposal_snapshot before insert on public.attendance_adjustments
for each row execute function private.prepare_attendance_agreement_proposal();

create or replace function private.guard_attendance_correction_proposal_version()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op='DELETE' or new.proposal_version is distinct from old.proposal_version
    or new.proposal_hash is distinct from old.proposal_hash or new.proposer_party is distinct from old.proposer_party
    or new.based_on_resolution_id is distinct from old.based_on_resolution_id then
    raise exception 'correction proposal versions are immutable' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function private.guard_attendance_correction_proposal_version() from public,anon,authenticated,service_role;
create trigger attendance_correction_proposal_version_guard before update or delete on public.attendance_adjustments
for each row execute function private.guard_attendance_correction_proposal_version();

create or replace function private.guard_correction_ledger_append_only()
returns trigger language plpgsql security definer set search_path = '' as $$
begin raise exception 'correction agreement ledger is append-only' using errcode='42501'; end $$;
revoke all on function private.guard_correction_ledger_append_only() from public,anon,authenticated,service_role;
create trigger attendance_correction_resolutions_append_only before update or delete on public.attendance_correction_resolutions
for each row execute function private.guard_correction_ledger_append_only();
create trigger attendance_correction_responses_append_only before update or delete on public.attendance_correction_responses
for each row execute function private.guard_correction_ledger_append_only();

create or replace function private.audit_correction_agreement_ledger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_argv[0]='ATTENDANCE_CORRECTION_RESPONSE' then
    insert into public.audit_log(company_id,actor_user_id,action,entity_table,entity_id,after_data)
    values(new.company_id,(select auth.uid()),tg_argv[0],tg_table_name,new.id,
      pg_catalog.jsonb_build_object('adjustment_id',new.adjustment_id,'proposal_version',new.proposal_version,
        'proposal_hash',new.proposal_hash,'party',new.party,'decision',new.decision,'reason',new.reason));
  else
    insert into public.audit_log(company_id,actor_user_id,action,entity_table,entity_id,after_data)
    values(new.company_id,(select auth.uid()),tg_argv[0],tg_table_name,new.id,
      pg_catalog.jsonb_build_object('session_id',new.session_id,'adjustment_id',new.adjustment_id,
        'resolution_version',new.resolution_version,'proposal_version',new.proposal_version,
        'proposal_hash',new.proposal_hash,'base_resolution_id',new.base_resolution_id,
        'impact_classification',new.impact_classification));
  end if;
  return new;
end $$;
revoke all on function private.audit_correction_agreement_ledger() from public,anon,authenticated,service_role;
create trigger attendance_correction_response_audit after insert on public.attendance_correction_responses
for each row execute function private.audit_correction_agreement_ledger('ATTENDANCE_CORRECTION_RESPONSE');
create trigger attendance_correction_resolution_audit after insert on public.attendance_correction_resolutions
for each row execute function private.audit_correction_agreement_ledger('ATTENDANCE_CORRECTION_APPLIED');

-- Serialize dispute creation with agreement application on the same session.
-- The existing snapshot trigger runs first and authorizes/derives company and
-- branch; this later trigger locks only that verified session row.
create or replace function private.lock_disputed_attendance_session()
returns trigger language plpgsql security definer set search_path = '' as $$
declare locked_session_id uuid;
begin
  select s.id into locked_session_id from public.attendance_adjustments a
    join public.attendance_sessions s on s.company_id=a.company_id and s.id=a.session_id
    where a.company_id=new.company_id and a.id=new.adjustment_id for update of s;
  if locked_session_id is null then raise exception 'dispute session unavailable' using errcode='23503'; end if;
  return new;
end $$;
revoke all on function private.lock_disputed_attendance_session() from public,anon,authenticated,service_role;
create trigger zzz_attendance_dispute_session_lock before insert on public.attendance_disputes
for each row execute function private.lock_disputed_attendance_session();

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
    or item.proposer_party not in ('employee','owner') then return null; end if;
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
  if item.proposer_party not in ('employee','owner') then raise exception 'proposal has no eligible party' using errcode='42501'; end if;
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

create or replace function private.seed_proposer_acceptance()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.proposer_party in ('employee','owner') then
    insert into public.attendance_correction_responses(company_id,adjustment_id,proposal_version,proposal_hash,party,actor_user_id,decision,reason,idempotency_key)
    values(new.company_id,new.id,new.proposal_version,new.proposal_hash,new.proposer_party,new.requested_by,'accepted',null,new.id);
  end if;
  return new;
end $$;
revoke all on function private.seed_proposer_acceptance() from public,anon,authenticated,service_role;
create trigger attendance_adjustment_seed_proposer_acceptance after insert on public.attendance_adjustments
for each row execute function private.seed_proposer_acceptance();

create or replace function public.respond_to_attendance_correction(
  p_adjustment_id uuid,p_proposal_version integer,p_proposal_hash text,p_decision text,p_reason text,p_idempotency_key uuid
) returns jsonb language sql security definer set search_path = '' as $$
  select private.respond_to_attendance_correction(p_adjustment_id,p_proposal_version,p_proposal_hash,p_decision,p_reason,p_idempotency_key)
$$;
revoke all on function public.respond_to_attendance_correction(uuid,integer,text,text,text,uuid) from public,anon,service_role;
grant execute on function public.respond_to_attendance_correction(uuid,integer,text,text,text,uuid) to authenticated;

create or replace function public.list_my_attendance_adjustments(
  p_company_id uuid default null,p_limit integer default 20,p_offset integer default 0
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid:=(select auth.uid()); result_items jsonb; total_count integer;
begin
  if actor is null or (select auth.role())<>'authenticated' then raise exception 'authenticated employee required' using errcode='42501'; end if;
  if p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 5000 then
    raise exception 'adjustment page is invalid' using errcode='22023'; end if;
  select count(*)::integer into total_count from public.attendance_adjustments a
    join public.employees e on e.company_id=a.company_id and e.id=a.employee_id
    join public.company_memberships m on m.company_id=e.company_id and m.user_id=actor and m.role='employee' and m.active
    where e.auth_user_id=actor and e.active and (p_company_id is null or a.company_id=p_company_id);
  select coalesce(jsonb_agg(
    jsonb_set(jsonb_set(public.get_attendance_dispute(page.id),'{review}',
      jsonb_build_object('status',page.status,'reviewedAt',page.reviewed_at,'reviewNote',page.review_note),true),
      '{agreement}',jsonb_build_object('proposalVersion',page.proposal_version,'proposalHash',page.proposal_hash,
        'proposerParty',page.proposer_party,'basedOnResolutionId',page.based_on_resolution_id,
        'responses',coalesce((select jsonb_agg(jsonb_build_object('party',r.party,'decision',r.decision,'reason',r.reason,'createdAt',r.created_at) order by r.created_at,r.id)
          from public.attendance_correction_responses r where r.company_id=page.company_id and r.adjustment_id=page.id),'[]'::jsonb),
        'resolution',(select jsonb_build_object('id',x.id,'version',x.resolution_version,'appliedAt',x.applied_at,'impact',x.impact_classification)
          from public.attendance_correction_resolutions x where x.company_id=page.company_id and x.adjustment_id=page.id)),true)
    order by page.created_at desc,page.id desc),'[]'::jsonb) into result_items
  from (
    select a.id,a.company_id,a.status,a.reviewed_at,a.review_note,a.created_at,a.proposal_version,a.proposal_hash,a.proposer_party,a.based_on_resolution_id
    from public.attendance_adjustments a join public.employees e on e.company_id=a.company_id and e.id=a.employee_id
    join public.company_memberships m on m.company_id=e.company_id and m.user_id=actor and m.role='employee' and m.active
    where e.auth_user_id=actor and e.active and (p_company_id is null or a.company_id=p_company_id)
    order by a.created_at desc,a.id desc limit p_limit offset p_offset
  ) page;
  return jsonb_build_object('items',result_items,'total',total_count,'limit',p_limit,'offset',p_offset,'hasMore',p_offset+p_limit<total_count);
end $$;
revoke all on function public.list_my_attendance_adjustments(uuid,integer,integer) from public,anon,service_role;
grant execute on function public.list_my_attendance_adjustments(uuid,integer,integer) to authenticated;

create or replace function public.submit_my_attendance_adjustment(
  p_session_id uuid,p_request_id uuid,p_reason text,p_proposed_events jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid:=(select auth.uid()); session_row public.attendance_sessions%rowtype;
  existing public.attendance_adjustments%rowtype; created public.attendance_adjustments%rowtype; item jsonb;
begin
  if actor is null or (select auth.role())<>'authenticated' then raise exception 'authenticated employee required' using errcode='42501'; end if;
  if p_session_id is null or p_request_id is null or p_reason is null or length(trim(p_reason)) not between 5 and 2000
    or jsonb_typeof(p_proposed_events) is distinct from 'array' or jsonb_array_length(p_proposed_events) not between 1 and 512 then
    raise exception 'invalid employee adjustment request' using errcode='22023'; end if;
  for item in select value from jsonb_array_elements(p_proposed_events) loop
    if jsonb_typeof(item) is distinct from 'object' or (select count(*) from jsonb_object_keys(item))<>2
      or not(item?'event_type') or not(item?'occurred_at') or item->>'event_type' not in ('clock_in','break_start','break_end','clock_out')
      or jsonb_typeof(item->'occurred_at') is distinct from 'string' or (item->>'occurred_at') !~ '^(.*(Z|[+-][0-9]{2}:[0-9]{2}))$' then
      raise exception 'invalid proposed event shape or timestamp offset' using errcode='22023'; end if;
    begin perform (item->>'occurred_at')::timestamptz; exception when others then raise exception 'invalid proposed event timestamp' using errcode='22023'; end;
  end loop;
  select s.* into session_row from public.attendance_sessions s join public.employees e on e.company_id=s.company_id and e.id=s.employee_id
    join public.company_memberships m on m.company_id=e.company_id and m.user_id=actor
    where s.id=p_session_id and e.auth_user_id=actor and e.active and m.role='employee' and m.active for update of s;
  if not found or session_row.status='open' then raise exception 'employee session unavailable' using errcode='42501'; end if;
  select * into existing from public.attendance_adjustments a where a.requested_by=actor and a.client_request_id=p_request_id;
  if found then
    if existing.session_id is distinct from p_session_id or existing.reason is distinct from trim(p_reason) or existing.proposed_events is distinct from p_proposed_events then
      raise exception 'request id reused with different content' using errcode='22023'; end if;
    return jsonb_build_object('id',existing.id,'status',existing.status,'impact_classification',existing.impact_classification,
      'proposal_version',existing.proposal_version,'proposal_hash',existing.proposal_hash,'created_at',existing.created_at,'duplicate',true,'correctionApplied',exists(select 1 from public.attendance_correction_resolutions r where r.adjustment_id=existing.id));
  end if;
  if exists(select 1 from public.attendance_adjustments a where a.company_id=session_row.company_id and a.session_id=p_session_id
    and a.requested_by=actor and a.status='pending' and not exists(select 1 from public.attendance_correction_resolutions r where r.adjustment_id=a.id)
    and not exists(select 1 from public.attendance_correction_responses r where r.adjustment_id=a.id and r.decision='rejected')
    and not exists(select 1 from public.attendance_disputes d where d.adjustment_id=a.id)) then
    raise exception 'an employee request for this session is already pending' using errcode='23505'; end if;
  insert into public.attendance_adjustments(company_id,session_id,requested_by,reason,proposed_events,client_request_id)
    values(session_row.company_id,p_session_id,actor,trim(p_reason),p_proposed_events,p_request_id) on conflict(requested_by,client_request_id) do nothing returning * into created;
  if not found then
    select * into existing from public.attendance_adjustments a where a.requested_by=actor and a.client_request_id=p_request_id;
    if not found or existing.session_id is distinct from p_session_id or existing.reason is distinct from trim(p_reason) or existing.proposed_events is distinct from p_proposed_events then
      raise exception 'request id reused with different content' using errcode='22023'; end if;
    return jsonb_build_object('id',existing.id,'status',existing.status,'impact_classification',existing.impact_classification,
      'proposal_version',existing.proposal_version,'proposal_hash',existing.proposal_hash,'created_at',existing.created_at,'duplicate',true,'correctionApplied',exists(select 1 from public.attendance_correction_resolutions r where r.adjustment_id=existing.id));
  end if;
  return jsonb_build_object('id',created.id,'status',created.status,'impact_classification',created.impact_classification,
    'proposal_version',created.proposal_version,'proposal_hash',created.proposal_hash,'created_at',created.created_at,'duplicate',false,'correctionApplied',false);
end $$;
revoke all on function public.submit_my_attendance_adjustment(uuid,uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.submit_my_attendance_adjustment(uuid,uuid,text,jsonb) to authenticated;

-- Keep the established one-statement, RLS-scoped snapshot and augment the session
-- object with its derived projection from the same transaction snapshot. Raw
-- events and breaks remain separately present as immutable source evidence.
alter function public.attendance_export_snapshot(uuid,date,date,uuid,uuid,text,text,boolean)
  rename to attendance_export_snapshot_qr0654_base;
create function public.attendance_export_snapshot(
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
      'resolution_impact',r.impact_classification
    ),true) order by t.local_work_date desc,t.session_id desc),'[]'::jsonb)) into result
  from jsonb_array_elements(result->'sessions') as item(value)
  join public.attendance_session_totals t on t.company_id=p_company_id and t.session_id=(item.value->'session'->>'session_id')::uuid
  left join public.attendance_correction_resolutions r on r.company_id=t.company_id and r.id=t.applied_resolution_id;
  return jsonb_set(result,'{limitations}',coalesce(result->'limitations','[]'::jsonb)||
    jsonb_build_array('Los movimientos originales permanecen inmutables; las correcciones aplicadas se muestran como proyección versionada.'));
end $$;
revoke all on function public.attendance_export_snapshot(uuid,date,date,uuid,uuid,text,text,boolean) from public,anon,service_role;
grant execute on function public.attendance_export_snapshot(uuid,date,date,uuid,uuid,text,text,boolean) to authenticated;
revoke all on function public.attendance_export_snapshot_qr0654_base(uuid,date,date,uuid,uuid,text,text,boolean) from public,anon,service_role;
grant execute on function public.attendance_export_snapshot_qr0654_base(uuid,date,date,uuid,uuid,text,text,boolean) to authenticated;

create or replace view public.attendance_session_totals with (security_invoker=true) as
with base as (
  select s.company_id,s.id as session_id,s.employee_id,s.branch_id,s.assignment_id,s.local_work_date,s.timezone,s.status,
    s.started_at,s.ended_at,s.scheduled_start_at,s.scheduled_end_at,s.scheduled_minutes,s.late_tolerance_minutes,
    s.early_departure_tolerance_minutes,r.id as applied_resolution_id,r.effective_events,r.effective_breaks,
    r.resolution_version,r.applied_at as resolution_applied_at,r.impact_classification as resolution_impact
  from public.attendance_sessions s
  left join lateral (select x.* from public.attendance_correction_resolutions x
    where x.company_id=s.company_id and x.session_id=s.id order by x.resolution_version desc limit 1) r on true
), effective as (
  select b.*,
    case when b.applied_resolution_id is null then b.started_at else (
      select min((ev.value->>'occurred_at')::timestamptz) from jsonb_array_elements(b.effective_events) as ev(value) where ev.value->>'event_type'='clock_in') end as effective_start,
    case when b.applied_resolution_id is null then b.ended_at else (
      select max((ev.value->>'occurred_at')::timestamptz) from jsonb_array_elements(b.effective_events) as ev(value) where ev.value->>'event_type'='clock_out') end as effective_end,
    case when b.applied_resolution_id is null then null::jsonb else b.effective_breaks end as correction_breaks
  from base b
), measures as (
  select e.*,
    case when e.applied_resolution_id is not null then coalesce((select sum(greatest(0::numeric,extract(epoch from ((x.value->>'ended_at')::timestamptz-(x.value->>'started_at')::timestamptz)))) from jsonb_array_elements(e.correction_breaks) as x(value)),0::numeric)
      else coalesce(raw_break.all_seconds,0::numeric) end as all_seconds,
    case when e.applied_resolution_id is not null then coalesce((select sum(greatest(0::numeric,extract(epoch from ((x.value->>'ended_at')::timestamptz-(x.value->>'started_at')::timestamptz))))
        filter(where x.value->>'counts_as_work'='false') from jsonb_array_elements(e.correction_breaks) as x(value)),0::numeric)
      else coalesce(raw_break.non_work_seconds,0::numeric) end as non_work_seconds,
    case when e.applied_resolution_id is not null then false else coalesce(raw_break.incomplete,false) end as has_incomplete_breaks
  from effective e
  left join lateral (select
    sum(greatest(0::numeric,extract(epoch from (coalesce(br.ended_at,statement_timestamp())-br.started_at)))) as all_seconds,
    sum(greatest(0::numeric,extract(epoch from (coalesce(br.ended_at,statement_timestamp())-br.started_at)))) filter(where not br.counts_as_work) as non_work_seconds,
    bool_or(br.is_incomplete) as incomplete
    from public.attendance_breaks br where br.company_id=e.company_id and br.session_id=e.session_id) raw_break on true
)
select m.company_id,m.session_id,m.employee_id,m.local_work_date,m.timezone,
  case when m.applied_resolution_id is not null then 'closed'::public.attendance_session_status
    when m.status='pending_review' then 'open'::public.attendance_session_status else m.status end as status,
  m.effective_start as started_at,m.effective_end as ended_at,m.scheduled_minutes,
  floor(greatest(0::numeric,extract(epoch from (coalesce(m.effective_end,statement_timestamp())-m.effective_start)))/60)::integer as presence_minutes,
  floor(m.non_work_seconds/60)::integer as non_work_break_minutes,
  floor(m.all_seconds/60)::integer as all_break_minutes,
  case when m.applied_resolution_id is not null then floor(greatest(0::numeric,extract(epoch from (m.effective_end-m.effective_start))-m.non_work_seconds)/60)::integer
    when m.status in ('open','pending_review') or m.has_incomplete_breaks then null
    else floor(greatest(0::numeric,extract(epoch from (m.effective_end-m.effective_start))-m.non_work_seconds)/60)::integer end as effective_work_minutes,
  case when m.applied_resolution_id is not null and m.scheduled_minutes is not null then
      floor(greatest(0::numeric,extract(epoch from (m.effective_end-m.effective_start))-m.non_work_seconds)/60)::integer-m.scheduled_minutes
    when m.status in ('open','pending_review') or m.has_incomplete_breaks or m.scheduled_minutes is null then null
    else floor(greatest(0::numeric,extract(epoch from (m.effective_end-m.effective_start))-m.non_work_seconds)/60)::integer-m.scheduled_minutes end as schedule_delta_minutes,
  case when m.scheduled_start_at is null then null else floor(greatest(0::numeric,extract(epoch from(m.effective_start-m.scheduled_start_at))-coalesce(m.late_tolerance_minutes,0)::numeric*60)/60)::integer end as lateness_minutes,
  case when m.scheduled_end_at is null or m.effective_end is null then null else floor(greatest(0::numeric,extract(epoch from(m.scheduled_end_at-m.effective_end))-coalesce(m.early_departure_tolerance_minutes,0)::numeric*60)/60)::integer end as early_departure_minutes,
  case when (m.applied_resolution_id is null and (m.status in ('open','pending_review') or m.has_incomplete_breaks)) or m.scheduled_minutes is null then null
    else greatest(0,floor(greatest(0::numeric,extract(epoch from (m.effective_end-m.effective_start))-m.non_work_seconds)/60)::integer-m.scheduled_minutes) end as detected_overtime_minutes,
  m.scheduled_start_at,m.scheduled_end_at,m.late_tolerance_minutes,m.early_departure_tolerance_minutes,m.branch_id,m.assignment_id,
  m.has_incomplete_breaks,(m.status='pending_review' and m.applied_resolution_id is null) as pending_review,
  m.applied_resolution_id,coalesce(m.effective_events,(select coalesce(jsonb_agg(jsonb_build_object('id',ev.id,'event_type',ev.event_type,'occurred_at',ev.occurred_at,'sequence_no',ev.sequence_no) order by ev.sequence_no),'[]'::jsonb)
    from public.attendance_events ev where ev.company_id=m.company_id and ev.session_id=m.session_id)) as effective_events,
  coalesce(m.effective_breaks,(select coalesce(jsonb_agg(jsonb_build_object('id',br.id,'break_rule_id',br.break_rule_id,'counts_as_work',br.counts_as_work,'started_at',br.started_at,'ended_at',br.ended_at,'is_incomplete',br.is_incomplete) order by br.started_at,br.id),'[]'::jsonb)
    from public.attendance_breaks br where br.company_id=m.company_id and br.session_id=m.session_id)) as effective_breaks,
  m.resolution_version,m.resolution_applied_at,m.resolution_impact
from measures m;

revoke all on public.attendance_session_totals from public,anon;
grant select on public.attendance_session_totals to authenticated;

-- A pending-review source row remains immutable, but an applied projection is
-- complete for operational purposes and must stop reappearing as an unresolved
-- scanner warning (including the autonomous-terminal path using this RPC).
create or replace function public.scan_employee_attendance(p_company_id uuid,p_employee_qr_token text,p_pin text,p_device_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare dev record; emp uuid; require_pin boolean; pin_result jsonb; sess public.attendance_sessions%rowtype;
  last_event public.attendance_event_type; next_actions jsonb:='[]'::jsonb; rules jsonb:='[]'::jsonb;
  work_day date; branch_day date; session_day date; now_at timestamptz:=statement_timestamp(); open_warning jsonb; stale_open boolean:=false;
begin
  if (select auth.uid()) is null then
    select t.device_id,null::uuid as membership_id,t.branch_id into dev from private.autonomous_terminal_context(p_company_id,p_device_token) t;
  else select * into dev from private.scanner_device(p_company_id,p_device_token) limit 1; end if;
  if dev.device_id is null then raise exception 'device unauthorized' using errcode='42501'; end if;
  select q.employee_id into emp from private.employee_qr_tokens q join public.employees e on e.id=q.employee_id
   where e.company_id=p_company_id and e.active and q.revoked_at is null and q.token_hash=extensions.digest(convert_to(p_employee_qr_token,'UTF8'),'sha256');
  if emp is null then raise exception 'credential unavailable' using errcode='P0002'; end if;
  if not exists(select 1 from public.employees e where e.company_id=p_company_id and e.id=emp and e.branch_id=dev.branch_id) then
    raise exception 'employee branch access denied' using errcode='42501'; end if;
  select c.require_employee_pin into require_pin from public.companies c where c.id=p_company_id;
  if not found then raise exception 'company unavailable' using errcode='P0002'; end if;
  if require_pin then
    pin_result:=private.verify_employee_pin(p_company_id,emp,p_pin);
    if not coalesce((pin_result->>'valid')::boolean,false) then return jsonb_build_object('pinError',case when pin_result->>'status'='locked' then 'pin_locked' when pin_result->>'status'='not_configured' then 'pin_not_configured' else 'pin_invalid' end); end if;
  end if;
  select (now_at at time zone b.timezone)::date into branch_day from public.branches b where b.company_id=p_company_id and b.id=dev.branch_id and b.active;
  select * into sess from public.attendance_sessions where company_id=p_company_id and employee_id=emp and status='open' order by started_at desc limit 1;
  if found then session_day:=(now_at at time zone coalesce(nullif(sess.timezone,''),'UTC'))::date; end if;
  if found and session_day>sess.local_work_date and (sess.scheduled_end_at is null or now_at>=sess.scheduled_end_at) then
    open_warning:=jsonb_build_object('workDate',sess.local_work_date,'scheduledEndAt',sess.scheduled_end_at,'scheduleVerified',sess.scheduled_end_at is not null,'pendingReview',true); stale_open:=true;
  end if;
  if sess.id is null then
    next_actions:=jsonb_build_array(jsonb_build_object('type','clock_in','label','Entrada al trabajo')); work_day:=branch_day;
    if open_warning is null then
      select jsonb_build_object('workDate',p.local_work_date,'scheduledEndAt',p.scheduled_end_at,'scheduleVerified',p.scheduled_end_at is not null,'pendingReview',true)
        into open_warning from public.attendance_sessions p where p.company_id=p_company_id and p.employee_id=emp and p.status='pending_review'
          and not exists(select 1 from public.attendance_correction_resolutions r where r.company_id=p.company_id and r.session_id=p.id)
        order by p.started_at desc limit 1;
    end if;
  else
    work_day:=sess.local_work_date;
    select event_type into last_event from public.attendance_events where company_id=p_company_id and session_id=sess.id order by sequence_no desc limit 1;
    if last_event in ('clock_in','break_end') then
      next_actions:=jsonb_build_array(jsonb_build_object('type','clock_out','label','Salida del trabajo'),jsonb_build_object('type','break_start','label','Salida a comer'));
      select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'code',r.code,'name',r.name,'countsAsWork',r.counts_as_work) order by case when lower(r.name) like '%comida%' or lower(r.name) like '%alimento%' then 0 else 1 end,r.name),'[]'::jsonb)
        into rules from public.break_rules r where r.company_id=p_company_id and r.effective_from<=work_day and (r.effective_to is null or r.effective_to>=work_day);
      if jsonb_array_length(rules)=0 then next_actions:=jsonb_build_array(jsonb_build_object('type','clock_out','label','Salida del trabajo')); end if;
    elsif last_event='break_start' then next_actions:=jsonb_build_array(jsonb_build_object('type','break_end','label','Regreso de comida')); end if;
    if stale_open then next_actions:=next_actions||jsonb_build_array(jsonb_build_object('type','clock_in','label','Iniciar una nueva jornada')); end if;
  end if;
  return jsonb_build_object('employeeId',emp,'employeeName',(select trim(concat_ws(' ',first_name,last_name)) from public.employees where id=emp and company_id=p_company_id),
    'sessionId',sess.id,'allowedActions',next_actions,'breakRules',rules,'openSessionWarning',open_warning);
end $$;
revoke all on function public.scan_employee_attendance(uuid,text,text,text) from public,anon;
grant execute on function public.scan_employee_attendance(uuid,text,text,text) to authenticated;

comment on table public.attendance_correction_resolutions is 'Append-only, versioned labor projection derived from the exact proposal accepted by the affected employee and an authorized Owner; original attendance evidence is preserved.';
comment on function public.respond_to_attendance_correction(uuid,integer,text,text,text,uuid) is 'Records an immutable, version/hash-bound express acceptance or motivated rejection. Applies only if both parties accepted, there is no dispute, evidence is determinate, base version is current, and the private default-off feature flag is enabled.';

commit;
