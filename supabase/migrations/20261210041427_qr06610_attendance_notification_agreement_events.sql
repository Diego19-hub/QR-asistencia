-- QR-066.10: extend the existing recipient-scoped notification stream with
-- agreement lifecycle events. No new delivery table or authorization path.
begin;

alter table public.attendance_notifications
  drop constraint attendance_notifications_source_table_check,
  add constraint attendance_notifications_source_table_check
    check (source_table in ('attendance_adjustments','attendance_disputes','attendance_dispute_statements',
      'attendance_correction_responses','attendance_correction_resolutions')),
  drop constraint attendance_notifications_event_type_check,
  add constraint attendance_notifications_event_type_check
    check (event_type in ('request_created','request_reviewed','dispute_opened','dispute_statement_added',
      'agreement_accepted','agreement_rejected','correction_applied','proposal_superseded'));

create or replace function private.notify_attendance_agreement_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare adjustment_value uuid; company_value uuid; session_value uuid; employee_value uuid;
  branch_value uuid; event_value text;
begin
  if tg_table_name = 'attendance_correction_responses' then
    -- The proposal creator's acceptance is seeded by trigger and is not a
    -- new response/action for the other party; request_created covers it.
    -- Match the seed to its author and proposer role as well as its sentinel
    -- key. The counterparty controls their idempotency key and may choose the
    -- adjustment UUID; that must not suppress a real response notification.
    if new.idempotency_key = new.adjustment_id and exists (
      select 1 from public.attendance_adjustments a
      where a.company_id = new.company_id and a.id = new.adjustment_id
        and a.requested_by = new.actor_user_id and a.proposer_party = new.party
    ) then return new; end if;
    adjustment_value := new.adjustment_id;
    company_value := new.company_id;
    event_value := case new.decision when 'accepted' then 'agreement_accepted' else 'agreement_rejected' end;
  else
    adjustment_value := new.adjustment_id;
    company_value := new.company_id;
    event_value := 'correction_applied';
  end if;
  select a.session_id, a.employee_id into session_value, employee_value
    from public.attendance_adjustments a
    where a.company_id = company_value and a.id = adjustment_value;
  select s.branch_id into branch_value from public.attendance_sessions s
    where s.company_id = company_value and s.id = session_value;
  if branch_value is not null then
    -- The recipient's detail RPC and response ledger are scoped by attendance.read.
    -- Do not create an actionable-looking inbox item for a member who cannot read it.
    perform private.deliver_attendance_notification(company_value, branch_value, employee_value, adjustment_value,
      tg_table_name, new.id, event_value, 'attendance.read');
  end if;
  return new;
end;
$$;
revoke all on function private.notify_attendance_agreement_activity() from public, anon, authenticated, service_role;
create trigger attendance_correction_response_notification after insert on public.attendance_correction_responses
  for each row execute function private.notify_attendance_agreement_activity();
create trigger attendance_correction_resolution_notification after insert on public.attendance_correction_resolutions
  for each row execute function private.notify_attendance_agreement_activity();

create or replace function private.notify_attendance_proposal_superseded()
returns trigger language plpgsql security definer set search_path = '' as $$
declare prior public.attendance_adjustments%rowtype; branch_value uuid;
begin
  select a.* into prior from public.attendance_adjustments a
    where a.company_id = new.company_id and a.session_id = new.session_id and a.id <> new.id
      and a.proposal_version < new.proposal_version
    order by a.proposal_version desc, a.id desc limit 1;
  if not found then return new; end if;
  select s.branch_id into branch_value from public.attendance_sessions s
    where s.company_id = prior.company_id and s.id = prior.session_id;
  if branch_value is not null then
    -- The new proposal is the event source; the old proposal is the destination.
    -- Existing uniqueness plus ON CONFLICT in the delivery helper prevents repeats.
    perform private.deliver_attendance_notification(prior.company_id, branch_value, prior.employee_id, prior.id,
      'attendance_adjustments', new.id, 'proposal_superseded', 'attendance.read');
  end if;
  return new;
end;
$$;
revoke all on function private.notify_attendance_proposal_superseded() from public, anon, authenticated, service_role;
create trigger attendance_adjustment_superseded_notification after insert on public.attendance_adjustments
  for each row execute function private.notify_attendance_proposal_superseded();

-- Employees need the current-version signal before responding. Preserve the
-- existing authenticated-self scope and add only an additive JSON field.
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
        'superseded',page.superseded,
        'responses',coalesce((select jsonb_agg(jsonb_build_object('party',r.party,'decision',r.decision,'reason',r.reason,'createdAt',r.created_at) order by r.created_at,r.id)
          from public.attendance_correction_responses r where r.company_id=page.company_id and r.adjustment_id=page.id),'[]'::jsonb),
        'resolution',(select jsonb_build_object('id',x.id,'version',x.resolution_version,'appliedAt',x.applied_at,'impact',x.impact_classification)
          from public.attendance_correction_resolutions x where x.company_id=page.company_id and x.adjustment_id=page.id)),true)
    order by page.created_at desc,page.id desc),'[]'::jsonb) into result_items
  from (
    select a.id,a.company_id,a.status,a.reviewed_at,a.review_note,a.created_at,a.proposal_version,a.proposal_hash,a.proposer_party,a.based_on_resolution_id,
      exists(select 1 from public.attendance_adjustments newer where newer.company_id=a.company_id
        and newer.session_id=a.session_id and newer.proposal_version>a.proposal_version) superseded
    from public.attendance_adjustments a join public.employees e on e.company_id=a.company_id and e.id=a.employee_id
    join public.company_memberships m on m.company_id=e.company_id and m.user_id=actor and m.role='employee' and m.active
    where e.auth_user_id=actor and e.active and (p_company_id is null or a.company_id=p_company_id)
    order by a.created_at desc,a.id desc limit p_limit offset p_offset
  ) page;
  return jsonb_build_object('items',result_items,'total',total_count,'limit',p_limit,'offset',p_offset,'hasMore',p_offset+p_limit<total_count);
end $$;
revoke all on function public.list_my_attendance_adjustments(uuid,integer,integer) from public,anon,service_role;
grant execute on function public.list_my_attendance_adjustments(uuid,integer,integer) to authenticated;

comment on function public.list_my_attendance_adjustments(uuid,integer,integer) is
  'Returns an authenticated employee their own corrections, agreement projection and whether each version has been superseded.';

create or replace function public.get_attendance_dispute(p_adjustment_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb; correction public.attendance_adjustments%rowtype;
  dispute_row public.attendance_disputes%rowtype; evidence_value jsonb; safe_proposal jsonb;
  agreement_value jsonb; superseded_value boolean;
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '42501'; end if;
  select a.* into correction from public.attendance_adjustments a where a.id = p_adjustment_id;
  if not found or not private.can_read_adjustment_for_dispute(p_adjustment_id) then return null; end if;
  select d.* into dispute_row from public.attendance_disputes d where d.adjustment_id = correction.id;
  evidence_value := coalesce(dispute_row.evidence_snapshot, jsonb_build_object(
    'request_created_at', correction.created_at, 'request_status_at_dispute', correction.status,
    'reason', correction.reason, 'original_values', correction.original_values,
    'evidence_event_ids', correction.evidence_event_ids, 'proposed_events', correction.proposed_events,
    'impact_classification', correction.impact_classification, 'impact_reasons', correction.impact_reasons,
    'impact_rules_version', correction.impact_rules_version, 'impact_evidence', correction.impact_evidence));
  safe_proposal := private.safe_attendance_dispute_proposal(correction.proposed_events);
  evidence_value := jsonb_set(evidence_value, '{proposed_events}', coalesce(safe_proposal, 'null'::jsonb), true);
  evidence_value := jsonb_set(evidence_value, '{reason}', to_jsonb(left(correction.reason, 2000)), true);
  select exists(select 1 from public.attendance_adjustments newer where newer.company_id=correction.company_id
    and newer.session_id=correction.session_id and newer.proposal_version>correction.proposal_version) into superseded_value;
  agreement_value := jsonb_build_object('proposalVersion',correction.proposal_version,'proposalHash',correction.proposal_hash,
    'proposerParty',correction.proposer_party,'basedOnResolutionId',correction.based_on_resolution_id,
    'superseded',superseded_value,
    'responses',coalesce((select jsonb_agg(jsonb_build_object('party',r.party,'decision',r.decision,'reason',r.reason,'createdAt',r.created_at) order by r.created_at,r.id)
      from public.attendance_correction_responses r where r.company_id=correction.company_id and r.adjustment_id=correction.id),'[]'::jsonb),
    'resolution',(select jsonb_build_object('id',x.id,'version',x.resolution_version,'appliedAt',x.applied_at,'impact',x.impact_classification)
      from public.attendance_correction_resolutions x where x.company_id=correction.company_id and x.adjustment_id=correction.id));
  select jsonb_build_object(
    'adjustmentId',correction.id,'reviewStatus',correction.status,'correctionApplied',false,'reason',left(correction.reason,2000),
    'reasonTruncated',length(correction.reason)>2000,'proposedEvents',safe_proposal,'proposalDetailsAvailable',safe_proposal is not null,
    'impactClassification',correction.impact_classification,'impactReasons',correction.impact_reasons,
    'impactRulesVersion',correction.impact_rules_version,'requestedAt',correction.created_at,
    'agreement',agreement_value,
    'dispute',case when dispute_row.id is null then null else jsonb_build_object('id',dispute_row.id,'companyId',dispute_row.company_id,
      'branchId',dispute_row.branch_id,'employeeId',dispute_row.employee_id,'status',dispute_row.status,'createdAt',dispute_row.created_at) end,
    'evidence',evidence_value,
    'statements',case when dispute_row.id is null then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object(
      'id',s.id,'kind',s.statement_kind,'statement',s.statement,'createdAt',s.created_at) order by s.created_at,s.id)
      from public.attendance_dispute_statements s where s.dispute_id=dispute_row.id),'[]'::jsonb) end) into result;
  return result;
end;
$$;
revoke all on function public.get_attendance_dispute(uuid) from public, anon, service_role;
grant execute on function public.get_attendance_dispute(uuid) to authenticated;
comment on function public.get_attendance_dispute(uuid) is
  'Returns authorized correction/dispute data and the version-bound agreement state; visibility uses the existing employee or attendance.read authorization guard.';

commit;
