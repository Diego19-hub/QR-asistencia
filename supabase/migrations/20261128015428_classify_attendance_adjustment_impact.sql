-- Classify adjustment proposals against a request-time immutable snapshot.
-- This migration never applies a proposal to attendance_sessions/events/breaks.
alter table public.attendance_adjustments
  add column evidence_captured_at timestamptz,
  add column impact_classification text,
  add column impact_reasons jsonb,
  add column impact_rules_version text,
  add column impact_evidence jsonb,
  add column impact_classified_at timestamptz;

create or replace function private.classify_attendance_adjustment_impact(
  p_original_values jsonb,
  p_proposed_events jsonb,
  p_evidence_captured_at timestamptz
) returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  original_session jsonb;
  original_totals jsonb;
  original_events jsonb;
  original_breaks jsonb;
  proposed_event jsonb;
  original_event jsonb;
  break_value jsonb;
  proposed_types public.attendance_event_type[] := array[]::public.attendance_event_type[];
  proposed_times timestamptz[] := array[]::timestamptz[];
  previous_type public.attendance_event_type;
  current_type public.attendance_event_type;
  event_time timestamptz;
  i integer;
  break_started_at timestamptz;
  break_seconds numeric := 0;
  non_work_break_seconds numeric := 0;
  break_index integer := 0;
  old_work integer;
  old_break integer;
  old_late integer;
  old_early integer;
  old_detected_overtime integer;
  old_authorized_overtime integer;
  proposed_work integer;
  proposed_break integer;
  proposed_late integer;
  proposed_early integer;
  proposed_detected_overtime integer;
  scheduled_minutes integer;
  late_tolerance integer;
  early_tolerance integer;
  scheduled_start timestamptz;
  scheduled_end timestamptz;
  old_started_at timestamptz;
  old_ended_at timestamptz;
  original_has_clock_in boolean := false;
  original_has_clock_out boolean := false;
  proposed_has_clock_in boolean := false;
  proposed_has_clock_out boolean := false;
  old_complete boolean;
  proposed_complete boolean;
  harmful boolean := false;
  favorable boolean := false;
  unknown_effect boolean := false;
  reasons jsonb := '[]'::jsonb;
  evidence jsonb;
  event_count integer;
begin
  if p_evidence_captured_at is null then
    return jsonb_build_object(
      'classification', 'indeterminada',
      'reasons', jsonb_build_array('evidencia_sin_fecha_de_captura_verificable'),
      'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'snapshot_available', p_original_values is not null)
    );
  end if;
  if jsonb_typeof(p_original_values) is distinct from 'object'
    or jsonb_typeof(p_original_values->'events') is distinct from 'array'
    or jsonb_typeof(p_original_values->'breaks') is distinct from 'array'
    or jsonb_typeof(p_original_values->'totals') is distinct from 'object'
    or jsonb_typeof(p_proposed_events) is distinct from 'array' then
    return jsonb_build_object(
      'classification', 'indeterminada',
      'reasons', jsonb_build_array('propuesta_o_evidencia_no_interpretable'),
      'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at)
    );
  end if;

  original_session := p_original_values->'session';
  original_totals := p_original_values->'totals';
  original_events := p_original_values->'events';
  original_breaks := p_original_values->'breaks';
  if jsonb_typeof(original_session) is distinct from 'object'
    or not (original_totals ? 'effective_work_minutes')
    or not (original_totals ? 'all_break_minutes')
    or not (original_totals ? 'status')
    or not (original_totals ? 'has_incomplete_breaks')
    or jsonb_typeof(p_original_values->'authorized_overtime') is distinct from 'object'
    or not (p_original_values->'authorized_overtime' ? 'minutes') then
    return jsonb_build_object(
      'classification', 'indeterminada',
      'reasons', jsonb_build_array('faltan_indicadores_laborales_historicos'),
      'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at)
    );
  end if;

  event_count := jsonb_array_length(p_proposed_events);
  if event_count > 512 then
    return jsonb_build_object(
      'classification', 'indeterminada',
      'reasons', jsonb_build_array('limite_de_eventos_de_propuesta_excedido'),
      'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'event_count', event_count, 'max_events', 512)
    );
  end if;

  old_work := (original_totals->>'effective_work_minutes')::integer;
  old_break := (original_totals->>'all_break_minutes')::integer;
  old_late := nullif(original_totals->>'lateness_minutes', '')::integer;
  old_early := nullif(original_totals->>'early_departure_minutes', '')::integer;
  old_detected_overtime := nullif(original_totals->>'detected_overtime_minutes', '')::integer;
  old_authorized_overtime := (p_original_values->'authorized_overtime'->>'minutes')::integer;
  scheduled_minutes := nullif(original_totals->>'scheduled_minutes', '')::integer;
  late_tolerance := nullif(original_totals->>'late_tolerance_minutes', '')::integer;
  early_tolerance := nullif(original_totals->>'early_departure_tolerance_minutes', '')::integer;
  scheduled_start := nullif(original_session->>'scheduled_start_at', '')::timestamptz;
  scheduled_end := nullif(original_session->>'scheduled_end_at', '')::timestamptz;
  old_started_at := nullif(original_session->>'started_at', '')::timestamptz;
  old_ended_at := nullif(original_session->>'ended_at', '')::timestamptz;
  old_complete := original_totals->>'status' = 'closed'
    and coalesce((original_totals->>'has_incomplete_breaks')::boolean, true) = false;
  original_has_clock_in := exists (
    select 1 from jsonb_array_elements(original_events) e where e->>'event_type' = 'clock_in'
  );
  original_has_clock_out := exists (
    select 1 from jsonb_array_elements(original_events) e where e->>'event_type' = 'clock_out'
  );

  -- QR-020 stored this explicit absence-conversion intent rather than a full
  -- replacement event sequence. It is unambiguously adverse when the snapshot
  -- proves an original clock-in; recognize only this exact legacy shape.
  if p_proposed_events = jsonb_build_array(jsonb_build_object('effect', 'remove_attendance', 'outcome', 'absence')) then
    if original_has_clock_in then
      return jsonb_build_object(
        'classification', 'perjudicial',
        'reasons', jsonb_build_array('propuesta_convierte_asistencia_en_ausencia'),
        'evidence', jsonb_build_object(
          'rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at,
          'original_event_count', jsonb_array_length(original_events), 'original_attendance_registered', true,
          'proposed_attendance_registered', false
        )
      );
    end if;
    return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('no_hay_evidencia_original_de_asistencia'),
      'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at));
  end if;

  -- The canonical proposal is a complete replacement event sequence containing
  -- only event_type and an ISO timestamp with an explicit UTC offset.
  if event_count = 0 then
    if original_has_clock_in then
      return jsonb_build_object(
        'classification', 'perjudicial',
        'reasons', jsonb_build_array('se_eliminan_todos_los_eventos_de_asistencia'),
        'evidence', jsonb_build_object(
          'rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at,
          'original_event_count', jsonb_array_length(original_events), 'proposed_event_count', 0,
          'original_attendance_registered', true, 'proposed_attendance_registered', false
        )
      );
    end if;
    return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('no_hay_evidencia_original_de_asistencia'),
      'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at));
  end if;

  for proposed_event in select value from jsonb_array_elements(p_proposed_events)
  loop
    if jsonb_typeof(proposed_event) is distinct from 'object'
      or (select count(*) from jsonb_object_keys(proposed_event)) <> 2
      or not (proposed_event ? 'event_type')
      or not (proposed_event ? 'occurred_at')
      or jsonb_typeof(proposed_event->'event_type') is distinct from 'string'
      or jsonb_typeof(proposed_event->'occurred_at') is distinct from 'string'
      or (proposed_event->>'occurred_at') !~ '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' then
      return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('formato_de_evento_propuesto_invalido'),
        'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at));
    end if;
    begin
      current_type := (proposed_event->>'event_type')::public.attendance_event_type;
      event_time := (proposed_event->>'occurred_at')::timestamptz;
    exception when others then
      return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('tipo_o_fecha_de_evento_propuesto_invalido'),
        'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at));
    end;
    if cardinality(proposed_times) > 0 then
      if event_time < proposed_times[cardinality(proposed_times)] then
        return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('secuencia_temporal_invalida'),
          'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at));
      end if;
      previous_type := proposed_types[cardinality(proposed_types)];
      if not ((previous_type = 'clock_in' and current_type in ('break_start','clock_out'))
        or (previous_type = 'break_start' and current_type = 'break_end')
        or (previous_type = 'break_end' and current_type in ('break_start','clock_out'))) then
        return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('transicion_de_eventos_invalida'),
          'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at));
      end if;
    elsif current_type <> 'clock_in' then
      if original_has_clock_in then
        return jsonb_build_object('classification', 'perjudicial', 'reasons', jsonb_build_array('propuesta_elimina_la_entrada'),
          'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at,
            'original_attendance_registered', true, 'proposed_attendance_registered', false));
      end if;
      return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('secuencia_sin_entrada_valida'),
        'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at));
    end if;
    proposed_types := array_append(proposed_types, current_type);
    proposed_times := array_append(proposed_times, event_time);
  end loop;

  proposed_has_clock_in := proposed_types[1] = 'clock_in';
  proposed_has_clock_out := proposed_types[cardinality(proposed_types)] = 'clock_out';
  if not proposed_has_clock_in and original_has_clock_in then
    harmful := true;
    reasons := reasons || jsonb_build_array('se_elimina_la_asistencia_registrada');
  end if;
  if original_has_clock_out and not proposed_has_clock_out then
    return jsonb_build_object('classification', 'perjudicial',
      'reasons', jsonb_build_array('se_elimina_la_salida_y_se_reduce_la_jornada'),
      'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at,
        'original_attendance_registered', original_has_clock_in, 'proposed_attendance_registered', proposed_has_clock_in,
        'original_complete', true, 'proposed_complete', false));
  elsif not proposed_has_clock_out then
    return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('jornada_propuesta_sin_cierre_verificable'),
      'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at));
  end if;

  if jsonb_array_length(original_events) = 0 or not original_has_clock_in then
    return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('evidencia_original_sin_entrada_verificable'),
      'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at));
  end if;
  if jsonb_array_length(original_breaks) <> (select count(*) from unnest(proposed_types) t where t = 'break_start') then
    return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('no_hay_regla_historica_para_descansos_propuestos'),
      'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at,
        'original_break_count', jsonb_array_length(original_breaks),
        'proposed_break_count', (select count(*) from unnest(proposed_types) t where t = 'break_start')));
  end if;

  for i in 1..cardinality(proposed_types) loop
    if proposed_types[i] = 'break_start' then
      break_started_at := proposed_times[i];
    elsif proposed_types[i] = 'break_end' then
      break_index := break_index + 1;
      break_value := original_breaks->(break_index - 1);
      if break_started_at is null or break_value->>'counts_as_work' not in ('true','false') then
        return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('regla_de_descanso_historica_incompleta'),
          'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at));
      end if;
      break_seconds := break_seconds + extract(epoch from (proposed_times[i] - break_started_at));
      if break_value->>'counts_as_work' = 'false' then
        non_work_break_seconds := non_work_break_seconds + extract(epoch from (proposed_times[i] - break_started_at));
      end if;
      break_started_at := null;
    end if;
  end loop;
  if break_started_at is not null then
    return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('descanso_propuesto_sin_cierre'),
      'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at));
  end if;

  proposed_break := floor(break_seconds / 60)::integer;
  proposed_work := floor(greatest(0::numeric, extract(epoch from (proposed_times[cardinality(proposed_times)] - proposed_times[1])) - non_work_break_seconds) / 60)::integer;
  if scheduled_start is not null and late_tolerance is not null then
    proposed_late := floor(greatest(0::numeric, extract(epoch from (proposed_times[1] - scheduled_start)) - late_tolerance::numeric * 60) / 60)::integer;
  elsif proposed_times[1] is distinct from old_started_at then
    unknown_effect := true;
    reasons := reasons || jsonb_build_array('no_se_puede_verificar_puntualidad_historica');
  end if;
  if scheduled_end is not null and early_tolerance is not null then
    proposed_early := floor(greatest(0::numeric, extract(epoch from (scheduled_end - proposed_times[cardinality(proposed_times)])) - early_tolerance::numeric * 60) / 60)::integer;
  elsif proposed_times[cardinality(proposed_times)] is distinct from old_ended_at then
    unknown_effect := true;
    reasons := reasons || jsonb_build_array('no_se_puede_verificar_salida_temprana_historica');
  end if;
  if scheduled_minutes is not null then
    proposed_detected_overtime := greatest(0, proposed_work - scheduled_minutes);
  elsif proposed_work <> old_work then
    unknown_effect := true;
    reasons := reasons || jsonb_build_array('no_se_puede_verificar_tiempo_extra_historico');
  end if;

  if proposed_work < old_work then harmful := true; reasons := reasons || jsonb_build_array('reduce_horas_trabajadas_reconocidas');
  elsif proposed_work > old_work then favorable := true; reasons := reasons || jsonb_build_array('aumenta_horas_trabajadas_reconocidas'); end if;
  if proposed_break < old_break then harmful := true; reasons := reasons || jsonb_build_array('reduce_horas_de_descanso_registradas');
  elsif proposed_break > old_break then favorable := true; reasons := reasons || jsonb_build_array('aumenta_horas_de_descanso_registradas'); end if;
  if proposed_late is not null and old_late is not null then
    if proposed_late > old_late then harmful := true; reasons := reasons || jsonb_build_array('genera_o_incrementa_retardo');
    elsif proposed_late < old_late then favorable := true; reasons := reasons || jsonb_build_array('reduce_retardo_verificable'); end if;
  end if;
  if proposed_early is not null and old_early is not null then
    if proposed_early > old_early then harmful := true; reasons := reasons || jsonb_build_array('incrementa_salida_temprana');
    elsif proposed_early < old_early then favorable := true; reasons := reasons || jsonb_build_array('reduce_salida_temprana'); end if;
  end if;
  proposed_complete := proposed_has_clock_out;
  if old_complete and not proposed_complete then harmful := true; reasons := reasons || jsonb_build_array('convierte_jornada_completa_en_incompleta');
  elsif not old_complete and proposed_complete then favorable := true; reasons := reasons || jsonb_build_array('completa_jornada_incompleta'); end if;
  if proposed_detected_overtime is not null and old_detected_overtime is not null then
    if proposed_detected_overtime < old_detected_overtime then harmful := true; reasons := reasons || jsonb_build_array('reduce_horas_extra_detectadas');
    elsif proposed_detected_overtime > old_detected_overtime then favorable := true; reasons := reasons || jsonb_build_array('aumenta_horas_extra_detectadas'); end if;
  end if;
  -- A replacement event sequence cannot change approved overtime records. The
  -- amount is frozen in the evidence and is reported unchanged, never inferred.

  evidence := jsonb_build_object(
    'rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at,
    'original', jsonb_build_object('event_count', jsonb_array_length(original_events),
      'attendance_registered', original_has_clock_in, 'complete', old_complete,
      'worked_minutes', old_work, 'break_minutes', old_break, 'lateness_minutes', old_late,
      'early_departure_minutes', old_early, 'detected_overtime_minutes', old_detected_overtime,
      'authorized_overtime_minutes', old_authorized_overtime),
    'proposed', jsonb_build_object('event_count', event_count,
      'attendance_registered', proposed_has_clock_in, 'complete', proposed_complete,
      'worked_minutes', proposed_work, 'break_minutes', proposed_break, 'lateness_minutes', proposed_late,
      'early_departure_minutes', proposed_early, 'detected_overtime_minutes', proposed_detected_overtime,
      'authorized_overtime_minutes', old_authorized_overtime));

  if harmful then
    return jsonb_build_object('classification', 'perjudicial', 'reasons', reasons, 'evidence', evidence);
  elsif unknown_effect then
    if jsonb_array_length(reasons) = 0 then reasons := jsonb_build_array('impacto_no_determinable_con_evidencia_disponible'); end if;
    return jsonb_build_object('classification', 'indeterminada', 'reasons', reasons, 'evidence', evidence);
  elsif favorable then
    return jsonb_build_object('classification', 'favorable', 'reasons', reasons, 'evidence', evidence);
  end if;
  if jsonb_array_length(reasons) = 0 then reasons := jsonb_build_array('sin_cambio_en_indicadores_laborales_verificables'); end if;
  return jsonb_build_object('classification', 'neutral', 'reasons', reasons, 'evidence', evidence);
exception when others then
  return jsonb_build_object('classification', 'indeterminada', 'reasons', jsonb_build_array('error_al_interpretar_evidencia_laboral'),
    'evidence', jsonb_build_object('rules_input_version', 'qr021-v1', 'evidence_captured_at', p_evidence_captured_at));
end;
$$;
revoke all on function private.classify_attendance_adjustment_impact(jsonb, jsonb, timestamptz) from public, anon, authenticated, service_role;

-- Existing rows have no proof that QR-020's backfilled snapshot was captured
-- when the request was made. Keep them indeterminate; do not invent history.
update public.attendance_adjustments
set evidence_captured_at = null,
    impact_classification = 'indeterminada',
    impact_reasons = jsonb_build_array('solicitud_histórica_sin_snapshot_contemporáneo_verificable'),
    impact_rules_version = 'qr021-v1',
    impact_evidence = jsonb_build_object('snapshot_available', original_values is not null,
      'snapshot_captured_at_request', false, 'legacy_request', true),
    impact_classified_at = statement_timestamp();

alter table public.attendance_adjustments
  alter column impact_classification set not null,
  alter column impact_reasons set not null,
  alter column impact_rules_version set not null,
  alter column impact_evidence set not null,
  alter column impact_classified_at set not null,
  add constraint attendance_adjustments_impact_classification_check
    check (impact_classification in ('favorable','neutral','perjudicial','indeterminada')),
  add constraint attendance_adjustments_impact_reasons_array_check
    check (jsonb_typeof(impact_reasons) = 'array'),
  add constraint attendance_adjustments_impact_evidence_object_check
    check (jsonb_typeof(impact_evidence) = 'object');

create or replace function private.prepare_attendance_adjustment_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  session_row public.attendance_sessions%rowtype;
  captured_at timestamptz := clock_timestamp();
  impact jsonb;
begin
  if (select auth.uid()) is null or (select auth.role()) <> 'authenticated' then
    raise exception 'authenticated requester required' using errcode = '42501';
  end if;
  select * into session_row from public.attendance_sessions s
    where s.company_id = new.company_id and s.id = new.session_id;
  if not found then raise exception 'adjustment session not found' using errcode = '23503'; end if;
  if not private.can_manage_branch(session_row.company_id, session_row.branch_id, 'attendance.adjust') then
    raise exception 'attendance adjustment scope denied' using errcode = '42501';
  end if;
  if new.reason is null or length(trim(new.reason)) < 5 then
    raise exception 'adjustment reason is required' using errcode = '22023';
  end if;
  if jsonb_typeof(new.proposed_events) is distinct from 'array' then
    raise exception 'proposed events must be an array' using errcode = '22023';
  end if;

  new.employee_id := session_row.employee_id;
  new.requested_by := (select auth.uid());
  new.created_at := captured_at;
  new.status := 'pending';
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.review_note := null;
  new.evidence_event_ids := coalesce((
    select array_agg(e.id order by e.sequence_no, e.id)
    from public.attendance_events e
    where e.company_id = session_row.company_id and e.session_id = session_row.id
  ), '{}'::uuid[]);
  new.evidence_captured_at := captured_at;
  new.original_values := jsonb_build_object(
    'session', jsonb_build_object(
      'id', session_row.id, 'employee_id', session_row.employee_id, 'branch_id', session_row.branch_id,
      'local_work_date', session_row.local_work_date, 'timezone', session_row.timezone, 'status', session_row.status,
      'started_at', session_row.started_at, 'ended_at', session_row.ended_at,
      'scheduled_start_at', session_row.scheduled_start_at, 'scheduled_end_at', session_row.scheduled_end_at,
      'scheduled_minutes', session_row.scheduled_minutes, 'late_tolerance_minutes', session_row.late_tolerance_minutes,
      'early_departure_tolerance_minutes', session_row.early_departure_tolerance_minutes,
      'assignment_id', session_row.assignment_id
    ),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'event_type', e.event_type,
        'occurred_at', e.occurred_at, 'sequence_no', e.sequence_no) order by e.sequence_no, e.id)
      from public.attendance_events e where e.company_id = session_row.company_id and e.session_id = session_row.id
    ), '[]'::jsonb),
    'breaks', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'break_rule_id', b.break_rule_id,
        'started_at', b.started_at, 'ended_at', b.ended_at,
        'counts_as_work', b.counts_as_work, 'is_incomplete', b.is_incomplete) order by b.started_at, b.id)
      from public.attendance_breaks b where b.company_id = session_row.company_id and b.session_id = session_row.id
    ), '[]'::jsonb),
    'totals', (select to_jsonb(t) from public.attendance_session_totals t
      where t.company_id = session_row.company_id and t.session_id = session_row.id),
    'authorized_overtime', jsonb_build_object(
      'minutes', coalesce((select sum(a.minutes)::integer from public.overtime_authorizations a
        where a.company_id = session_row.company_id and a.session_id = session_row.id and a.status = 'approved'), 0),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'minutes', a.minutes, 'status', a.status)
        order by a.id) from public.overtime_authorizations a
        where a.company_id = session_row.company_id and a.session_id = session_row.id and a.status = 'approved'), '[]'::jsonb)
    )
  );
  impact := private.classify_attendance_adjustment_impact(new.original_values, new.proposed_events, captured_at);
  new.impact_classification := impact->>'classification';
  new.impact_reasons := impact->'reasons';
  new.impact_rules_version := 'qr021-v1';
  new.impact_evidence := impact->'evidence';
  new.impact_classified_at := statement_timestamp();
  return new;
end;
$$;
revoke all on function private.prepare_attendance_adjustment_request() from public, anon, authenticated, service_role;

create or replace function private.guard_attendance_adjustment_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  branch_id uuid;
begin
  if tg_op = 'DELETE' then raise exception 'attendance adjustment history is append-only' using errcode = '42501'; end if;
  if new.company_id is distinct from old.company_id
    or new.session_id is distinct from old.session_id
    or new.employee_id is distinct from old.employee_id
    or new.evidence_event_ids is distinct from old.evidence_event_ids
    or new.evidence_captured_at is distinct from old.evidence_captured_at
    or new.original_values is distinct from old.original_values
    or new.proposed_events is distinct from old.proposed_events
    or new.reason is distinct from old.reason
    or new.requested_by is distinct from old.requested_by
    or new.created_at is distinct from old.created_at
    or new.impact_classification is distinct from old.impact_classification
    or new.impact_reasons is distinct from old.impact_reasons
    or new.impact_rules_version is distinct from old.impact_rules_version
    or new.impact_evidence is distinct from old.impact_evidence
    or new.impact_classified_at is distinct from old.impact_classified_at then
    raise exception 'attendance adjustment evidence and impact are immutable' using errcode = '42501';
  end if;
  if new.status is not distinct from old.status then
    if new.reviewed_by is distinct from old.reviewed_by or new.reviewed_at is distinct from old.reviewed_at
      or new.review_note is distinct from old.review_note then
      raise exception 'review fields require a status transition' using errcode = '42501';
    end if;
    return new;
  end if;
  if old.status <> 'pending' or new.status not in ('approved', 'rejected')
    or (select auth.uid()) is null or (select auth.role()) <> 'authenticated'
    or new.reviewed_by is distinct from (select auth.uid()) or new.reviewed_at is null then
    raise exception 'invalid attendance adjustment transition' using errcode = '42501';
  end if;
  select s.branch_id into branch_id from public.attendance_sessions s where s.company_id = old.company_id and s.id = old.session_id;
  if branch_id is null or not private.can_manage_branch(old.company_id, branch_id, 'attendance.review_adjustments') then
    raise exception 'attendance adjustment review scope denied' using errcode = '42501';
  end if;
  if old.requested_by = (select auth.uid()) then raise exception 'requester cannot review their own adjustment' using errcode = '42501'; end if;
  return new;
end;
$$;
revoke all on function private.guard_attendance_adjustment_request() from public, anon, authenticated, service_role;

-- service_role has no application use for this user-facing review RPC. Keep the
-- authenticated grant, while removing any direct service-role ACL entry.
revoke execute on function public.review_attendance_adjustment(uuid, boolean, text) from public, anon, service_role;
grant execute on function public.review_attendance_adjustment(uuid, boolean, text) to authenticated;
revoke all on function private.review_attendance_adjustment(uuid, boolean, text) from public, anon, service_role;

comment on column public.attendance_adjustments.impact_classification is 'Server-derived labor impact classification; approval never applies this request to attendance.';
comment on column public.attendance_adjustments.impact_reasons is 'Immutable server-derived reason codes for the impact classification.';
comment on column public.attendance_adjustments.impact_rules_version is 'Version of the server-side impact classification rules.';
comment on column public.attendance_adjustments.impact_evidence is 'Immutable source and computed indicators used to classify this request.';
comment on column public.attendance_adjustments.evidence_captured_at is 'Server timestamp for the original evidence snapshot; null for legacy requests without contemporaneous proof.';
