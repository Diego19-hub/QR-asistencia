import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { staleSessionClockOutConfirmation } from "../src/lib/attendance/open-session-confirmation.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("a next-day clock-out confirmation explains the actual effect and lets a valid late shift proceed", () => {
  const message = staleSessionClockOutConfirmation({
    workDate: "2026-12-03",
    scheduledEndAt: "2026-12-03T23:00:00.000Z",
    scheduleVerified: true,
  });
  assert.match(message, /jornada del 2026-12-03 sigue abierta/);
  assert.match(message, /se conservará la entrada/);
  assert.match(message, /hora actual como salida/);
  assert.match(message, /permanencia y el excedente/);
  assert.match(message, /más de un día/);
  assert.match(message, /jornada nueva o solicita una corrección/);

  const noSchedule = staleSessionClockOutConfirmation({ workDate: "2026-12-05", scheduledEndAt: null, scheduleVerified: false });
  assert.match(noSchedule, /No hay un fin programado histórico verificable/);
});

test("both online QR scanners require explicit confirmation only before closing a flagged stale shift", () => {
  for (const path of ["../src/components/scanner/mobile-scanner.tsx", "../src/components/scanner/autonomous-terminal.tsx"]) {
    const source = read(path);
    assert.match(source, /selected(?:Action|Event) === "clock_out" && preview\.openSessionWarning\s*&&\s*!window\.confirm\(staleSessionClockOutConfirmation\(preview\.openSessionWarning\)\)/);
  }
});

test("the correction editor warns when QR-071.1 suggests changing a stale exit date and leaves it editable", () => {
  const source = read("../src/components/attendance/attendance-correction-events-editor.tsx");
  assert.match(source, /correctionClockOutDateAfterTimeEdit\(/);
  assert.match(source, /!dateEdited && suggestedClockOutDate && suggestedClockOutDate !== date/);
  assert.match(source, /showClockOutDateWarning \? <p role="status"/);
  assert.match(source, /Puedes cambiarla si la jornada realmente continuó otro día/);
});

test("the database trigger rejects identical event timelines after the authorized snapshot trigger", () => {
  const migration = read("../supabase/migrations/20261213173328_qr0714_prevent_noop_attendance_corrections.sql");
  assert.match(migration, /language sql stable set search_path = ''/);
  assert.match(migration, /array_agg\(\(e\.value->>'occurred_at'\)::timestamptz order by e\.ordinality\)/);
  assert.match(migration, /message='correction_proposal_no_effective_changes'/);
  assert.match(migration, /create trigger zzzz_attendance_correction_noop_guard/);
  assert.match(migration, /revoke all on function private\.reject_noop_attendance_correction_proposal\(\) from public,anon,authenticated,service_role/);
  for (const path of [
    "../src/app/api/attendance/adjustments/route.ts",
    "../src/app/api/employee/adjustments/route.ts",
    "../src/app/api/supervisor/attendance-adjustments/route.ts",
  ]) assert.match(read(path), /adjustment_no_effective_change/);
});
