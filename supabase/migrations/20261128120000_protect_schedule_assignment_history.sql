-- Keep assignment history writable only through the scoped transactional RPC.
-- A newly assigned schedule cannot claim dates before the branch's current day.
revoke insert, update, delete on public.schedule_assignments from authenticated;

create or replace function public.assign_employee_schedule(
  p_company_id uuid,
  p_employee_ids uuid[],
  p_template_id uuid,
  p_branch_id uuid,
  p_starts_on date,
  p_ends_on date default null
) returns setof public.schedule_assignments
language plpgsql security definer set search_path = '' as $$
declare
  employee uuid;
  branch_timezone text;
  branch_today date;
  first_day public.schedule_template_days%rowtype;
  template_row public.schedule_templates%rowtype;
  new_assignment public.schedule_assignments%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_starts_on is null or (p_ends_on is not null and p_ends_on < p_starts_on) then
    raise exception 'invalid assignment dates' using errcode = '22023';
  end if;
  if p_employee_ids is null or cardinality(p_employee_ids) = 0 then
    raise exception 'at least one employee is required' using errcode = '22023';
  end if;
  if cardinality(p_employee_ids) <> (select count(distinct x) from unnest(p_employee_ids) x) then
    raise exception 'duplicate employee ids are not allowed' using errcode = '22023';
  end if;
  if not private.can_manage_branch(p_company_id, p_branch_id, 'schedules.manage') then
    raise exception 'schedule management permission required' using errcode = '42501';
  end if;

  select b.timezone into branch_timezone from public.branches b
    where b.company_id = p_company_id and b.id = p_branch_id and b.active;
  if not found then
    raise exception 'active schedule branch not found' using errcode = '23503';
  end if;
  branch_today := (clock_timestamp() at time zone branch_timezone)::date;
  if p_starts_on < branch_today then
    raise exception 'schedule assignments cannot start in the past' using errcode = '23514';
  end if;

  select * into template_row from public.schedule_templates t
    where t.company_id = p_company_id and t.id = p_template_id
      and t.branch_id = p_branch_id and t.active;
  if not found then raise exception 'active schedule template not found' using errcode = '23503'; end if;
  if p_starts_on < template_row.effective_from or
     (template_row.effective_to is not null and
       (p_starts_on > template_row.effective_to or coalesce(p_ends_on, template_row.effective_to) > template_row.effective_to)) then
    raise exception 'assignment dates must be within the schedule validity period' using errcode = '23514';
  end if;

  select d.* into first_day from public.schedule_template_days d
    where d.company_id = p_company_id and d.template_id = p_template_id
    order by d.iso_weekday limit 1;
  if not found then raise exception 'schedule template has no working days' using errcode = '23514'; end if;

  foreach employee in array p_employee_ids loop
    perform 1 from public.employees e where e.company_id = p_company_id
      and e.id = employee and e.active for update;
    if not found then raise exception 'active employee not found' using errcode = '23503'; end if;

    if exists (
      select 1 from public.schedule_assignments a
      where a.company_id = p_company_id and a.employee_id = employee
        and a.starts_on < p_starts_on
        and (a.ends_on is null or a.ends_on >= p_starts_on)
        and p_starts_on <= branch_today
    ) then
      raise exception 'a schedule already covers this date; changes must begin on a future date'
        using errcode = '23514';
    end if;

    if exists (
      select 1 from public.schedule_assignments a
      where a.company_id = p_company_id and a.employee_id = employee
        and a.starts_on < p_starts_on
        and (a.ends_on is null or a.ends_on >= p_starts_on)
        and not private.can_manage_branch(a.company_id, a.branch_id, 'schedules.manage')
    ) then
      raise exception 'schedule management permission required for the prior branch'
        using errcode = '42501';
    end if;

    if exists (select 1 from public.schedule_assignments a
        where a.company_id = p_company_id and a.employee_id = employee
          and a.starts_on >= p_starts_on
          and a.starts_on <= coalesce(p_ends_on, 'infinity'::date)) then
      raise exception 'a future assignment overlaps; change its dates first'
        using errcode = '23P01';
    end if;

    update public.schedule_assignments a set ends_on = p_starts_on - 1
      where a.company_id = p_company_id and a.employee_id = employee
        and a.starts_on < p_starts_on
        and (a.ends_on is null or a.ends_on >= p_starts_on);

    insert into public.schedule_assignments(
      company_id, employee_id, template_id, branch_id, starts_on, ends_on,
      timezone, kind, planned_start_local, planned_end_local, planned_minutes
    ) values (
      p_company_id, employee, p_template_id, p_branch_id, p_starts_on, p_ends_on,
      branch_timezone, template_row.kind, first_day.start_local, first_day.end_local, first_day.scheduled_minutes
    ) returning * into new_assignment;
    return next new_assignment;
  end loop;
  return;
end
$$;

revoke all on function public.assign_employee_schedule(uuid, uuid[], uuid, uuid, date, date) from public, anon;
grant execute on function public.assign_employee_schedule(uuid, uuid[], uuid, uuid, date, date) to authenticated;

create or replace function private.guard_assigned_break_rule_immutability()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1
    from public.schedule_template_breaks sb
    join public.schedule_template_days d
      on d.company_id = sb.company_id and d.id = sb.template_day_id
    join public.schedule_assignments a
      on a.company_id = d.company_id and a.template_id = d.template_id
    where sb.company_id = old.company_id and sb.break_rule_id = old.id
  ) and (new.company_id, new.code, new.name, new.effective_from, new.effective_to,
         new.counts_as_work, new.required, new.max_minutes, new.requires_qr)
      is distinct from
      (old.company_id, old.code, old.name, old.effective_from, old.effective_to,
       old.counts_as_work, old.required, old.max_minutes, old.requires_qr) then
    raise exception 'break rules used by assigned schedules are immutable; create a new schedule revision'
      using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger break_rules_immutable_after_schedule_assignment
  before update on public.break_rules
  for each row execute function private.guard_assigned_break_rule_immutability();

drop trigger schedule_template_days_immutable_after_assignment on public.schedule_template_days;
create trigger schedule_template_days_immutable_after_assignment
  before insert or update or delete on public.schedule_template_days
  for each row execute function private.guard_assigned_template_day_immutability();

drop trigger schedule_template_breaks_immutable_after_assignment on public.schedule_template_breaks;
create trigger schedule_template_breaks_immutable_after_assignment
  before insert or update or delete on public.schedule_template_breaks
  for each row execute function private.guard_assigned_template_break_immutability();

comment on function public.assign_employee_schedule(uuid, uuid[], uuid, uuid, date, date)
  is 'Creates forward-dated employee schedule assignments after validating authenticated permission and branch scope; assignment rows are not directly writable by application roles.';
