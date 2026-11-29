-- Internal, privacy-minimal notifications tied to immutable QR-020/022 actions.
-- Recipients are snapshotted for delivery; read access is re-authorized on every query.
create table public.attendance_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete restrict,
  branch_id uuid not null,
  employee_id uuid not null,
  adjustment_id uuid not null references public.attendance_adjustments(id) on delete restrict,
  source_table text not null check (source_table in ('attendance_adjustments','attendance_disputes','attendance_dispute_statements')),
  source_id uuid not null,
  event_type text not null check (event_type in ('request_created','request_reviewed','dispute_opened','dispute_statement_added')),
  required_permission text not null check (required_permission in ('employee.self','attendance.read','attendance.review_adjustments')),
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  unique (recipient_user_id, source_table, source_id, event_type),
  foreign key (company_id, branch_id) references public.branches(company_id, id) on delete restrict,
  foreign key (company_id, employee_id) references public.employees(company_id, id) on delete restrict
);
create index attendance_notifications_recipient_recent
  on public.attendance_notifications(recipient_user_id, created_at desc, id desc);
create index attendance_notifications_unread_recent
  on public.attendance_notifications(recipient_user_id, created_at desc, id desc) where read_at is null;

alter table public.attendance_notifications enable row level security;
revoke all on public.attendance_notifications from public, anon, authenticated, service_role;
grant select, update on public.attendance_notifications to authenticated;

create or replace function private.user_can_access_attendance_notification(
  p_notification_id uuid, p_user_id uuid
) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare n public.attendance_notifications%rowtype;
begin
  if p_user_id is null or p_user_id is distinct from (select auth.uid()) then return false; end if;
  select * into n from public.attendance_notifications where id = p_notification_id;
  if not found or n.recipient_user_id <> p_user_id then return false; end if;
  if n.required_permission = 'employee.self' then
    return exists (
      select 1 from public.employees e join public.company_memberships m
        on m.company_id = e.company_id and m.user_id = e.auth_user_id
      where e.company_id = n.company_id and e.id = n.employee_id and e.auth_user_id = p_user_id and e.active
        and m.role = 'employee' and m.active
    );
  end if;
  return exists (
    select 1 from public.company_memberships m
    join public.role_permissions rp on rp.role = m.role and rp.permission_code = n.required_permission
    where m.company_id = n.company_id and m.user_id = p_user_id and m.active
      and m.role in ('owner','admin','supervisor')
      and coalesce((select o.allowed from public.membership_permission_overrides o
        where o.company_id = m.company_id and o.membership_id = m.id and o.permission_code = n.required_permission), true)
      and (
        (m.role in ('owner','admin') and exists (
          select 1 from public.role_permissions crp where crp.role = m.role and crp.permission_code = 'company.read'
          and coalesce((select co.allowed from public.membership_permission_overrides co
            where co.company_id = m.company_id and co.membership_id = m.id and co.permission_code = 'company.read'), true)
        ))
        or exists (select 1 from public.supervisor_branches sb where sb.company_id = m.company_id
          and sb.membership_id = m.id and sb.branch_id = n.branch_id)
      )
  );
end;
$$;
revoke all on function private.user_can_access_attendance_notification(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function private.user_can_access_attendance_notification(uuid,uuid) to authenticated;

create policy attendance_notifications_read_own on public.attendance_notifications
  for select to authenticated using (recipient_user_id = (select auth.uid())
    and private.user_can_access_attendance_notification(id, (select auth.uid())));
create policy attendance_notifications_mark_own on public.attendance_notifications
  for update to authenticated using (recipient_user_id = (select auth.uid())
    and private.user_can_access_attendance_notification(id, (select auth.uid())))
  with check (recipient_user_id = (select auth.uid())
    and private.user_can_access_attendance_notification(id, (select auth.uid())));

create or replace function private.guard_attendance_notification_read()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or old.recipient_user_id is distinct from (select auth.uid())
    or new.id is distinct from old.id or new.recipient_user_id is distinct from old.recipient_user_id
    or new.company_id is distinct from old.company_id or new.branch_id is distinct from old.branch_id
    or new.employee_id is distinct from old.employee_id or new.adjustment_id is distinct from old.adjustment_id
    or new.source_table is distinct from old.source_table or new.source_id is distinct from old.source_id
    or new.event_type is distinct from old.event_type or new.required_permission is distinct from old.required_permission
    or new.created_at is distinct from old.created_at or old.read_at is not null or new.read_at is null then
    raise exception 'only the recipient may mark an unread notification as read' using errcode = '42501';
  end if;
  new.read_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function private.guard_attendance_notification_read() from public, anon, authenticated, service_role;
create trigger attendance_notification_read_guard before update on public.attendance_notifications
  for each row execute function private.guard_attendance_notification_read();

create or replace function private.deliver_attendance_notification(
  p_company_id uuid, p_branch_id uuid, p_employee_id uuid, p_adjustment_id uuid,
  p_source_table text, p_source_id uuid, p_event_type text, p_admin_permission text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  -- The affected active employee receives only events caused by other actors.
  insert into public.attendance_notifications(recipient_user_id, company_id, branch_id, employee_id,
    adjustment_id, source_table, source_id, event_type, required_permission)
  select e.auth_user_id, p_company_id, p_branch_id, p_employee_id, p_adjustment_id,
    p_source_table, p_source_id, p_event_type, 'employee.self'
  from public.employees e join public.company_memberships m
    on m.company_id = e.company_id and m.user_id = e.auth_user_id
  where e.company_id = p_company_id and e.id = p_employee_id and e.active
    and e.auth_user_id is not null and e.auth_user_id is distinct from (select auth.uid())
    and m.role = 'employee' and m.active
  on conflict (recipient_user_id, source_table, source_id, event_type) do nothing;

  -- Admin/supervisor recipients must have the event's permission and current branch scope.
  insert into public.attendance_notifications(recipient_user_id, company_id, branch_id, employee_id,
    adjustment_id, source_table, source_id, event_type, required_permission)
  select m.user_id, p_company_id, p_branch_id, p_employee_id, p_adjustment_id,
    p_source_table, p_source_id, p_event_type, p_admin_permission
  from public.company_memberships m
  join public.role_permissions rp on rp.role = m.role and rp.permission_code = p_admin_permission
  where m.company_id = p_company_id and m.active and m.role in ('owner','admin','supervisor')
    and m.user_id is distinct from (select auth.uid())
    and coalesce((select o.allowed from public.membership_permission_overrides o
      where o.company_id = m.company_id and o.membership_id = m.id and o.permission_code = p_admin_permission), true)
    and (
      (m.role in ('owner','admin') and exists (
        select 1 from public.role_permissions crp where crp.role = m.role and crp.permission_code = 'company.read'
        and coalesce((select co.allowed from public.membership_permission_overrides co
          where co.company_id = m.company_id and co.membership_id = m.id and co.permission_code = 'company.read'), true)
      ))
      or exists (select 1 from public.supervisor_branches sb where sb.company_id = m.company_id
        and sb.membership_id = m.id and sb.branch_id = p_branch_id)
    )
  on conflict (recipient_user_id, source_table, source_id, event_type) do nothing;
end;
$$;
revoke all on function private.deliver_attendance_notification(uuid,uuid,uuid,uuid,text,uuid,text,text) from public, anon, authenticated, service_role;

create or replace function private.notify_attendance_adjustment_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare branch_value uuid;
begin
  select s.branch_id into branch_value from public.attendance_sessions s
    where s.company_id = new.company_id and s.id = new.session_id;
  if branch_value is null then return new; end if;
  if tg_op = 'INSERT' then
    perform private.deliver_attendance_notification(new.company_id, branch_value, new.employee_id, new.id,
      'attendance_adjustments', new.id, 'request_created', 'attendance.review_adjustments');
  elsif new.status is distinct from old.status then
    perform private.deliver_attendance_notification(new.company_id, branch_value, new.employee_id, new.id,
      'attendance_adjustments', new.id, 'request_reviewed', 'attendance.review_adjustments');
  end if;
  return new;
end;
$$;
revoke all on function private.notify_attendance_adjustment_activity() from public, anon, authenticated, service_role;
create trigger attendance_adjustment_notification_insert after insert on public.attendance_adjustments
  for each row execute function private.notify_attendance_adjustment_activity();
create trigger attendance_adjustment_notification_review after update of status on public.attendance_adjustments
  for each row execute function private.notify_attendance_adjustment_activity();

create or replace function private.notify_attendance_dispute_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare adjustment_value uuid; branch_value uuid; employee_value uuid;
begin
  if tg_table_name = 'attendance_disputes' then
    perform private.deliver_attendance_notification(new.company_id, new.branch_id, new.employee_id, new.adjustment_id,
      'attendance_disputes', new.id, 'dispute_opened', 'attendance.read');
  else
    select d.adjustment_id, d.branch_id, d.employee_id into adjustment_value, branch_value, employee_value
      from public.attendance_disputes d where d.id = new.dispute_id;
    if branch_value is not null then
      perform private.deliver_attendance_notification(new.company_id, branch_value, employee_value, adjustment_value,
        'attendance_dispute_statements', new.id, 'dispute_statement_added', 'attendance.read');
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.notify_attendance_dispute_activity() from public, anon, authenticated, service_role;
create trigger attendance_dispute_notification after insert on public.attendance_disputes
  for each row execute function private.notify_attendance_dispute_activity();
create trigger attendance_dispute_statement_notification after insert on public.attendance_dispute_statements
  for each row execute function private.notify_attendance_dispute_activity();

comment on table public.attendance_notifications is 'Privacy-minimal internal notifications referencing QR-020/022 events; notifications are not consent, decisions, or attendance changes.';
