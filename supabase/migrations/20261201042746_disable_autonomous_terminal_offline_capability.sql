-- QR-047 remains suspended. Keep the capability implementation for a future
-- explicitly authorized reactivation, but make it unavailable to every
-- application/API role, including inherited PUBLIC privileges.
begin;

revoke all on function public.get_autonomous_terminal_offline_manifest(text)
  from public, anon, authenticated, service_role;

select pg_catalog.pg_notify('pgrst', 'reload schema');
commit;
