begin;

-- Company creation grants ownership only on the new tenant. The actor,
-- tenant ID and Owner membership are always derived inside this RPC.
create or replace function public.create_company_for_current_owner(
  p_name text,p_legal_name text,p_rfc text,p_address text,p_employer_registration_number text
) returns table(company_id uuid,membership_id uuid,company_name text)
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid;
  normalized_name text;
  normalized_legal text;
  normalized_rfc text;
  normalized_address text;
  normalized_registration text;
  new_company uuid;
  new_membership uuid;
begin
  actor := (select auth.uid());
  if actor is null or (select auth.role()) is distinct from 'authenticated' then
    raise exception 'authenticated identity required' using errcode='42501';
  end if;

  normalized_name := nullif(pg_catalog.btrim(p_name),'');
  normalized_legal := nullif(pg_catalog.btrim(p_legal_name),'');
  normalized_rfc := pg_catalog.upper(pg_catalog.btrim(p_rfc));
  normalized_address := nullif(pg_catalog.btrim(p_address),'');
  normalized_registration := nullif(pg_catalog.btrim(p_employer_registration_number),'');
  if normalized_name is null or pg_catalog.length(normalized_name)>180
     or normalized_legal is null or pg_catalog.length(normalized_legal)>240
     or normalized_address is null or pg_catalog.length(normalized_address)>500
     or normalized_rfc !~ '^[A-Z&Ñ]{3}[0-9]{6}[A-Z0-9]{3}$'
     or normalized_registration is null or pg_catalog.length(normalized_registration)>64 then
    raise exception 'invalid company details' using errcode='22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text,0));
  perform pg_catalog.set_config('qr_asistencia.create_company_owner',actor::text,true);
  insert into public.companies(name,legal_name,rfc)
    values(normalized_name,normalized_legal,null) returning id into new_company;
  insert into private.company_sensitive_data(company_id,address,rfc,employer_registration_number)
    values(new_company,normalized_address,normalized_rfc,normalized_registration);
  insert into public.company_memberships(company_id,user_id,role,active)
    values(new_company,actor,'owner',true) returning id into new_membership;
  insert into public.audit_log(company_id,actor_user_id,action,entity_table,entity_id,after_data)
    values(new_company,actor,'CREATE','company_sensitive_data',new_company,
      pg_catalog.jsonb_build_object('address',true,'rfc',true,'employer_registration_number',true));

  return query select new_company,new_membership,normalized_name;
end;
$$;

-- Keep the existing typed public RPC as the only authenticated entry point.
-- The lower-level implementation is called only through its owner security context.
revoke all on function public.create_company_for_current_owner(text,text,text,text,text)
  from public,anon,authenticated;
revoke all on function public.create_company_for_current_owner(text,text,text,text,text,text)
  from public,anon;
grant execute on function public.create_company_for_current_owner(text,text,text,text,text,text)
  to authenticated;

select pg_catalog.pg_notify('pgrst','reload schema');
commit;
