-- QR-042: validate terminal pairing credentials and expose only kiosk metadata.
begin;

create function public.get_autonomous_attendance_terminal_context(p_terminal_credential text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'label', d.label,
    'branchName', b.name,
    'timezone', b.timezone,
    'requireEmployeePin', c.require_employee_pin
  )
  from private.autonomous_terminal_context(null, p_terminal_credential) t
  join public.authorized_devices d on d.company_id=t.company_id and d.id=t.device_id
  join public.branches b on b.company_id=t.company_id and b.id=t.branch_id
  join public.companies c on c.id=t.company_id
  limit 1
$$;

revoke all on function public.get_autonomous_attendance_terminal_context(text) from public, authenticated, service_role;
grant execute on function public.get_autonomous_attendance_terminal_context(text) to anon;

select pg_catalog.pg_notify('pgrst', 'reload schema');
commit;
