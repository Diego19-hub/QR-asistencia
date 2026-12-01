-- QR-046: expose a bounded, non-credential QR digest manifest for offline
-- verification. The application signs the returned capability with Ed25519.
begin;

create function public.get_autonomous_terminal_offline_manifest(p_terminal_credential text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  terminal record;
  employee_count integer;
  eligible jsonb;
begin
  select t.company_id, t.device_id, t.branch_id
    into terminal
    from private.autonomous_terminal_context(null, p_terminal_credential) t;
  if terminal.device_id is null then
    raise exception 'terminal unauthorized' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.companies c
     where c.id = terminal.company_id and c.require_employee_pin
  ) then
    raise exception 'offline capabilities disabled when PIN is required' using errcode = '55000';
  end if;

  select count(*)::integer into employee_count
    from public.employees e
    join private.employee_qr_tokens q on q.employee_id = e.id
   where e.company_id = terminal.company_id
     and e.branch_id = terminal.branch_id
     and e.active
     and q.revoked_at is null;

  if employee_count > 1000 then
    raise exception 'offline manifest exceeds terminal capacity' using errcode = '54000';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'qrHash', encode(q.token_hash, 'hex')
    ) order by e.id), '[]'::jsonb)
    into eligible
    from public.employees e
    join private.employee_qr_tokens q on q.employee_id = e.id
   where e.company_id = terminal.company_id
     and e.branch_id = terminal.branch_id
     and e.active
     and q.revoked_at is null;

  return jsonb_build_object(
    'schemaVersion', 1,
    'terminalId', terminal.device_id,
    'companyId', terminal.company_id,
    'branchId', terminal.branch_id,
    'issuedAt', clock_timestamp(),
    'employees', eligible
  );
end;
$$;

revoke all on function public.get_autonomous_terminal_offline_manifest(text)
  from public, anon, authenticated, service_role;

select pg_catalog.pg_notify('pgrst', 'reload schema');
commit;
