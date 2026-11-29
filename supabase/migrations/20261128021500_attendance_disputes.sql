-- Worker disputes are append-only records over immutable QR-020/QR-021 evidence.
-- No dispute transition or labor-result application is provided in this phase.
create table public.attendance_disputes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  branch_id uuid not null,
  employee_id uuid not null,
  adjustment_id uuid not null references public.attendance_adjustments(id) on delete restrict,
  evidence_snapshot jsonb not null check (jsonb_typeof(evidence_snapshot) = 'object' and pg_column_size(evidence_snapshot) <= 262144),
  status text not null default 'open' check (status = 'open'),
  created_at timestamptz not null default clock_timestamp(),
  unique (adjustment_id),
  unique (company_id, id),
  unique (company_id, id, employee_id),
  foreign key (company_id, employee_id) references public.employees(company_id, id) on delete restrict,
  foreign key (company_id, branch_id) references public.branches(company_id, id) on delete restrict
);

create index attendance_disputes_employee_recent on public.attendance_disputes(employee_id, created_at desc, id desc);
create index attendance_disputes_company_branch_recent on public.attendance_disputes(company_id, branch_id, created_at desc, id desc);

create table public.attendance_dispute_statements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  dispute_id uuid not null,
  employee_id uuid not null,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  statement_kind text not null check (statement_kind in ('initial', 'clarification')),
  request_id uuid not null,
  statement text not null check (length(trim(statement)) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp(),
  unique (dispute_id, request_id),
  foreign key (company_id, dispute_id, employee_id)
    references public.attendance_disputes(company_id, id, employee_id) on delete restrict
);

create unique index attendance_dispute_one_initial_statement on public.attendance_dispute_statements(dispute_id)
  where statement_kind = 'initial';
create index attendance_dispute_statements_recent on public.attendance_dispute_statements(dispute_id, created_at, id);

alter table public.attendance_disputes enable row level security;
alter table public.attendance_dispute_statements enable row level security;
revoke all on public.attendance_disputes, public.attendance_dispute_statements from public, anon, authenticated, service_role;

create or replace function private.can_read_attendance_dispute(p_dispute_id uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  item record;
begin
  if (select auth.uid()) is null then return false; end if;
  select d.company_id, d.branch_id, d.employee_id, e.auth_user_id, e.active
    into item
  from public.attendance_disputes d
  join public.employees e on e.company_id = d.company_id and e.id = d.employee_id
  where d.id = p_dispute_id;
  if not found then return false; end if;
  return (item.auth_user_id = (select auth.uid()) and item.active and exists (
      select 1 from public.company_memberships m where m.company_id = item.company_id
        and m.user_id = (select auth.uid()) and m.role = 'employee' and m.active
    ))
    or private.can_manage_branch(item.company_id, item.branch_id, 'attendance.read');
end;
$$;
revoke all on function private.can_read_attendance_dispute(uuid) from public, anon;
revoke all on function private.can_read_attendance_dispute(uuid) from authenticated, service_role;

create or replace function private.can_read_adjustment_for_dispute(p_adjustment_id uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  item record;
  actor uuid := (select auth.uid());
begin
  if actor is null then return false; end if;
  select a.company_id, a.employee_id,
    nullif(a.original_values->'session'->>'branch_id', '')::uuid as branch_id,
    e.auth_user_id, e.active
    into item
  from public.attendance_adjustments a
  join public.employees e on e.company_id = a.company_id and e.id = a.employee_id
  where a.id = p_adjustment_id;
  if not found then return false; end if;
  return (item.auth_user_id = actor and item.active and exists (
      select 1 from public.company_memberships m where m.company_id = item.company_id
        and m.user_id = actor and m.role = 'employee' and m.active
    ))
    or (item.branch_id is not null and private.can_manage_branch(item.company_id, item.branch_id, 'attendance.read'));
end;
$$;
revoke all on function private.can_read_adjustment_for_dispute(uuid) from public, anon;
revoke all on function private.can_read_adjustment_for_dispute(uuid) from authenticated, service_role;

create policy attendance_disputes_authorized_read on public.attendance_disputes
  for select to authenticated using (private.can_read_attendance_dispute(id));
create policy attendance_dispute_statements_authorized_read on public.attendance_dispute_statements
  for select to authenticated using (private.can_read_attendance_dispute(dispute_id));

create or replace function private.prepare_attendance_dispute()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  correction public.attendance_adjustments%rowtype;
  historical_branch_id uuid;
begin
  if (select auth.uid()) is null then raise exception 'authenticated worker required' using errcode = '42501'; end if;
  select a.* into correction
  from public.attendance_adjustments a
  join public.employees e on e.company_id = a.company_id and e.id = a.employee_id
  join public.company_memberships m on m.company_id = e.company_id and m.user_id = e.auth_user_id
    and m.role = 'employee' and m.active
  where a.id = new.adjustment_id and e.auth_user_id = (select auth.uid()) and e.active
  for key share of a, e;
  if not found then raise exception 'adjustment unavailable' using errcode = '42501'; end if;
  historical_branch_id := nullif(correction.original_values->'session'->>'branch_id', '')::uuid;
  if historical_branch_id is null then raise exception 'historical branch evidence unavailable' using errcode = '42501'; end if;
  new.company_id := correction.company_id;
  new.branch_id := historical_branch_id;
  new.employee_id := correction.employee_id;
  new.evidence_snapshot := jsonb_build_object(
    'request_created_at', correction.created_at,
    'request_status_at_dispute', correction.status,
    'reason', correction.reason,
    'original_values', correction.original_values,
    'evidence_event_ids', correction.evidence_event_ids,
    'proposed_events', correction.proposed_events,
    'impact_classification', correction.impact_classification,
    'impact_reasons', correction.impact_reasons,
    'impact_rules_version', correction.impact_rules_version,
    'impact_evidence', correction.impact_evidence
  );
  new.status := 'open';
  new.created_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function private.prepare_attendance_dispute() from public, anon, authenticated, service_role;
create trigger attendance_dispute_server_snapshot before insert on public.attendance_disputes
  for each row execute function private.prepare_attendance_dispute();

create or replace function private.guard_attendance_dispute_immutable()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'attendance disputes are append-only; no company role may close or rewrite a dispute' using errcode = '42501';
end;
$$;
revoke all on function private.guard_attendance_dispute_immutable() from public, anon, authenticated, service_role;
create trigger attendance_dispute_no_rewrite before update or delete on public.attendance_disputes
  for each row execute function private.guard_attendance_dispute_immutable();
create trigger attendance_dispute_statement_no_rewrite before update or delete on public.attendance_dispute_statements
  for each row execute function private.guard_attendance_dispute_immutable();

create or replace function private.prepare_attendance_dispute_statement()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  dispute_row public.attendance_disputes%rowtype;
  employee_auth_id uuid;
begin
  if (select auth.uid()) is null or new.actor_user_id is distinct from (select auth.uid()) then
    raise exception 'statement actor must be the authenticated worker' using errcode = '42501';
  end if;
  select d.* into dispute_row from public.attendance_disputes d where d.id = new.dispute_id for key share;
  if not found then raise exception 'dispute unavailable' using errcode = '42501'; end if;
  select e.auth_user_id into employee_auth_id from public.employees e
    join public.company_memberships m on m.company_id = e.company_id and m.user_id = e.auth_user_id
      and m.role = 'employee' and m.active
    where e.company_id = dispute_row.company_id and e.id = dispute_row.employee_id and e.active;
  if employee_auth_id is distinct from (select auth.uid()) then
    raise exception 'only the affected worker may submit a statement' using errcode = '42501';
  end if;
  if new.statement is null or length(trim(new.statement)) not between 1 and 2000 or new.request_id is null then
    raise exception 'statement content or request identifier is invalid' using errcode = '22023';
  end if;
  new.company_id := dispute_row.company_id;
  new.employee_id := dispute_row.employee_id;
  new.statement_kind := case when exists (
    select 1 from public.attendance_dispute_statements s where s.dispute_id = dispute_row.id and s.statement_kind = 'initial'
  ) then 'clarification' else 'initial' end;
  new.actor_user_id := (select auth.uid());
  new.created_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function private.prepare_attendance_dispute_statement() from public, anon, authenticated, service_role;
create trigger attendance_dispute_statement_server_actor before insert on public.attendance_dispute_statements
  for each row execute function private.prepare_attendance_dispute_statement();

create or replace function private.audit_attendance_dispute_activity()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'attendance_disputes' then
    insert into public.audit_log(company_id, actor_user_id, action, entity_table, entity_id, after_data)
    values (new.company_id, (select auth.uid()), 'ATTENDANCE_DISPUTE_OPENED', 'attendance_disputes', new.id,
      jsonb_build_object('dispute_id', new.id, 'adjustment_id', new.adjustment_id, 'employee_id', new.employee_id, 'status', new.status));
  else
    insert into public.audit_log(company_id, actor_user_id, action, entity_table, entity_id, after_data)
    values (new.company_id, (select auth.uid()), 'ATTENDANCE_DISPUTE_STATEMENT_ADDED', 'attendance_dispute_statements', new.id,
      jsonb_build_object('dispute_id', new.dispute_id, 'statement_kind', new.statement_kind, 'request_id', new.request_id, 'statement_length', length(new.statement)));
  end if;
  return new;
end;
$$;
revoke all on function private.audit_attendance_dispute_activity() from public, anon, authenticated, service_role;
create trigger attendance_dispute_audit after insert on public.attendance_disputes
  for each row execute function private.audit_attendance_dispute_activity();
create trigger attendance_dispute_statement_audit after insert on public.attendance_dispute_statements
  for each row execute function private.audit_attendance_dispute_activity();

create or replace function public.submit_attendance_dispute(p_adjustment_id uuid, p_statement text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  dispute_id_value uuid;
  statement_id_value uuid;
  actor uuid := (select auth.uid());
  recent_count integer;
begin
  if actor is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_statement is null or length(trim(p_statement)) not between 1 and 2000 or p_request_id is null then
    raise exception 'statement content or request identifier is invalid' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.attendance_adjustments a
    join public.employees e on e.company_id = a.company_id and e.id = a.employee_id
    join public.company_memberships m on m.company_id = e.company_id and m.user_id = actor
      and m.role = 'employee' and m.active
    where a.id = p_adjustment_id and e.auth_user_id = actor and e.active
  ) then raise exception 'adjustment unavailable' using errcode = '42501'; end if;
  if exists (select 1 from public.attendance_disputes d where d.adjustment_id = p_adjustment_id) then
    raise exception 'duplicate attendance dispute' using errcode = '23505';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 2203));
  select count(*)::integer into recent_count from public.attendance_dispute_statements s
    where s.actor_user_id = actor and s.created_at > clock_timestamp() - interval '15 minutes';
  if recent_count >= 10 then raise exception 'dispute_statement_rate_limited' using errcode = 'P0001'; end if;
  insert into public.attendance_disputes(adjustment_id) values (p_adjustment_id) returning id into dispute_id_value;
  insert into public.attendance_dispute_statements(company_id, dispute_id, employee_id, actor_user_id, statement_kind, request_id, statement)
  select d.company_id, d.id, d.employee_id, actor, 'initial', p_request_id, p_statement
    from public.attendance_disputes d where d.id = dispute_id_value returning id into statement_id_value;
  return dispute_id_value;
end;
$$;
revoke all on function public.submit_attendance_dispute(uuid, text, uuid) from public, anon, service_role;
grant execute on function public.submit_attendance_dispute(uuid, text, uuid) to authenticated;

create or replace function public.add_attendance_dispute_statement(p_dispute_id uuid, p_statement text, p_request_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  dispute_row public.attendance_disputes%rowtype;
  actor uuid := (select auth.uid());
  statement_id_value uuid;
  recent_count integer;
begin
  if actor is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_statement is null or length(trim(p_statement)) not between 1 and 2000 or p_request_id is null then
    raise exception 'statement content or request identifier is invalid' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 2203));
  select d.* into dispute_row from public.attendance_disputes d
  join public.employees e on e.company_id = d.company_id and e.id = d.employee_id
  join public.company_memberships m on m.company_id = e.company_id and m.user_id = actor
    and m.role = 'employee' and m.active
  where d.id = p_dispute_id and e.auth_user_id = actor and e.active for update of d;
  if not found then raise exception 'dispute unavailable' using errcode = '42501'; end if;
  select s.id into statement_id_value from public.attendance_dispute_statements s
    where s.dispute_id = p_dispute_id and s.request_id = p_request_id and s.actor_user_id = actor;
  if found then return statement_id_value; end if;
  select count(*)::integer into recent_count from public.attendance_dispute_statements s
    where s.actor_user_id = actor and s.created_at > clock_timestamp() - interval '15 minutes';
  if recent_count >= 10 then raise exception 'dispute_statement_rate_limited' using errcode = 'P0001'; end if;
  insert into public.attendance_dispute_statements(company_id, dispute_id, employee_id, actor_user_id, statement_kind, request_id, statement)
  values (dispute_row.company_id, dispute_row.id, dispute_row.employee_id, actor, 'clarification', p_request_id, p_statement)
  returning id into statement_id_value;
  return statement_id_value;
end;
$$;
revoke all on function public.add_attendance_dispute_statement(uuid, text, uuid) from public, anon, service_role;
grant execute on function public.add_attendance_dispute_statement(uuid, text, uuid) to authenticated;

create or replace function private.safe_attendance_dispute_proposal(p_proposed_events jsonb)
returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  event_value jsonb;
  event_type_value text;
  occurred_at_value text;
begin
  if p_proposed_events = jsonb_build_array(jsonb_build_object('effect', 'remove_attendance', 'outcome', 'absence')) then
    return p_proposed_events;
  end if;
  if jsonb_typeof(p_proposed_events) is distinct from 'array' then return null; end if;
  if jsonb_array_length(p_proposed_events) > 512 then return null; end if;
  for event_value in select value from jsonb_array_elements(p_proposed_events)
  loop
    if jsonb_typeof(event_value) is distinct from 'object'
      or (select count(*) from jsonb_object_keys(event_value)) <> 2
      or not (event_value ? 'event_type') or not (event_value ? 'occurred_at') then return null; end if;
    event_type_value := event_value->>'event_type';
    occurred_at_value := event_value->>'occurred_at';
    if jsonb_typeof(event_value->'event_type') is distinct from 'string'
      or event_type_value not in ('clock_in','break_start','break_end','clock_out')
      or jsonb_typeof(event_value->'occurred_at') is distinct from 'string'
      or length(occurred_at_value) > 64
      or occurred_at_value !~ '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' then return null; end if;
    begin
      perform occurred_at_value::timestamptz;
    exception when others then
      return null;
    end;
  end loop;
  return p_proposed_events;
end;
$$;
revoke all on function private.safe_attendance_dispute_proposal(jsonb) from public, anon, authenticated, service_role;

create or replace function public.get_attendance_dispute(p_adjustment_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
  correction public.attendance_adjustments%rowtype;
  dispute_row public.attendance_disputes%rowtype;
  evidence_value jsonb;
  safe_proposal jsonb;
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '42501'; end if;
  select a.* into correction from public.attendance_adjustments a where a.id = p_adjustment_id;
  if not found or not private.can_read_adjustment_for_dispute(p_adjustment_id) then return null; end if;
  select d.* into dispute_row from public.attendance_disputes d where d.adjustment_id = correction.id;
  evidence_value := coalesce(dispute_row.evidence_snapshot, jsonb_build_object(
    'request_created_at', correction.created_at,
    'request_status_at_dispute', correction.status,
    'reason', correction.reason,
    'original_values', correction.original_values,
    'evidence_event_ids', correction.evidence_event_ids,
    'proposed_events', correction.proposed_events,
    'impact_classification', correction.impact_classification,
    'impact_reasons', correction.impact_reasons,
    'impact_rules_version', correction.impact_rules_version,
    'impact_evidence', correction.impact_evidence
  ));
  safe_proposal := private.safe_attendance_dispute_proposal(correction.proposed_events);
  evidence_value := jsonb_set(evidence_value, '{proposed_events}', coalesce(safe_proposal, 'null'::jsonb), true);
  evidence_value := jsonb_set(evidence_value, '{reason}', to_jsonb(left(correction.reason, 2000)), true);
  select jsonb_build_object(
    'adjustmentId', correction.id,
    'reviewStatus', correction.status,
    'correctionApplied', false,
    'reason', left(correction.reason, 2000),
    'reasonTruncated', length(correction.reason) > 2000,
    'proposedEvents', safe_proposal,
    'proposalDetailsAvailable', safe_proposal is not null,
    'impactClassification', correction.impact_classification,
    'impactReasons', correction.impact_reasons,
    'impactRulesVersion', correction.impact_rules_version,
    'requestedAt', correction.created_at,
    'dispute', case when dispute_row.id is null then null else jsonb_build_object(
      'id', dispute_row.id, 'companyId', dispute_row.company_id, 'branchId', dispute_row.branch_id,
      'employeeId', dispute_row.employee_id, 'status', dispute_row.status, 'createdAt', dispute_row.created_at
    ) end,
    'evidence', evidence_value,
    'statements', case when dispute_row.id is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.statement_kind,
        'statement', s.statement, 'createdAt', s.created_at) order by s.created_at, s.id)
      from public.attendance_dispute_statements s where s.dispute_id = dispute_row.id
    ), '[]'::jsonb) end
  ) into result;
  return result;
end;
$$;
revoke all on function public.get_attendance_dispute(uuid) from public, anon, service_role;
grant execute on function public.get_attendance_dispute(uuid) to authenticated;

comment on table public.attendance_disputes is 'Worker disputes over immutable attendance adjustment requests; status stays open until an independent authority is designed.';
comment on table public.attendance_dispute_statements is 'Append-only authenticated worker statements and clarifications; statement text is excluded from audit payloads.';
comment on function public.get_attendance_dispute(uuid) is 'Returns the correction snapshot before filing and append-only dispute data afterward, only to the linked active worker or an authenticated attendance.read principal in the historical branch/company.';
comment on function public.submit_attendance_dispute(uuid,text,uuid) is 'Creates one worker-owned dispute and immutable initial statement using the authenticated employee identity.';
comment on function public.add_attendance_dispute_statement(uuid,text,uuid) is 'Appends an immutable worker clarification with request idempotency and server-side rate limiting.';
