-- QR-073.9: route direct-attendance events through the existing inbox.
begin;

alter table public.attendance_notifications
  alter column adjustment_id drop not null,
  add column session_id uuid;

alter table public.attendance_notifications
  add constraint attendance_notifications_session_fk
    foreign key (company_id, session_id) references public.attendance_sessions(company_id, id) on delete restrict,
  drop constraint attendance_notifications_source_table_check,
  add constraint attendance_notifications_source_table_check
    check (source_table in ('attendance_adjustments','attendance_disputes','attendance_dispute_statements',
      'attendance_correction_responses','attendance_correction_resolutions',
      'attendance_owner_direct_entries','attendance_owner_direct_acknowledgements')),
  drop constraint attendance_notifications_event_type_check,
  add constraint attendance_notifications_event_type_check
    check (event_type in ('request_created','request_reviewed','dispute_opened','dispute_statement_added',
      'agreement_accepted','agreement_rejected','correction_applied','proposal_superseded',
      'owner_direct_recorded','owner_direct_acknowledged')),
  add constraint attendance_notifications_direct_session_check check (
    (source_table in ('attendance_owner_direct_entries','attendance_owner_direct_acknowledgements')
      and adjustment_id is null and session_id is not null)
    or (source_table not in ('attendance_owner_direct_entries','attendance_owner_direct_acknowledgements')
      and session_id is null)
  ),
  add constraint attendance_notifications_direct_event_check check (
    (source_table='attendance_owner_direct_entries' and event_type='owner_direct_recorded')
    or (source_table='attendance_owner_direct_acknowledgements' and event_type='owner_direct_acknowledged')
    or source_table not in ('attendance_owner_direct_entries','attendance_owner_direct_acknowledgements')
  );

create index attendance_notifications_session_recent
  on public.attendance_notifications(company_id, session_id, created_at desc)
  where session_id is not null;

create or replace function private.guard_attendance_notification_read()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or old.recipient_user_id is distinct from (select auth.uid())
    or new.id is distinct from old.id or new.recipient_user_id is distinct from old.recipient_user_id
    or new.company_id is distinct from old.company_id or new.branch_id is distinct from old.branch_id
    or new.employee_id is distinct from old.employee_id or new.adjustment_id is distinct from old.adjustment_id
    or new.session_id is distinct from old.session_id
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

create function private.notify_owner_direct_attendance()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  direct_entry public.attendance_owner_direct_entries%rowtype;
  notification_event text;
  notification_source text;
begin
  if tg_table_name = 'attendance_owner_direct_entries' then
    direct_entry := new;
    notification_event := 'owner_direct_recorded';
    notification_source := 'attendance_owner_direct_entries';

    -- A completed direct capture is an actionable Employee inbox item.
    insert into public.attendance_notifications(recipient_user_id,company_id,branch_id,employee_id,
      adjustment_id,session_id,source_table,source_id,event_type,required_permission)
    select e.auth_user_id,new.company_id,new.branch_id,new.employee_id,null,new.session_id,
      notification_source,new.id,notification_event,'employee.self'
    from public.employees e
    join public.company_memberships m on m.company_id=e.company_id and m.user_id=e.auth_user_id
    where e.company_id=new.company_id and e.id=new.employee_id and e.active
      and e.auth_user_id is not null and m.role='employee' and m.active
    on conflict (recipient_user_id,source_table,source_id,event_type) do nothing;
  elsif tg_table_name = 'attendance_owner_direct_acknowledgements' then
    select e.* into direct_entry from public.attendance_owner_direct_entries e
    where e.company_id=new.company_id and e.session_id=new.session_id
      and e.employee_id=new.employee_id and e.record_version=new.record_version
      and e.record_hash=new.record_hash;
    if not found then
      raise exception 'direct attendance acknowledgement source is unavailable' using errcode='23503';
    end if;
    notification_event := 'owner_direct_acknowledged';
    notification_source := 'attendance_owner_direct_acknowledgements';

    -- Notify only active company/branch managers who can currently read attendance.
    insert into public.attendance_notifications(recipient_user_id,company_id,branch_id,employee_id,
      adjustment_id,session_id,source_table,source_id,event_type,required_permission)
    select m.user_id,new.company_id,direct_entry.branch_id,new.employee_id,null,new.session_id,
      notification_source,new.id,notification_event,'attendance.read'
    from public.company_memberships m
    join public.role_permissions rp on rp.role=m.role and rp.permission_code='attendance.read'
    where m.company_id=new.company_id and m.active and m.role in ('owner','admin','supervisor')
      and m.user_id is distinct from new.actor_user_id
      and coalesce((select o.allowed from public.membership_permission_overrides o
        where o.company_id=m.company_id and o.membership_id=m.id and o.permission_code='attendance.read'),true)
      and (
        (m.role in ('owner','admin') and exists (
          select 1 from public.role_permissions crp where crp.role=m.role and crp.permission_code='company.read'
          and coalesce((select co.allowed from public.membership_permission_overrides co
            where co.company_id=m.company_id and co.membership_id=m.id and co.permission_code='company.read'),true)
        ))
        or exists (select 1 from public.supervisor_branches sb
          where sb.company_id=m.company_id and sb.membership_id=m.id and sb.branch_id=direct_entry.branch_id)
      )
    on conflict (recipient_user_id,source_table,source_id,event_type) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function private.notify_owner_direct_attendance() from public,anon,authenticated,service_role;

create trigger attendance_owner_direct_employee_notification
  after insert on public.attendance_owner_direct_entries
  for each row execute function private.notify_owner_direct_attendance();
create trigger attendance_owner_direct_owner_notification
  after insert on public.attendance_owner_direct_acknowledgements
  for each row execute function private.notify_owner_direct_attendance();

comment on column public.attendance_notifications.session_id is
  'Session target for Owner direct attendance events; null for existing correction and dispute notifications.';
comment on function private.notify_owner_direct_attendance() is
  'Delivers direct-record and exact Employee acknowledgement events into the existing recipient-scoped attendance inbox.';

commit;
