begin;

-- Compare only the labor timeline, ignoring IDs and sequence metadata. Cast the
-- timestamps before comparing so equivalent offsets represent the same instant.
create or replace function private.attendance_correction_timeline_matches(p_candidate jsonb,p_current jsonb)
returns boolean language sql stable set search_path = '' as $$
  select
    coalesce((select array_agg(e.value->>'event_type' order by e.ordinality)
      from jsonb_array_elements(coalesce(p_candidate,'[]'::jsonb)) with ordinality e(value,ordinality)),'{}'::text[])
      = coalesce((select array_agg(e.value->>'event_type' order by e.ordinality)
        from jsonb_array_elements(coalesce(p_current,'[]'::jsonb)) with ordinality e(value,ordinality)),'{}'::text[])
    and coalesce((select array_agg((e.value->>'occurred_at')::timestamptz order by e.ordinality)
      from jsonb_array_elements(coalesce(p_candidate,'[]'::jsonb)) with ordinality e(value,ordinality)),'{}'::timestamptz[])
      = coalesce((select array_agg((e.value->>'occurred_at')::timestamptz order by e.ordinality)
        from jsonb_array_elements(coalesce(p_current,'[]'::jsonb)) with ordinality e(value,ordinality)),'{}'::timestamptz[]);
$$;
revoke all on function private.attendance_correction_timeline_matches(jsonb,jsonb) from public,anon,authenticated,service_role;

-- Runs after the existing proposal snapshot trigger and rejects a request whose
-- timeline is identical to the current projection (or original timeline when
-- no correction has yet been applied).
create or replace function private.reject_noop_attendance_correction_proposal()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.attendance_correction_timeline_matches(new.proposed_events,coalesce(new.original_values->'events','[]'::jsonb)) then
    raise exception using errcode='23514',message='correction_proposal_no_effective_changes';
  end if;
  return new;
end $$;
revoke all on function private.reject_noop_attendance_correction_proposal() from public,anon,authenticated,service_role;
create trigger zzzz_attendance_correction_noop_guard before insert on public.attendance_adjustments
for each row execute function private.reject_noop_attendance_correction_proposal();

commit;
