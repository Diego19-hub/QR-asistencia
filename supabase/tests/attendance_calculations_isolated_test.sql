-- Behavioral calculations and tenant isolation using synthetic rows only.
-- The caller runs this file inside a transaction and rolls it back.
BEGIN;
SELECT plan(94);

CREATE TEMP TABLE test_sessions (test_key text primary key, session_id uuid not null);

-- Synthetic Auth identities and two isolated tenants.
INSERT INTO auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
VALUES
 ('10000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'etapa7-a@example.invalid', '', clock_timestamp(), clock_timestamp(), clock_timestamp()),
 ('10000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'etapa7-b@example.invalid', '', clock_timestamp(), clock_timestamp(), clock_timestamp()),
 ('10000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'etapa7-employee@example.invalid', '', clock_timestamp(), clock_timestamp(), clock_timestamp());

INSERT INTO public.companies (id, name, legal_name) VALUES
 ('20000000-0000-4000-8000-000000000001','Etapa 7 test tenant A','QA legal name - Etapa 7 test tenant A'),
 ('20000000-0000-4000-8000-000000000002','Etapa 7 test tenant B','QA legal name - Etapa 7 test tenant B');
INSERT INTO public.branches (id, company_id, name, timezone) VALUES
 ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Test A', 'America/Mexico_City'),
 ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', 'Test B', 'America/Mexico_City');
INSERT INTO public.employees (id, company_id, branch_id, employee_number, first_name, last_name) VALUES
 ('40000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'TEST-A', 'Fixture', 'Uno'),
 ('40000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000002', 'TEST-B', 'Fixture', 'Dos');
UPDATE public.employees SET auth_user_id='10000000-0000-4000-8000-000000000003'
 WHERE id='40000000-0000-4000-8000-000000000001';
INSERT INTO public.company_memberships (id, company_id, user_id, role, active) VALUES
 ('50000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'owner', true),
 ('50000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 'owner', true),
 ('50000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'employee', true);
INSERT INTO public.supervisors (company_id, membership_id) VALUES
 ('20000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001');
INSERT INTO public.supervisor_branches (company_id, membership_id, branch_id) VALUES
 ('20000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001');
INSERT INTO public.authorized_devices (id, company_id, branch_id, membership_id, label) VALUES
 ('60000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'Test fixture device');
INSERT INTO public.break_rules (id, company_id, code, name, effective_from, counts_as_work, required) VALUES
 ('70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'test-paid', 'Test paid meal', '2026-01-01', true, false),
 ('70000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'test-unpaid', 'Test unpaid meal', '2026-01-01', false, false);

CREATE FUNCTION pg_temp.open_test_session(
  p_key text, p_local_date date, p_scheduled_start timestamptz,
  p_scheduled_end timestamptz, p_scheduled_minutes integer,
  p_late_tolerance integer, p_early_tolerance integer
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.attendance_sessions (
    id, company_id, employee_id, branch_id, local_work_date, timezone,
    scheduled_start_at, scheduled_end_at, scheduled_minutes,
    late_tolerance_minutes, early_departure_tolerance_minutes
  ) VALUES (
    v_id, '20000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001', p_local_date,
    'America/Mexico_City', p_scheduled_start, p_scheduled_end,
    p_scheduled_minutes, p_late_tolerance::smallint, p_early_tolerance::smallint
  );
  INSERT INTO pg_temp.test_sessions(test_key, session_id) VALUES (p_key, v_id);
  RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.test_event(
  p_key text, p_type public.attendance_event_type,
  p_at timestamptz, p_break_rule uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.attendance_events (
    company_id, session_id, event_type, recorded_by, device_id,
    idempotency_key, occurred_at, metadata
  ) VALUES (
    '20000000-0000-4000-8000-000000000001',
    (SELECT session_id FROM pg_temp.test_sessions WHERE test_key=p_key),
    p_type, '10000000-0000-4000-8000-000000000001',
    '60000000-0000-4000-8000-000000000001', gen_random_uuid(), p_at,
    CASE WHEN p_break_rule IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('break_rule_id', p_break_rule) END
  ) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Paid meal: 09:00-17:00 presence, with 13:00-14:00 paid.
SELECT pg_temp.open_test_session('paid', '2026-01-05', ('2026-01-05 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'), ('2026-01-05 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'), 480, 15, 15);
SELECT pg_temp.test_event('paid', 'clock_in', ('2026-01-05 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('paid', 'break_start', ('2026-01-05 13:00'::timestamp AT TIME ZONE 'America/Mexico_City'), '70000000-0000-4000-8000-000000000001');
SELECT pg_temp.test_event('paid', 'break_end', ('2026-01-05 14:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('paid', 'clock_out', ('2026-01-05 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));

-- Unpaid meal: schedule minutes correctly exclude its 60 minutes.
SELECT pg_temp.open_test_session('unpaid', '2026-01-06', ('2026-01-06 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'), ('2026-01-06 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'), 420, 15, 15);
SELECT pg_temp.test_event('unpaid', 'clock_in', ('2026-01-06 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('unpaid', 'break_start', ('2026-01-06 13:00'::timestamp AT TIME ZONE 'America/Mexico_City'), '70000000-0000-4000-8000-000000000002');
SELECT pg_temp.test_event('unpaid', 'break_end', ('2026-01-06 14:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('unpaid', 'clock_out', ('2026-01-06 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));

-- A 15-minute tolerance leaves only the minute beyond it as late.
SELECT pg_temp.open_test_session('late', '2026-01-07', ('2026-01-07 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'), ('2026-01-07 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'), 480, 15, 15);
SELECT pg_temp.test_event('late', 'clock_in', ('2026-01-07 09:16'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('late', 'clock_out', ('2026-01-07 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('early', '2026-01-08', ('2026-01-08 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'), ('2026-01-08 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'), 480, 15, 15);
SELECT pg_temp.test_event('early', 'clock_in', ('2026-01-08 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('early', 'clock_out', ('2026-01-08 16:44'::timestamp AT TIME ZONE 'America/Mexico_City'));

-- Overnight schedule resolves its end on the next local date.
SELECT pg_temp.open_test_session('night', '2026-01-09', ('2026-01-09 22:00'::timestamp AT TIME ZONE 'America/Mexico_City'), ('2026-01-10 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'), 480, 0, 0);
SELECT pg_temp.test_event('night', 'clock_in', ('2026-01-09 22:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('night', 'clock_out', ('2026-01-10 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'));

-- A Sunday with no schedule retains actual time but has no schedule overtime.
SELECT pg_temp.open_test_session('unscheduled', '2026-01-11', NULL, NULL, NULL, NULL, NULL);
SELECT pg_temp.test_event('unscheduled', 'clock_in', ('2026-01-11 12:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('unscheduled', 'clock_out', ('2026-01-11 13:00'::timestamp AT TIME ZONE 'America/Mexico_City'));

-- One hour over the schedule is detected separately from 30 minutes approved.
SELECT pg_temp.open_test_session('overtime', '2026-01-12', ('2026-01-12 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'), ('2026-01-12 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'), 480, 0, 0);
SELECT pg_temp.test_event('overtime', 'clock_in', ('2026-01-12 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('overtime', 'clock_out', ('2026-01-12 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
INSERT INTO public.overtime_authorizations (company_id, session_id, minutes, status, requested_by, decided_by, reason, decided_at)
SELECT '20000000-0000-4000-8000-000000000001', session_id, 30, 'approved',
  '10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Synthetic test approval', clock_timestamp()
FROM pg_temp.test_sessions WHERE test_key='overtime';

-- A clock-out during an unpaid break closes it as incomplete, not as complete.
SELECT pg_temp.open_test_session('incomplete', '2026-01-13', ('2026-01-13 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'), ('2026-01-13 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'), 420, 0, 0);
SELECT pg_temp.test_event('incomplete', 'clock_in', ('2026-01-13 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('incomplete', 'break_start', ('2026-01-13 13:00'::timestamp AT TIME ZONE 'America/Mexico_City'), '70000000-0000-4000-8000-000000000002');
SELECT pg_temp.test_event('incomplete', 'clock_out', ('2026-01-13 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));

-- Two 35-second unpaid rests exercise the final-rounding behavior in the view.
SELECT pg_temp.open_test_session('fractional', '2026-01-14', NULL, NULL, NULL, NULL, NULL);
SELECT pg_temp.test_event('fractional', 'clock_in', ('2026-01-14 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('fractional', 'break_start', ('2026-01-14 09:01'::timestamp AT TIME ZONE 'America/Mexico_City'), '70000000-0000-4000-8000-000000000002');
SELECT pg_temp.test_event('fractional', 'break_end', (('2026-01-14 09:01'::timestamp AT TIME ZONE 'America/Mexico_City') + interval '35 seconds'));
SELECT pg_temp.test_event('fractional', 'break_start', ('2026-01-14 09:02'::timestamp AT TIME ZONE 'America/Mexico_City'), '70000000-0000-4000-8000-000000000002');
SELECT pg_temp.test_event('fractional', 'break_end', (('2026-01-14 09:02'::timestamp AT TIME ZONE 'America/Mexico_City') + interval '35 seconds'));
SELECT pg_temp.test_event('fractional', 'clock_out', (('2026-01-14 09:00'::timestamp AT TIME ZONE 'America/Mexico_City') + interval '605 seconds'));

-- Synthetic ISO week crossing the 2026/2027 statutory effective date.
INSERT INTO public.labor_rule_sets(id,company_id,name,effective_from,effective_to,settings) VALUES
 ('71000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','Synthetic labor rules 2026','2026-01-01','2026-12-31','{}'),
 ('71000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','Synthetic labor rules 2027','2027-01-01',NULL,'{}');
INSERT INTO public.branches(id,company_id,name,timezone)
VALUES ('30000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000001','Test Tijuana','America/Tijuana');
SELECT pg_temp.open_test_session('year-end-2026','2026-12-30',('2026-12-30 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2026-12-30 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'),480,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000001'
 WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='year-end-2026');
SELECT pg_temp.test_event('year-end-2026','clock_in',('2026-12-30 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('year-end-2026','clock_out',('2026-12-30 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('year-start-2027','2027-01-01',('2027-01-01 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-01-01 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'),480,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002'
 WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='year-start-2027');
SELECT pg_temp.test_event('year-start-2027','clock_in',('2027-01-01 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('year-start-2027','clock_out',('2027-01-01 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('weekly-extra-1','2027-01-04',('2027-01-04 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-01-04 16:30'::timestamp AT TIME ZONE 'America/Mexico_City'),450,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002'
 WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-extra-1');
SELECT pg_temp.test_event('weekly-extra-1','clock_in',('2027-01-04 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-extra-1','clock_out',('2027-01-04 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('weekly-extra-2','2027-01-05',('2027-01-05 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-01-05 16:30'::timestamp AT TIME ZONE 'America/Mexico_City'),450,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002'
 WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-extra-2');
SELECT pg_temp.test_event('weekly-extra-2','clock_in',('2027-01-05 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-extra-2','clock_out',('2027-01-05 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('weekly-extra-3','2027-01-06',('2027-01-06 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-01-06 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'),480,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002' WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-extra-3');
SELECT pg_temp.test_event('weekly-extra-3','clock_in',('2027-01-06 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-extra-3','clock_out',('2027-01-06 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('weekly-extra-4','2027-01-07',('2027-01-07 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-01-07 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'),480,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002' WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-extra-4');
SELECT pg_temp.test_event('weekly-extra-4','clock_in',('2027-01-07 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-extra-4','clock_out',('2027-01-07 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('weekly-extra-5','2027-01-08',('2027-01-08 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-01-08 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'),480,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002' WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-extra-5');
SELECT pg_temp.test_event('weekly-extra-5','clock_in',('2027-01-08 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-extra-5','clock_out',('2027-01-08 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('weekly-extra-6','2027-01-09',('2027-01-09 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-01-09 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'),480,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002' WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-extra-6');
SELECT pg_temp.test_event('weekly-extra-6','clock_in',('2027-01-09 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-extra-6','clock_out',('2027-01-09 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
INSERT INTO public.overtime_authorizations (company_id,session_id,minutes,status,requested_by,decided_by,reason,decided_at)
SELECT '20000000-0000-4000-8000-000000000001',session_id,30,'approved',
 '10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Synthetic weekly approval',clock_timestamp()
FROM pg_temp.test_sessions WHERE test_key='weekly-extra-1';
SELECT pg_temp.open_test_session('weekly-extra-tijuana','2027-01-18',('2027-01-18 09:00'::timestamp AT TIME ZONE 'America/Tijuana'),('2027-01-18 16:30'::timestamp AT TIME ZONE 'America/Tijuana'),450,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002',
 branch_id='30000000-0000-4000-8000-000000000003',timezone='America/Tijuana'
 WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-extra-tijuana');
SELECT pg_temp.test_event('weekly-extra-tijuana','clock_in',('2027-01-18 09:00'::timestamp AT TIME ZONE 'America/Tijuana'));
SELECT pg_temp.test_event('weekly-extra-tijuana','clock_out',('2027-01-18 17:00'::timestamp AT TIME ZONE 'America/Tijuana'));
SELECT pg_temp.open_test_session('weekly-extra-mexico','2027-01-19',('2027-01-19 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-01-19 16:30'::timestamp AT TIME ZONE 'America/Mexico_City'),450,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002'
 WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-extra-mexico');
SELECT pg_temp.test_event('weekly-extra-mexico','clock_in',('2027-01-19 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-extra-mexico','clock_out',('2027-01-19 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));

-- Six twelve-hour day shifts cross the ordinary weekly limit and exercise the
-- no-double-count rule when daily and weekly overtime overlap.
SELECT pg_temp.open_test_session('weekly-legal-1','2027-02-01',('2027-02-01 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-02-01 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'),720,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002' WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-legal-1');
SELECT pg_temp.test_event('weekly-legal-1','clock_in',('2027-02-01 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-legal-1','clock_out',('2027-02-01 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('weekly-legal-2','2027-02-02',('2027-02-02 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-02-02 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'),720,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002' WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-legal-2');
SELECT pg_temp.test_event('weekly-legal-2','clock_in',('2027-02-02 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-legal-2','clock_out',('2027-02-02 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('weekly-legal-3','2027-02-03',('2027-02-03 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-02-03 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'),720,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002' WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-legal-3');
SELECT pg_temp.test_event('weekly-legal-3','clock_in',('2027-02-03 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-legal-3','clock_out',('2027-02-03 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('weekly-legal-4','2027-02-04',('2027-02-04 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-02-04 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'),720,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002' WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-legal-4');
SELECT pg_temp.test_event('weekly-legal-4','clock_in',('2027-02-04 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-legal-4','clock_out',('2027-02-04 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('weekly-legal-5','2027-02-05',('2027-02-05 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-02-05 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'),720,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002' WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-legal-5');
SELECT pg_temp.test_event('weekly-legal-5','clock_in',('2027-02-05 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-legal-5','clock_out',('2027-02-05 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.open_test_session('weekly-legal-6','2027-02-06',('2027-02-06 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-02-06 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'),720,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002' WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='weekly-legal-6');
SELECT pg_temp.test_event('weekly-legal-6','clock_in',('2027-02-06 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('weekly-legal-6','clock_out',('2027-02-06 18:00'::timestamp AT TIME ZONE 'America/Mexico_City'));

-- One shift crossing both the daily overtime allowance and 12-hour total-day ceiling.
SELECT pg_temp.open_test_session('daily-limit','2027-02-08',('2027-02-08 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2027-02-08 14:00'::timestamp AT TIME ZONE 'America/Mexico_City'),480,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000002' WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='daily-limit');
SELECT pg_temp.test_event('daily-limit','clock_in',('2027-02-08 06:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('daily-limit','clock_out',('2027-02-08 19:00'::timestamp AT TIME ZONE 'America/Mexico_City'));

-- Article 68's additional weekly allowance begins inside this ISO workweek.
SELECT pg_temp.open_test_session('article68-transition','2026-05-01',('2026-05-01 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'),('2026-05-01 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'),480,0,0);
UPDATE public.attendance_sessions SET labor_rule_set_id='71000000-0000-4000-8000-000000000001' WHERE id=(SELECT session_id FROM pg_temp.test_sessions WHERE test_key='article68-transition');
SELECT pg_temp.test_event('article68-transition','clock_in',('2026-05-01 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'));
SELECT pg_temp.test_event('article68-transition','clock_out',('2026-05-01 17:00'::timestamp AT TIME ZONE 'America/Mexico_City'));

-- Separate tenant B row verifies visibility using authenticated RLS claims.
INSERT INTO public.attendance_sessions (company_id, employee_id, branch_id, local_work_date, timezone, status, started_at, ended_at)
VALUES ('20000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000002',
  '30000000-0000-4000-8000-000000000002', '2026-01-12', 'America/Mexico_City', 'closed',
  ('2026-01-12 09:00'::timestamp AT TIME ZONE 'America/Mexico_City'),
  ('2026-01-12 10:00'::timestamp AT TIME ZONE 'America/Mexico_City'));

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
SELECT is((SELECT ordinary_limit_minutes FROM private.mexican_labor_weekly_limits('2026-01-01')),2880,'2026 ordinary weekly limit is 48 hours');
SELECT is((SELECT article_66_overtime_limit_minutes FROM private.mexican_labor_weekly_limits('2026-12-31')),540,'2026 overtime ceiling is nine hours through year end');
SELECT is((SELECT ordinary_limit_minutes FROM private.mexican_labor_weekly_limits('2027-01-01')),2760,'2027 ordinary weekly limit is 46 hours');
SELECT is((SELECT article_66_overtime_limit_minutes FROM private.mexican_labor_weekly_limits('2027-12-31')),540,'2027 overtime ceiling remains nine hours');
SELECT is((SELECT ordinary_limit_minutes FROM private.mexican_labor_weekly_limits('2028-01-01')),2640,'2028 ordinary weekly limit is 44 hours');
SELECT is((SELECT article_66_overtime_limit_minutes FROM private.mexican_labor_weekly_limits('2028-01-01')),600,'2028 overtime ceiling is ten hours');
SELECT is((SELECT ordinary_limit_minutes FROM private.mexican_labor_weekly_limits('2029-01-01')),2520,'2029 ordinary weekly limit is 42 hours');
SELECT is((SELECT article_66_overtime_limit_minutes FROM private.mexican_labor_weekly_limits('2029-01-01')),660,'2029 overtime ceiling is eleven hours');
SELECT is((SELECT ordinary_limit_minutes FROM private.mexican_labor_weekly_limits('2030-01-01')),2400,'2030 ordinary weekly limit is 40 hours');
SELECT is((SELECT article_66_overtime_limit_minutes FROM private.mexican_labor_weekly_limits('2030-01-01')),720,'2030 overtime ceiling is twelve hours');
SELECT ok((SELECT ordinary_limit_minutes IS NULL AND article_66_overtime_limit_minutes IS NULL AND article_68_additional_limit_minutes IS NULL FROM private.mexican_labor_weekly_limits('2025-12-31')),'pre-2026 dates do not receive the new statutory profile');
SELECT ok((SELECT ordinary_limit_minutes=2400 AND article_66_overtime_limit_minutes=720 FROM private.mexican_labor_weekly_limits('2031-01-01')),'the final statutory limits remain effective after 2030');
SELECT is((SELECT article_68_additional_limit_minutes FROM private.mexican_labor_weekly_limits('2026-04-30')),NULL::integer,'the amended Article 68 additional ceiling does not predate its effective date');
SELECT is((SELECT article_68_additional_limit_minutes FROM private.mexican_labor_weekly_limits('2026-05-01')),240,'the amended Article 68 adds at most four weekly hours from its effective date');
SELECT is((SELECT article_68_additional_limit_minutes FROM private.mexican_labor_weekly_limits('2027-01-01')),240,'the Article 68 additional weekly ceiling remains four hours after the transition');
SELECT is(private.mexican_daily_ordinary_limit('2026-01-05 09:00'::timestamp AT TIME ZONE 'America/Mexico_City','2026-01-05 17:00'::timestamp AT TIME ZONE 'America/Mexico_City','America/Mexico_City'),480,'day shift receives the eight-hour ordinary limit');
SELECT is(private.mexican_daily_ordinary_limit('2026-01-05 22:00'::timestamp AT TIME ZONE 'America/Mexico_City','2026-01-06 06:00'::timestamp AT TIME ZONE 'America/Mexico_City','America/Mexico_City'),420,'night shift receives the seven-hour ordinary limit across midnight');
SELECT is(private.mexican_daily_ordinary_limit('2026-01-06 00:00'::timestamp AT TIME ZONE 'America/Mexico_City','2026-01-06 06:00'::timestamp AT TIME ZONE 'America/Mexico_City','America/Mexico_City'),420,'a shift starting before 06:00 includes the previous local date night interval');
SELECT is(private.mexican_daily_ordinary_limit('2026-01-05 18:00'::timestamp AT TIME ZONE 'America/Mexico_City','2026-01-05 22:00'::timestamp AT TIME ZONE 'America/Mexico_City','America/Mexico_City'),450,'mixed shift receives the seven-and-a-half-hour ordinary limit');
SELECT has_view('public','attendance_labor_week_totals','weekly labor projection is available');
SELECT is((SELECT effective_work_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-01-05'),2324::bigint,'weekly effective work sums the saved Mexico City dates and overnight session');
SELECT is((SELECT scheduled_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-01-05'),2340::bigint,'weekly scheduled time remains distinct from actual work');
SELECT is((SELECT schedule_excess_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-01-05'),0::bigint,'schedule excess is not inferred from the unused legal weekly ceiling');
SELECT is((SELECT daily_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-01-05'),60::bigint,'the historical overnight shift classifies 60 minutes above its ordinary daily limit');
SELECT ok((SELECT daily_workday_classifications @> ARRAY['day','night']::text[] AND cardinality(daily_workday_classifications)=2 FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-01-05'),'weekly classification exposes both saved day and night schedule types');
SELECT is((SELECT legal_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-01-05'),60::bigint,'legal overtime includes the night-shift daily excess even below the weekly ordinary ceiling');
SELECT is((SELECT article_66_overtime_limit_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-01-05'),540,'weekly totals select limits by the saved local work date');
SELECT is((SELECT authorized_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-01-05'),0::bigint,'approved overtime remains separate from legal and schedule calculations');
SELECT is((SELECT classification_status FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-01-05'),'provisional_legal_classification','the weekly legal classification remains explicitly provisional');
SELECT is((SELECT timezone FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-01-05'),'America/Mexico_City','workweek uses the persisted local timezone');
SELECT is((SELECT effective_work_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-12-28'),960::bigint,'effective time accumulates by local date in a year-transition week');
SELECT is((SELECT legal_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-12-28'),NULL::bigint,'legal classification is withheld for weeks crossing statutory limits');
SELECT is((SELECT classification_status FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-12-28'),'crosses_statutory_change_review_required','week crossing the annual effective date is flagged for review');
SELECT is((SELECT cardinality(labor_rule_set_ids) FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-12-28'),2,'transition week retains the two historical labor rule-set snapshots');
SELECT is((SELECT schedule_excess_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-12-28'),0::bigint,'transition-week uncertainty does not alter the recorded schedule comparison');
SELECT is((SELECT effective_work_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-04'),2880::bigint,'weekly effective time accumulates six eight-hour local dates');
SELECT is((SELECT schedule_excess_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-04'),60::bigint,'schedule excess accumulates the positive daily deltas');
SELECT is((SELECT daily_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-04'),0::bigint,'daily day-shift actual time is below the statutory ordinary cap');
SELECT is((SELECT weekly_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-04'),120::bigint,'weekly actual time over the 46-hour cap is calculated separately from daily overtime');
SELECT is((SELECT legal_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-04'),120::bigint,'weekly-only overtime is classified without turning schedule excess into legal overtime');
SELECT is((SELECT authorized_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-04'),30::bigint,'approved authorization remains separate and is not inferred from overtime worked');
SELECT is((SELECT authorized_overtime_available FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-04'),true,'Owner with overtime permission can distinguish a genuine zero from unavailable data');
SELECT is((SELECT effective_work_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-18'),960::bigint,'a workweek accumulates sessions across two saved branch timezones');
SELECT is((SELECT timezone FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-18'),NULL::text,'a mixed-timezone workweek has no misleading single timezone');
SELECT is((SELECT cardinality(workweek_timezones) FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-18'),2,'all local timezones are preserved in the weekly projection');
SELECT is((SELECT legal_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-18'),NULL::bigint,'legal classification requires review when the workweek spans branch timezones');
SELECT is((SELECT classification_status FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-18'),'multiple_workweek_timezones_review_required','mixed-timezone weekly classification is explicitly flagged');
SELECT is((SELECT effective_work_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-01'),4320::bigint,'weekly effective work retains all six twelve-hour shifts');
SELECT is((SELECT daily_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-01'),1440::bigint,'daily overtime sums six four-hour exceedances');
SELECT is((SELECT weekly_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-01'),1560::bigint,'weekly overtime is independently visible alongside daily overtime');
SELECT is((SELECT legal_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-01'),NULL::bigint,'legal total is withheld rather than double-counting overlapping daily and weekly overtime');
SELECT is((SELECT classification_status FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-01'),'daily_weekly_overtime_overlap_review_required','overlap is surfaced as requiring allocation review');
SELECT is((SELECT days_over_article_66_frequency FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-01'),2,'six days with overtime exceed the four-day frequency limit by two days');
SELECT ok('article_66_four_days_per_week'=ANY((SELECT possible_noncompliance_flags FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-01')),'weekly projection identifies the possible Article 66 frequency issue');
SELECT is((SELECT weekly_overtime_over_article_66_limit_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-01'),1020::bigint,'weekly overtime over the Article 66 ceiling remains independently measurable');
SELECT is((SELECT weekly_overtime_over_article_68_limit_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-01'),780::bigint,'weekly overtime over the Article 68 additional ceiling remains independently measurable');
SELECT ok('article_68_weekly_additional_limit'=ANY((SELECT possible_noncompliance_flags FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-01')),'weekly projection flags possible work above both phased overtime allowances');
SELECT is((SELECT effective_work_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-08'),780::bigint,'daily limit projection preserves a thirteen-hour shift');
SELECT is((SELECT daily_overtime_over_article_66_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-08'),60::bigint,'daily overtime above the four-hour Article 66 allowance is reported separately');
SELECT is((SELECT daily_work_over_12h_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-08'),60::bigint,'time above the twelve-hour combined daily ceiling is surfaced without truncation');
SELECT ok('article_66_daily_four_hour_limit'=ANY((SELECT possible_noncompliance_flags FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-08')),'weekly projection flags the possible daily Article 66 limit issue');
SELECT ok('article_68_twelve_hour_daily_limit'=ANY((SELECT possible_noncompliance_flags FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-02-08')),'weekly projection flags the possible twelve-hour daily limit issue');
SELECT is((SELECT legal_overtime_minutes FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-04-27'),NULL::bigint,'a week spanning Article 68 effective date does not use one allowance across the entire week');
SELECT is((SELECT classification_status FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2026-04-27'),'crosses_statutory_change_review_required','the Article 68 weekly change is explicitly sent for review');

SELECT is((SELECT presence_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='paid')), 480, 'real paid-break session has 480 presence minutes');
SELECT is((SELECT all_break_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='paid')), 60, 'paid meal duration is still recorded');
SELECT is((SELECT non_work_break_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='paid')), 0, 'paid meal is not deducted');
SELECT is((SELECT effective_work_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='paid')), 480, 'paid meal session computes 480 effective minutes');
SELECT is((SELECT effective_work_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='unpaid')), 420, 'unpaid meal session computes 420 effective minutes');
SELECT is((SELECT schedule_delta_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='unpaid')), 0, 'unpaid meal schedule comparison uses 420 scheduled minutes');
SELECT is((SELECT lateness_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='late')), 1, 'real session applies the 15-minute late tolerance once');
SELECT is((SELECT early_departure_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='early')), 1, 'real session applies the 15-minute early-departure tolerance once');
SELECT is((SELECT presence_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='night')), 480, 'real overnight session computes eight hours');
SELECT is((SELECT ((scheduled_end_at AT TIME ZONE timezone)::date - (scheduled_start_at AT TIME ZONE timezone)::date) FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='night')), 1, 'overnight schedule end is the next local date');
SELECT is((SELECT detected_overtime_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='unscheduled')), NULL::integer, 'unscheduled real session has no detected schedule overtime');
SELECT is((SELECT effective_work_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='unscheduled')), 60, 'unscheduled session keeps its actual worked time');
SELECT is((SELECT detected_overtime_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='overtime')), 60, 'one-hour overtime is detected');
SELECT is((SELECT sum(minutes)::integer FROM public.overtime_authorizations WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='overtime') AND status='approved'), 30, 'approved overtime remains a separate 30-minute amount');
SELECT ok((SELECT has_incomplete_breaks FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='incomplete')), 'unfinished break is flagged incomplete');
SELECT is((SELECT effective_work_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='incomplete')), 240, 'incomplete unpaid break time is not counted as work');
SELECT is((SELECT presence_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='fractional')), 10, 'fractional-rest session presence rounds once to ten minutes');
SELECT is((SELECT non_work_break_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='fractional')), 1, 'fractional rests total seventy seconds');
SELECT is((SELECT effective_work_minutes FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='fractional')), 8, 'fractional unpaid rests are subtracted before final rounding');
INSERT INTO public.company_pay_period_rules (id, company_id, effective_from, biweekly_mode, anchor_date)
VALUES ('80000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '2026-01-01', 'calendar_half_month', '2026-01-01');
SELECT is((SELECT effective_work_minutes::bigint FROM public.attendance_period_totals WHERE period_type='daily' AND company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND period_start='2026-01-05'),
  (SELECT effective_work_minutes::bigint FROM public.attendance_session_totals WHERE session_id=(SELECT session_id FROM test_sessions WHERE test_key='paid')),
  'daily report total matches the detailed attendance row');
SELECT is((SELECT effective_work_minutes FROM public.attendance_period_totals WHERE period_type='weekly' AND company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND period_start='2026-01-05'),
  (SELECT sum(effective_work_minutes) FROM public.attendance_session_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND local_work_date BETWEEN '2026-01-05' AND '2026-01-11'),
  'weekly report total matches the sum of daily rows');
SELECT is((SELECT effective_work_minutes FROM public.attendance_period_totals WHERE period_type='biweekly' AND company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND period_start='2026-01-01'),
  (SELECT sum(effective_work_minutes) FROM public.attendance_session_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND local_work_date BETWEEN '2026-01-01' AND '2026-01-15'),
  'biweekly report follows the effective calendar-half payroll rule');
SELECT is((SELECT effective_work_minutes FROM public.attendance_period_totals WHERE period_type='monthly' AND company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND period_start='2026-01-01'),
  (SELECT sum(effective_work_minutes) FROM public.attendance_session_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND local_work_date BETWEEN '2026-01-01' AND '2026-01-31'),
  'monthly report total matches the sum of daily rows');

SELECT is((SELECT count(*)::integer FROM public.attendance_session_totals), 27, 'tenant A Owner sees only its twenty-seven sessions');
SELECT is((SELECT count(*)::integer FROM public.attendance_session_totals WHERE company_id='20000000-0000-4000-8000-000000000002'), 0, 'tenant A Owner cannot read tenant B sessions');
SELECT set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*)::integer FROM public.attendance_session_totals), 1, 'tenant B Owner sees its one session only');
SELECT is((SELECT count(*)::integer FROM public.attendance_session_totals WHERE company_id='20000000-0000-4000-8000-000000000001'), 0, 'tenant B Owner cannot read tenant A sessions');
SELECT is((SELECT count(*)::integer FROM public.attendance_labor_week_totals), 1, 'tenant B Owner sees only its own weekly labor row');
SELECT is((SELECT count(*)::integer FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001'), 0, 'tenant B Owner cannot read tenant A weekly labor projections');
SELECT set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000003', true);
SELECT is((SELECT authorized_overtime_minutes IS NULL AND NOT authorized_overtime_available FROM public.attendance_labor_week_totals WHERE company_id='20000000-0000-4000-8000-000000000001' AND employee_id='40000000-0000-4000-8000-000000000001' AND week_start='2027-01-04'),true,'Employee without overtime permission receives unavailable rather than zero authorization minutes');

SELECT * FROM finish();
ROLLBACK;
