-- QR-067.2: enable the existing bilateral projection path and report its blockers precisely.
begin;

update private.attendance_correction_feature_config
set application_enabled=true, changed_at=statement_timestamp()
where singleton=true;

comment on table private.attendance_correction_feature_config is
  'Server-only switch for bilateral attendance correction application. QR-067.2 enables application after express acceptance by both labor parties; no historical records are processed by this setting change.';

create or replace function private.attendance_correction_application_pending_reason(p_adjustment_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when exists(select 1 from public.attendance_correction_resolutions r where r.company_id=a.company_id and r.adjustment_id=a.id) then null
    when exists(select 1 from public.attendance_disputes d join public.attendance_adjustments disputed
      on disputed.company_id=d.company_id and disputed.id=d.adjustment_id
      where d.company_id=a.company_id and disputed.session_id=a.session_id) then 'disputed'
    when exists(select 1 from public.attendance_adjustments newer where newer.company_id=a.company_id and newer.session_id=a.session_id
      and newer.proposal_version>a.proposal_version) then 'superseded'
    when a.based_on_resolution_id is distinct from (select r.id from public.attendance_correction_resolutions r
      where r.company_id=a.company_id and r.session_id=a.session_id order by r.resolution_version desc limit 1) then 'stale_base'
    when not coalesce((select c.application_enabled from private.attendance_correction_feature_config c where c.singleton=true),false) then 'application_disabled'
    when not exists(select 1 from public.attendance_correction_responses r where r.adjustment_id=a.id and r.proposal_version=a.proposal_version and r.party='employee' and r.decision='accepted')
      or not exists(select 1 from public.attendance_correction_responses r where r.adjustment_id=a.id and r.proposal_version=a.proposal_version and r.party='owner' and r.decision='accepted') then 'waiting_for_other_party'
    when a.impact_classification='indeterminada' then 'evidence_insufficient'
    else 'application_blocked'
  end
  from public.attendance_adjustments a where a.id=p_adjustment_id
$$;
revoke all on function private.attendance_correction_application_pending_reason(uuid) from public,anon,authenticated,service_role;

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
    return pg_catalog.jsonb_build_object('responseId',existing.id,'duplicate',true,'applied',resolution_id is not null,'resolutionId',resolution_id,
      'applicationEnabled',(select c.application_enabled from private.attendance_correction_feature_config c where c.singleton=true),
      'pendingReason',private.attendance_correction_application_pending_reason(item.id));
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
    return pg_catalog.jsonb_build_object('responseId',existing.id,'duplicate',true,'applied',resolution_id is not null,'resolutionId',resolution_id,
      'applicationEnabled',(select c.application_enabled from private.attendance_correction_feature_config c where c.singleton=true),
      'pendingReason',private.attendance_correction_application_pending_reason(item.id));
  end if;
  select * into existing from public.attendance_correction_responses r where r.adjustment_id=item.id and r.proposal_version=item.proposal_version and r.party=side;
  if existing.id is not null then
    if existing.actor_user_id=actor and existing.proposal_hash=item.proposal_hash and existing.decision=p_decision and existing.reason is not distinct from nullif(trim(p_reason), '') then
      select r.id into resolution_id from public.attendance_correction_resolutions r where r.company_id=item.company_id and r.adjustment_id=item.id;
      if resolution_id is null and existing.decision='accepted' then resolution_id:=private.apply_attendance_correction_agreement(item.id); end if;
      return pg_catalog.jsonb_build_object('responseId',existing.id,'duplicate',true,'applied',resolution_id is not null,'resolutionId',resolution_id,
        'applicationEnabled',(select c.application_enabled from private.attendance_correction_feature_config c where c.singleton=true),
        'pendingReason',private.attendance_correction_application_pending_reason(item.id));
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
    'pendingReason',private.attendance_correction_application_pending_reason(item.id));
end $$;
revoke all on function private.respond_to_attendance_correction(uuid,integer,text,text,text,uuid) from public,anon,service_role;
grant execute on function private.respond_to_attendance_correction(uuid,integer,text,text,text,uuid) to authenticated;

comment on function private.attendance_correction_application_pending_reason(uuid) is
  'Returns a non-sensitive reason code for an unapplied bilateral agreement. This SECURITY DEFINER helper is executable only through the authenticated response RPC.';
comment on function private.respond_to_attendance_correction(uuid,integer,text,text,text,uuid) is
  'Records an immutable response bound to the proposal version and hash. The second express acceptance creates the versioned labor projection atomically when the proposal is current, interpretable, undisputed, and authorized.';

commit;
