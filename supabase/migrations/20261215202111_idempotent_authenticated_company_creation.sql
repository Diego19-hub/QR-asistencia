begin;

-- Repeated submissions by the same authenticated user return the company
-- created by the first request only when every submitted detail matches.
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
  violated_constraint text;
  existing_company record;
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
     or normalized_rfc !~ '^([A-Z&Ñ]{3}|[A-Z&Ñ]{4})[0-9]{6}[A-Z0-9]{3}$'
     or normalized_registration is null or pg_catalog.length(normalized_registration)>64 then
    raise exception 'invalid company details' using errcode='22023';
  end if;

  -- Serializing this actor makes identical retries converge on the same row.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text,0));
  perform pg_catalog.set_config('qr_asistencia.create_company_owner',actor::text,true);
  begin
    insert into public.companies(name,legal_name,rfc)
      values(normalized_name,normalized_legal,null) returning id into new_company;
    insert into private.company_sensitive_data(company_id,address,rfc,employer_registration_number)
      values(new_company,normalized_address,normalized_rfc,normalized_registration);
    insert into public.company_memberships(company_id,user_id,role,active)
      values(new_company,actor,'owner',true) returning id into new_membership;
    insert into public.audit_log(company_id,actor_user_id,action,entity_table,entity_id,after_data)
      values(new_company,actor,'CREATE','company_sensitive_data',new_company,
        pg_catalog.jsonb_build_object('address',true,'rfc',true,'employer_registration_number',true));
  exception when unique_violation then
    get stacked diagnostics violated_constraint = constraint_name;
    if violated_constraint is distinct from 'company_sensitive_data_rfc_unique' then
      raise;
    end if;

    select c.id as company_id, m.id as membership_id, c.name as company_name
      into existing_company
      from private.company_sensitive_data s
      join public.companies c on c.id=s.company_id
      join public.company_memberships m on m.company_id=c.id
     where s.rfc=normalized_rfc
       and s.address=normalized_address
       and s.employer_registration_number=normalized_registration
       and c.name=normalized_name
       and c.legal_name=normalized_legal
       and m.user_id=actor
       and m.role='owner'
       and m.active=true
     limit 1;

    if not found then
      raise;
    end if;

    return query select existing_company.company_id,existing_company.membership_id,existing_company.company_name;
    return;
  end;

  return query select new_company,new_membership,normalized_name;
end;
$$;

-- Keep the typed public RPC as the only authenticated entry point.
revoke all on function public.create_company_for_current_owner(text,text,text,text,text)
  from public,anon,authenticated;

select pg_catalog.pg_notify('pgrst','reload schema');
commit;
