-- QR-050.1: let an authenticated Owner use the existing scanner while binding
-- each browser device to the Owner membership and selected active branch.
begin;

alter table public.authorized_devices
  add column owner_membership_id uuid,
  add constraint authorized_devices_owner_membership_fk
    foreign key (company_id, owner_membership_id)
    references public.company_memberships(company_id, id) on delete restrict;

alter table public.authorized_devices
  drop constraint authorized_devices_device_type_check,
  add constraint authorized_devices_device_type_check
    check (device_type in ('supervisor', 'owner_scanner', 'autonomous_terminal')),
  drop constraint authorized_devices_identity_type_check,
  add constraint authorized_devices_identity_type_check check (
    (device_type = 'supervisor' and membership_id is not null and owner_membership_id is null)
    or (device_type = 'owner_scanner' and membership_id is null and owner_membership_id is not null)
    or (device_type = 'autonomous_terminal' and membership_id is null and owner_membership_id is null)
  );

-- Keep human scanner authorization in one security-definer check. Supervisor
-- devices retain their assignment requirements; Owner devices require the
-- authenticated, active Owner membership that owns the device.
create or replace function private.scanner_device(p_company_id uuid, p_device_token text)
returns table(device_id uuid, membership_id uuid, branch_id uuid)
language sql security definer set search_path = '' as $$
  select d.id, coalesce(d.membership_id, d.owner_membership_id), d.branch_id
  from public.authorized_devices d
  join private.device_token_hashes h on h.device_id=d.id
  join public.branches b on b.company_id=d.company_id and b.id=d.branch_id and b.active
  left join public.company_memberships supervisor_membership
    on d.device_type='supervisor'
   and supervisor_membership.company_id=d.company_id
   and supervisor_membership.id=d.membership_id
  left join public.supervisors s
    on s.company_id=d.company_id and s.membership_id=d.membership_id
  left join public.company_memberships owner_membership
    on d.device_type='owner_scanner'
   and owner_membership.company_id=d.company_id
   and owner_membership.id=d.owner_membership_id
  where d.company_id=p_company_id and d.active and d.revoked_at is null
    and h.token_hash=extensions.digest(convert_to(p_device_token,'UTF8'),'sha256')
    and private.has_company_permission(d.company_id,'attendance.scan')
    and (
      (d.device_type='supervisor'
        and supervisor_membership.user_id=(select auth.uid())
        and supervisor_membership.active and supervisor_membership.role='supervisor'
        and s.membership_id is not null
        and exists(select 1 from public.supervisor_branches sb where sb.company_id=d.company_id
          and sb.membership_id=d.membership_id and sb.branch_id=d.branch_id))
      or
      (d.device_type='owner_scanner'
        and owner_membership.user_id=(select auth.uid())
        and owner_membership.active and owner_membership.role='owner')
    )
  limit 1
$$;
revoke all on function private.scanner_device(uuid,text) from public,anon,authenticated,service_role;

create function public.get_owner_scanner_context(
  p_company_id uuid,
  p_branch_id uuid default null,
  p_device_token text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_owner_membership uuid;
  v_device_id uuid;
  v_device_branch uuid;
  result jsonb;
begin
  select m.id into v_owner_membership
  from public.company_memberships m
  where m.company_id=p_company_id and m.user_id=(select auth.uid())
    and m.role='owner' and m.active
    and private.has_company_permission(m.company_id,'attendance.scan')
  limit 1;
  if v_owner_membership is null then
    raise exception 'owner scanner access denied' using errcode='42501';
  end if;

  if p_branch_id is not null and p_device_token is not null then
    select sd.device_id,sd.branch_id into v_device_id,v_device_branch
    from private.scanner_device(p_company_id,p_device_token) sd
    where sd.membership_id=v_owner_membership and sd.branch_id=p_branch_id
    limit 1;
  end if;

  select jsonb_build_object(
    'companyId',c.id,
    'companyName',c.name,
    'supervisorName','Propietario',
    'actorRole','owner',
    'authorized',v_device_id is not null,
    'deviceId',v_device_id,
    'branchId',v_device_branch,
    'branchName',db.name,
    'timezone',db.timezone,
    'branches',coalesce((
      select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'timezone',b.timezone) order by b.name)
      from public.branches b where b.company_id=c.id and b.active
    ),'[]'::jsonb),
    'recentMovements',coalesce((
      select jsonb_agg(jsonb_build_object('employeeName',x.employee_name,'eventType',x.event_type,'occurredAt',x.occurred_at)
        order by x.occurred_at desc)
      from (
        select trim(concat_ws(' ',e.first_name,e.last_name)) as employee_name,ev.event_type,ev.occurred_at
        from public.attendance_events ev
        join public.attendance_sessions s on s.company_id=ev.company_id and s.id=ev.session_id
        join public.employees e on e.company_id=s.company_id and e.id=s.employee_id
        where ev.company_id=p_company_id and ev.recorded_by=(select auth.uid())
          and ev.device_id=v_device_id and ev.occurred_at>=clock_timestamp()-interval '7 days'
        order by ev.occurred_at desc limit 10
      ) x
    ),'[]'::jsonb)
  ) into result
  from public.companies c
  left join public.branches db on db.company_id=c.id and db.id=v_device_branch
  where c.id=p_company_id;
  if result is null then raise exception 'company unavailable' using errcode='42501'; end if;
  return result;
end
$$;
revoke all on function public.get_owner_scanner_context(uuid,uuid,text) from public,anon,service_role;
grant execute on function public.get_owner_scanner_context(uuid,uuid,text) to authenticated;

create function public.ensure_owner_scanner_device(
  p_company_id uuid,p_branch_id uuid,p_label text,p_device_token text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare owner_membership uuid; device uuid; v_token_hash bytea;
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required' using errcode='42501';
  end if;
  if p_device_token is null or p_device_token !~ '^[A-Za-z0-9_-]{32,128}$'
     or trim(coalesce(p_label,''))='' or length(trim(p_label))>100 then
    raise exception 'invalid scanner device' using errcode='22023';
  end if;
  select m.id into owner_membership from public.company_memberships m
    where m.company_id=p_company_id and m.user_id=(select auth.uid())
      and m.role='owner' and m.active
      and private.has_company_permission(m.company_id,'attendance.scan')
    for share;
  if owner_membership is null then raise exception 'owner scanner access denied' using errcode='42501'; end if;
  perform 1 from public.branches b where b.company_id=p_company_id and b.id=p_branch_id and b.active for key share;
  if not found then raise exception 'active branch not found' using errcode='P0002'; end if;
  v_token_hash:=extensions.digest(convert_to(p_device_token,'UTF8'),'sha256');
  select d.id into device from public.authorized_devices d
    join private.device_token_hashes h on h.device_id=d.id
    where h.token_hash=v_token_hash and d.company_id=p_company_id and d.branch_id=p_branch_id
      and d.owner_membership_id=owner_membership and d.device_type='owner_scanner'
      and d.active and d.revoked_at is null;
  if device is null then
    if exists(select 1 from private.device_token_hashes h where h.token_hash=v_token_hash) then
      raise exception 'scanner token already bound' using errcode='23505';
    end if;
    insert into public.authorized_devices(company_id,branch_id,membership_id,owner_membership_id,label,device_type)
      values(p_company_id,p_branch_id,null,owner_membership,trim(p_label),'owner_scanner') returning id into device;
    insert into private.device_token_hashes(device_id,token_hash) values(device,v_token_hash);
    insert into public.audit_log(company_id,actor_user_id,action,entity_table,entity_id,after_data)
      values(p_company_id,(select auth.uid()),'OWNER_SCANNER_DEVICE_AUTHORIZED','authorized_devices',device,
        jsonb_build_object('branchId',p_branch_id,'label',trim(p_label),'deviceType','owner_scanner'));
  end if;
  return jsonb_build_object('deviceId',device,'branchId',p_branch_id,'authorized',true);
end
$$;
revoke all on function public.ensure_owner_scanner_device(uuid,uuid,text,text) from public,anon,service_role;
grant execute on function public.ensure_owner_scanner_device(uuid,uuid,text,text) to authenticated;

-- Preserve the attendance state machine while allowing the device verifier to
-- resolve either a Supervisor assignment or the Owner's own authorized device.
create or replace function private.record_attendance_event(
 p_company_id uuid,p_employee_qr_token text,p_device_token text,p_event public.attendance_event_type,
 p_idempotency_key uuid,p_break_rule_id uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare event_id uuid; device uuid; device_branch uuid; emp uuid; sess uuid; hash_qr bytea;
begin
 if p_event not in ('clock_in','break_start','break_end','clock_out') then raise exception 'unsupported event'; end if;
 hash_qr:=extensions.digest(convert_to(p_employee_qr_token,'UTF8'),'sha256');
 if (select auth.uid()) is null then
  select t.device_id,t.branch_id into device,device_branch from private.autonomous_terminal_context(p_company_id,p_device_token) t;
  if device is null then raise exception 'unauthorized autonomous terminal' using errcode='42501'; end if;
 else
  select sd.device_id,sd.branch_id into device,device_branch
    from private.scanner_device(p_company_id,p_device_token) sd;
  if device is null then raise exception 'unauthorized attendance scanner device' using errcode='42501'; end if;
 end if;
 select q.employee_id into emp from private.employee_qr_tokens q join public.employees e on e.id=q.employee_id
  where e.company_id=p_company_id and e.active and q.revoked_at is null
    and q.token_hash=hash_qr;
 if emp is null then raise exception 'invalid employee QR token' using errcode='42501'; end if;
 if not exists(select 1 from public.employees e where e.company_id=p_company_id and e.id=emp and e.branch_id=device_branch) then
  raise exception 'employee branch access denied' using errcode='42501';
 end if;
 if p_event='clock_in' then
  insert into public.attendance_sessions(company_id,employee_id,branch_id,assignment_id,labor_rule_set_id,
    local_work_date,timezone,scheduled_start_at,scheduled_end_at,scheduled_minutes,
    late_tolerance_minutes,early_departure_tolerance_minutes)
   select p_company_id,emp,d.branch_id,a.id,lr.id,local.local_day,b.timezone,
    case when a.template_id is null then
      case when a.planned_start_local is null then null else (local.local_day+a.planned_start_local) at time zone b.timezone end
     else case when a.day_start is null then null else (local.local_day+a.day_start) at time zone b.timezone end end,
    case when a.template_id is null then
      case when a.planned_end_local is null then null else ((local.local_day + case when a.planned_end_local<=a.planned_start_local then 1 else 0 end)+a.planned_end_local) at time zone b.timezone end
     else case when a.day_end is null then null else ((local.local_day + case when a.day_end<=a.day_start then 1 else 0 end)+a.day_end) at time zone b.timezone end end,
    case when a.template_id is null then a.planned_minutes else a.day_minutes end,
    greatest(coalesce(a.day_entry_tolerance_minutes,0),coalesce(lr.late_grace_minutes,0)),
    coalesce(lr.early_departure_grace_minutes,0)
   from public.authorized_devices d join public.branches b on b.company_id=d.company_id and b.id=d.branch_id
   cross join lateral (select (clock_timestamp() at time zone b.timezone)::date as local_day) local
   left join lateral (
     select x.*,sd.start_local as day_start,sd.end_local as day_end,sd.scheduled_minutes as day_minutes,
       t.entry_tolerance_minutes as day_entry_tolerance_minutes
     from public.schedule_assignments x
     left join public.schedule_templates t on t.company_id=x.company_id and t.id=x.template_id
     left join public.schedule_template_days sd on sd.company_id=x.company_id
       and sd.template_id=x.template_id and sd.iso_weekday=extract(isodow from local.local_day)::smallint
     where x.company_id=p_company_id and x.employee_id=emp and x.branch_id=d.branch_id
       and x.starts_on<=local.local_day and (x.ends_on is null or x.ends_on>=local.local_day)
     order by x.starts_on desc limit 1
   ) a on true
   left join lateral (select r.id,
      case when r.settings->>'lateGraceMinutes' ~ '^[0-9]{1,4}$'
        then least(1440,(r.settings->>'lateGraceMinutes')::integer)::smallint else 0::smallint end as late_grace_minutes,
      case when r.settings->>'earlyDepartureGraceMinutes' ~ '^[0-9]{1,4}$'
        then least(1440,(r.settings->>'earlyDepartureGraceMinutes')::integer)::smallint else 0::smallint end as early_departure_grace_minutes
     from public.labor_rule_sets r where r.company_id=p_company_id
      and r.effective_from<=local.local_day and (r.effective_to is null or r.effective_to>=local.local_day)
      order by r.effective_from desc limit 1) lr on true
   where d.id=device returning id into sess;
 else
  select id into sess from public.attendance_sessions
   where company_id=p_company_id and employee_id=emp and status='open' for update;
  if sess is null then raise exception 'no open attendance session' using errcode='23514'; end if;
 end if;
 insert into public.attendance_events(company_id,session_id,event_type,recorded_by,device_id,idempotency_key,metadata)
 values(p_company_id,sess,p_event,(select auth.uid()),device,p_idempotency_key,
   case when p_break_rule_id is null then '{}'::jsonb else jsonb_build_object('break_rule_id',p_break_rule_id) end)
 returning id into event_id;
 if p_event='break_start' and p_break_rule_id is not null then
  update public.attendance_breaks set break_rule_id=p_break_rule_id,
    counts_as_work=(select counts_as_work from public.break_rules where id=p_break_rule_id and company_id=p_company_id)
   where start_event_id=event_id;
 end if;
 return event_id;
end $$;
revoke all on function private.record_attendance_event(uuid,text,text,public.attendance_event_type,uuid,uuid) from public,anon,authenticated,service_role;

create or replace function private.enforce_attendance_event_actor_source()
returns trigger language plpgsql security definer set search_path = '' as $$
declare source_type text; owner_user uuid;
begin
  select d.device_type,m.user_id into source_type,owner_user
  from public.authorized_devices d
  left join public.company_memberships m
    on d.device_type='owner_scanner'
   and m.company_id=d.company_id and m.id=d.owner_membership_id
  where d.company_id=new.company_id and d.id=new.device_id;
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
revoke all on function private.enforce_attendance_event_actor_source() from public,anon,authenticated,service_role;

select pg_catalog.pg_notify('pgrst','reload schema');
commit;
