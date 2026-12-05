begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

select has_column('public','company_user_invitations','share_token_hash','share invitation stores only an optional token hash');
select ok((select c.relrowsecurity from pg_class c where c.oid='public.company_user_invitations'::regclass),'share tokens remain protected by invitation table RLS');
select ok(not has_table_privilege('authenticated','public.company_user_invitations','SELECT'),'authenticated users cannot read raw invitation hashes');
select ok(has_function_privilege('authenticated','public.set_company_user_invitation_share_link(uuid,uuid,text)','EXECUTE'),'authenticated managers can request an authorized share link');
select ok(not has_function_privilege('anon','public.set_company_user_invitation_share_link(uuid,uuid,text)','EXECUTE'),'anonymous users cannot create share links');
select ok(has_function_privilege('authenticated','public.accept_company_user_share_invitation(text)','EXECUTE'),'authenticated users can try accepting with a share token');
select ok(not has_function_privilege('anon','public.accept_company_user_share_invitation(text)','EXECUTE'),'anonymous users cannot accept a share invitation');
select ok((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p
  where p.oid='public.set_company_user_invitation_share_link(uuid,uuid,text)'::regprocedure),'share link creation is SECURITY DEFINER with an empty search_path');
select ok((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p
  where p.oid='public.accept_company_user_share_invitation(text)'::regprocedure),'share acceptance is SECURITY DEFINER with an empty search_path');
select matches(pg_get_functiondef('public.set_company_user_invitation_share_link(uuid,uuid,text)'::regprocedure),
  'company\.manage','share creation requires company.manage');
select matches(pg_get_functiondef('public.set_company_user_invitation_share_link(uuid,uuid,text)'::regprocedure),
  'USER_INVITATION_SHARE_LINK_CREATED','share link creation is audited');
select matches(pg_get_functiondef('public.accept_company_user_share_invitation(text)'::regprocedure),
  'email_confirmed_at','share acceptance requires a verified Auth email');
select matches(pg_get_functiondef('public.accept_company_user_share_invitation(text)'::regprocedure),
  'share_token_hash','share acceptance checks the stored hash');
select matches(pg_get_functiondef('public.list_company_user_access(uuid)'::regprocedure),
  'shareLinkCreated','authorized administration sees only whether a link exists');
select ok(has_function_privilege('anon','public.preview_company_user_share_invitation(text)','EXECUTE'),'anonymous recipients can preview a share link before authentication');
select ok(has_function_privilege('authenticated','public.preview_company_user_share_invitation(text)','EXECUTE'),'authenticated recipients can preview a share link');
select ok(not exists (
  select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid='public.preview_company_user_share_invitation(text)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'
),'the preview function is not executable through PUBLIC');
select ok((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p
  where p.oid='public.preview_company_user_share_invitation(text)'::regprocedure),'the narrowly scoped preview uses SECURITY DEFINER with an empty search_path');
select matches(pg_get_functiondef('public.preview_company_user_share_invitation(text)'::regprocedure),
  'share_token_hash','preview looks up only the stored bearer-token hash');
select matches(pg_get_functiondef('public.preview_company_user_share_invitation(text)'::regprocedure),
  'status = ''pending''','preview excludes invitations that are no longer pending');
select matches(pg_get_functiondef('public.preview_company_user_share_invitation(text)'::regprocedure),
  'expires_at > now','preview excludes expired invitations');
select matches(pg_get_functiondef('public.preview_company_user_share_invitation(text)'::regprocedure),
  'employee','preview permits employee invitations');
select matches(pg_get_functiondef('public.preview_company_user_share_invitation(text)'::regprocedure),
  'supervisor','preview permits supervisor invitations');
select doesnt_match(pg_get_functiondef('public.preview_company_user_share_invitation(text)'::regprocedure),
  'email','preview does not disclose the invited email address');

select * from finish();
rollback;
