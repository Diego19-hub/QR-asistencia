-- A worker needs a bounded, identity-derived list to discover requests that
-- they may inspect and dispute. This projection reuses the QR-022 reader.
create index if not exists attendance_adjustments_employee_created_idx
  on public.attendance_adjustments(company_id, employee_id, created_at desc, id desc);

create or replace function public.list_my_attendance_adjustments(
  p_company_id uuid default null,
  p_limit integer default 20,
  p_offset integer default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  result_items jsonb;
  total_count integer;
begin
  if actor is null or (select auth.role()) <> 'authenticated' then
    raise exception 'authenticated employee required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 50
    or p_offset is null or p_offset not between 0 and 5000 then
    raise exception 'adjustment page is invalid' using errcode = '22023';
  end if;

  select count(*)::integer into total_count
  from public.attendance_adjustments a
  join public.employees e on e.company_id = a.company_id and e.id = a.employee_id
  join public.company_memberships m on m.company_id = e.company_id and m.user_id = actor
    and m.role = 'employee' and m.active
  where e.auth_user_id = actor and e.active
    and (p_company_id is null or a.company_id = p_company_id);

  select coalesce(jsonb_agg(
    jsonb_set(public.get_attendance_dispute(page.id), '{review}',
      jsonb_build_object('status', page.status, 'reviewedAt', page.reviewed_at, 'reviewNote', page.review_note), true)
    order by page.created_at desc, page.id desc
  ), '[]'::jsonb) into result_items
  from (
    select a.id, a.status, a.reviewed_at, a.review_note, a.created_at
    from public.attendance_adjustments a
    join public.employees e on e.company_id = a.company_id and e.id = a.employee_id
    join public.company_memberships m on m.company_id = e.company_id and m.user_id = actor
      and m.role = 'employee' and m.active
    where e.auth_user_id = actor and e.active
      and (p_company_id is null or a.company_id = p_company_id)
    order by a.created_at desc, a.id desc
    limit p_limit offset p_offset
  ) page;

  return jsonb_build_object('items', result_items, 'total', total_count,
    'limit', p_limit, 'offset', p_offset, 'hasMore', p_offset + p_limit < total_count);
end;
$$;
revoke all on function public.list_my_attendance_adjustments(uuid, integer, integer) from public, anon, service_role;
grant execute on function public.list_my_attendance_adjustments(uuid, integer, integer) to authenticated;
comment on function public.list_my_attendance_adjustments(uuid, integer, integer) is
  'Lists a bounded page of adjustments only for the authenticated active linked employee; does not permit identity selection or alter attendance.';
