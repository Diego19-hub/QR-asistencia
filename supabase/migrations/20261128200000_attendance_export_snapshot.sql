-- QR-032: export data and labor metrics from one PostgreSQL statement snapshot.
-- The function is SECURITY INVOKER: table RLS and the caller's grants remain active.
create or replace function public.attendance_export_snapshot(
  p_company_id uuid,
  p_from date,
  p_to date,
  p_branch_id uuid default null,
  p_employee_id uuid default null,
  p_employee_status text default 'all',
  p_status text default 'all',
  p_own boolean default false
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  actor uuid := auth.uid();
  employee_scope uuid := p_employee_id;
  employee_ids uuid[];
  session_count bigint;
  event_count bigint;
  exception_count bigint;
  overtime_count bigint;
  summary_value jsonb;
  session_rows jsonb;
  event_rows jsonb;
  break_rows jsonb;
  overtime_rows jsonb;
  exception_rows jsonb;
  from_date date := p_from;
begin
  if actor is null or p_company_id is null or p_to is null or (p_from is not null and p_from > p_to)
    or p_employee_status not in ('all','active','inactive')
    or p_status not in ('all','open','closed','incomplete','unscheduled','incidents') then
    raise exception 'invalid export scope' using errcode='22023';
  end if;

  if p_own then
    select array_agg(x.id) into employee_ids from (
      select e.id from public.employees e join public.company_memberships m
        on m.company_id=e.company_id and m.user_id=actor and m.active and m.role='employee'
       where e.company_id=p_company_id and e.auth_user_id=actor and e.active limit 2
    ) x;
    if coalesce(cardinality(employee_ids),0)<>1 then raise exception 'own employee profile is ambiguous' using errcode='42501'; end if;
    employee_scope := employee_ids[1];
    if (p_employee_id is not null and p_employee_id<>employee_scope)
      or p_branch_id is not null then
      raise exception 'own export scope denied' using errcode='42501';
    end if;
  else
    if not private.has_company_permission(p_company_id,'reports.read')
      or not private.has_company_permission(p_company_id,'attendance.read') then
      raise exception 'export permission denied' using errcode='42501';
    end if;
    if p_employee_id is not null and not exists (
      select 1 from public.employees e where e.company_id=p_company_id and e.id=p_employee_id
    ) then raise exception 'employee outside export scope' using errcode='42501'; end if;
    if p_branch_id is not null and not exists (
      select 1 from public.branches b where b.company_id=p_company_id and b.id=p_branch_id
    ) then raise exception 'branch outside export scope' using errcode='42501'; end if;
  end if;
  if from_date is null then
    from_date := public.attendance_history_first_date(p_company_id,p_branch_id,employee_scope,
      case when p_own then 'active' else p_employee_status end);
    if from_date is null or from_date>p_to then from_date := p_to; end if;
  end if;

  with scoped as materialized (
    select t.company_id,t.session_id,t.employee_id,t.branch_id,t.local_work_date,t.timezone,t.status,
      t.started_at,t.ended_at,t.scheduled_start_at,t.scheduled_end_at,t.scheduled_minutes,
      t.presence_minutes,t.all_break_minutes,t.non_work_break_minutes,t.effective_work_minutes,
      t.lateness_minutes,t.early_departure_minutes,t.detected_overtime_minutes,t.has_incomplete_breaks,
      e.employee_number,e.first_name,e.last_name,e.active as employee_active,b.name as branch_name
    from public.attendance_session_totals t
    join public.employees e on e.company_id=t.company_id and e.id=t.employee_id
    join public.branches b on b.company_id=t.company_id and b.id=t.branch_id
    where t.company_id=p_company_id and t.local_work_date between from_date and p_to
      and (p_branch_id is null or t.branch_id=p_branch_id)
      and (employee_scope is null or t.employee_id=employee_scope)
      and (p_employee_status='all' or (p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
      and (p_status='all' or (p_status='open' and t.status='open') or (p_status='closed' and t.status='closed')
        or (p_status='incomplete' and (t.status='open' or t.has_incomplete_breaks))
        or (p_status='unscheduled' and t.scheduled_minutes is null)
        or (p_status='incidents' and (t.status='open' or t.has_incomplete_breaks or t.scheduled_minutes is null
          or coalesce(t.lateness_minutes,0)>0 or coalesce(t.early_departure_minutes,0)>0)))
    order by t.local_work_date desc,t.session_id desc limit 5001
  ) select count(*) into session_count from scoped;
  if session_count>5000 then
    return jsonb_build_object('status','resource_limit','limit',jsonb_build_object('sessions',5000),
      'message','El alcance excede 5,000 jornadas; reduce el periodo o filtra por empleado/sucursal.');
  end if;

  select count(*) into event_count from public.attendance_events e
   join public.attendance_session_totals t on t.company_id=e.company_id and t.session_id=e.session_id
   join public.employees x on x.company_id=t.company_id and x.id=t.employee_id
   where e.company_id=p_company_id and t.local_work_date between from_date and p_to
     and (p_branch_id is null or t.branch_id=p_branch_id) and (employee_scope is null or t.employee_id=employee_scope)
     and (p_employee_status='all' or (p_employee_status='active' and x.active) or (p_employee_status='inactive' and not x.active))
     and (p_status='all' or (p_status='open' and t.status='open') or (p_status='closed' and t.status='closed')
       or (p_status='incomplete' and (t.status='open' or t.has_incomplete_breaks))
       or (p_status='unscheduled' and t.scheduled_minutes is null)
       or (p_status='incidents' and (t.status='open' or t.has_incomplete_breaks or t.scheduled_minutes is null
         or coalesce(t.lateness_minutes,0)>0 or coalesce(t.early_departure_minutes,0)>0)));
  if event_count>25000 then
    return jsonb_build_object('status','resource_limit','limit',jsonb_build_object('events',25000),
      'message','El alcance excede 25,000 movimientos; reduce el periodo o filtra por empleado/sucursal.');
  end if;
  select count(*) into overtime_count from public.overtime_authorizations o
    join public.attendance_session_totals s on s.company_id=o.company_id and s.session_id=o.session_id
    join public.employees x on x.company_id=s.company_id and x.id=s.employee_id
   where o.company_id=p_company_id and s.local_work_date between from_date and p_to and o.status='approved'
     and (p_branch_id is null or s.branch_id=p_branch_id) and (employee_scope is null or s.employee_id=employee_scope)
     and (p_employee_status='all' or (p_employee_status='active' and x.active) or (p_employee_status='inactive' and not x.active))
     and (p_status='all' or (p_status='open' and s.status='open') or (p_status='closed' and s.status='closed')
       or (p_status='incomplete' and (s.status='open' or s.has_incomplete_breaks))
       or (p_status='unscheduled' and s.scheduled_minutes is null)
       or (p_status='incidents' and (s.status='open' or s.has_incomplete_breaks or s.scheduled_minutes is null
         or coalesce(s.lateness_minutes,0)>0 or coalesce(s.early_departure_minutes,0)>0)));
  if overtime_count>10000 then
    return jsonb_build_object('status','resource_limit','limit',jsonb_build_object('approved_overtime_records',10000),
      'message','El alcance excede 10,000 autorizaciones visibles; reduce el periodo o los filtros.');
  end if;
  select count(*) into exception_count from public.attendance_labor_exceptions x
   where x.company_id=p_company_id and x.starts_on<=p_to and x.ends_on>=from_date
     and (x.employee_id is null or employee_scope is null or x.employee_id=employee_scope)
     and (x.branch_id is null or p_branch_id is null or x.branch_id=p_branch_id)
     and (x.employee_id is null or p_employee_status='all' or exists(
       select 1 from public.employees e where e.company_id=x.company_id and e.id=x.employee_id
         and ((p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
     ));
  if exception_count>10000 then
    return jsonb_build_object('status','resource_limit','limit',jsonb_build_object('exceptions',10000),
      'message','El alcance excede 10,000 excepciones visibles; reduce el periodo o filtra la consulta.');
  end if;

  with scoped as materialized (
    select t.*,e.employee_number,e.first_name,e.last_name,e.active as employee_active,b.name as branch_name
    from public.attendance_session_totals t
    join public.employees e on e.company_id=t.company_id and e.id=t.employee_id
    join public.branches b on b.company_id=t.company_id and b.id=t.branch_id
    where t.company_id=p_company_id and t.local_work_date between from_date and p_to
      and (p_branch_id is null or t.branch_id=p_branch_id) and (employee_scope is null or t.employee_id=employee_scope)
      and (p_employee_status='all' or (p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
      and (p_status='all' or (p_status='open' and t.status='open') or (p_status='closed' and t.status='closed')
        or (p_status='incomplete' and (t.status='open' or t.has_incomplete_breaks))
        or (p_status='unscheduled' and t.scheduled_minutes is null)
        or (p_status='incidents' and (t.status='open' or t.has_incomplete_breaks or t.scheduled_minutes is null
          or coalesce(t.lateness_minutes,0)>0 or coalesce(t.early_departure_minutes,0)>0)))
    order by t.local_work_date desc,t.session_id desc
  ) select coalesce(jsonb_agg(jsonb_build_object(
    'session',to_jsonb(s)-'company_id', 'employee',jsonb_build_object('id',s.employee_id,'number',s.employee_number,
      'name',concat_ws(' ',s.first_name,s.last_name),'active',s.employee_active),
    'branch',jsonb_build_object('id',s.branch_id,'name',s.branch_name)
  ) order by s.local_work_date desc,s.session_id desc),'[]'::jsonb) into session_rows from scoped s;

  select coalesce(jsonb_agg(jsonb_build_object('session_id',e.session_id,'id',e.id,'event_type',e.event_type,
    'sequence_no',e.sequence_no,'occurred_at',e.occurred_at) order by s.local_work_date desc,s.session_id desc,e.sequence_no,e.occurred_at),'[]'::jsonb)
    into event_rows from public.attendance_events e join public.attendance_session_totals s
      on s.company_id=e.company_id and s.session_id=e.session_id
   where e.company_id=p_company_id and s.local_work_date between from_date and p_to
     and (p_branch_id is null or s.branch_id=p_branch_id) and (employee_scope is null or s.employee_id=employee_scope)
     and (p_employee_status='all' or exists(select 1 from public.employees x where x.company_id=s.company_id and x.id=s.employee_id
       and ((p_employee_status='active' and x.active) or (p_employee_status='inactive' and not x.active))))
     and (p_status='all' or (p_status='open' and s.status='open') or (p_status='closed' and s.status='closed')
       or (p_status='incomplete' and (s.status='open' or s.has_incomplete_breaks))
       or (p_status='unscheduled' and s.scheduled_minutes is null)
       or (p_status='incidents' and (s.status='open' or s.has_incomplete_breaks or s.scheduled_minutes is null
         or coalesce(s.lateness_minutes,0)>0 or coalesce(s.early_departure_minutes,0)>0)));
  select coalesce(jsonb_agg(jsonb_build_object('session_id',br.session_id,'id',br.id,'counts_as_work',br.counts_as_work,
    'started_at',br.started_at,'ended_at',br.ended_at,'is_incomplete',br.ended_at is null) order by br.started_at),'[]'::jsonb)
    into break_rows from public.attendance_breaks br join public.attendance_session_totals s on s.company_id=br.company_id and s.session_id=br.session_id
   where br.company_id=p_company_id and s.local_work_date between from_date and p_to
     and (p_branch_id is null or s.branch_id=p_branch_id) and (employee_scope is null or s.employee_id=employee_scope)
     and (p_employee_status='all' or exists(select 1 from public.employees x where x.company_id=s.company_id and x.id=s.employee_id
       and ((p_employee_status='active' and x.active) or (p_employee_status='inactive' and not x.active))))
     and (p_status='all' or (p_status='open' and s.status='open') or (p_status='closed' and s.status='closed')
       or (p_status='incomplete' and (s.status='open' or s.has_incomplete_breaks))
       or (p_status='unscheduled' and s.scheduled_minutes is null)
       or (p_status='incidents' and (s.status='open' or s.has_incomplete_breaks or s.scheduled_minutes is null
         or coalesce(s.lateness_minutes,0)>0 or coalesce(s.early_departure_minutes,0)>0)));
  select coalesce(jsonb_agg(jsonb_build_object('session_id',o.session_id,'minutes',o.minutes,'status',o.status) order by o.session_id),'[]'::jsonb)
    into overtime_rows from public.overtime_authorizations o join public.attendance_session_totals s on s.company_id=o.company_id and s.session_id=o.session_id
   where o.company_id=p_company_id and s.local_work_date between from_date and p_to and o.status='approved'
     and (p_branch_id is null or s.branch_id=p_branch_id) and (employee_scope is null or s.employee_id=employee_scope)
     and (p_employee_status='all' or exists(select 1 from public.employees x where x.company_id=s.company_id and x.id=s.employee_id
       and ((p_employee_status='active' and x.active) or (p_employee_status='inactive' and not x.active))))
     and (p_status='all' or (p_status='open' and s.status='open') or (p_status='closed' and s.status='closed')
       or (p_status='incomplete' and (s.status='open' or s.has_incomplete_breaks))
       or (p_status='unscheduled' and s.scheduled_minutes is null)
       or (p_status='incidents' and (s.status='open' or s.has_incomplete_breaks or s.scheduled_minutes is null
         or coalesce(s.lateness_minutes,0)>0 or coalesce(s.early_departure_minutes,0)>0)));
  select coalesce(jsonb_agg(jsonb_build_object('exception_type',x.exception_type,'status',x.status,'starts_on',x.starts_on,
    'ends_on',x.ends_on,'branch_id',x.branch_id,'employee_id',x.employee_id,'reference_code',x.reference_code)
    order by x.starts_on,x.id),'[]'::jsonb) into exception_rows
    from public.attendance_labor_exceptions x where x.company_id=p_company_id
      and x.starts_on<=p_to and x.ends_on>=from_date
      and (x.employee_id is null or employee_scope is null or x.employee_id=employee_scope)
      and (x.branch_id is null or p_branch_id is null or x.branch_id=p_branch_id)
      and (x.employee_id is null or p_employee_status='all' or exists(
        select 1 from public.employees e where e.company_id=x.company_id and e.id=x.employee_id
          and ((p_employee_status='active' and e.active) or (p_employee_status='inactive' and not e.active))
      ));
  summary_value := public.attendance_labor_history_summary(p_company_id,from_date,p_to,p_branch_id,employee_scope,
    case when p_own then 'active' else p_employee_status end,p_status,'month',true);
  if summary_value->>'status'<>'complete' then
    return jsonb_build_object('status',summary_value->>'status','summary',summary_value,'message','El resumen excede sus límites; no se generó un archivo parcial.');
  end if;
  return jsonb_build_object('status','complete','generated_at',statement_timestamp(),'coverage',jsonb_build_object('from',from_date,'to',p_to),
    'filters',jsonb_build_object('branch_id',p_branch_id,'employee_id',employee_scope,'employee_status',case when p_own then 'active' else p_employee_status end,'status',p_status),
    'summary',summary_value,'sessions',session_rows,'events',event_rows,'breaks',break_rows,'approved_overtime',overtime_rows,'exceptions',exception_rows,
    'limitations',jsonb_build_array('Las correcciones administrativas no se aplican a los resultados laborales.','El documento es un reporte informativo, no certificado.'));
end
$$;
revoke all on function public.attendance_export_snapshot(uuid,date,date,uuid,uuid,text,text,boolean) from public,anon,service_role;
grant execute on function public.attendance_export_snapshot(uuid,date,date,uuid,uuid,text,text,boolean) to authenticated;
