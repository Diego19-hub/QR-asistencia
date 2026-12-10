import test from "node:test";
import assert from "node:assert/strict";

import { inferCorrectionScenario, prepareCorrectionScenarioEvents } from "../src/lib/attendance/correction-scenarios.ts";
import { createEmployeeCorrectionWizard, employeeAdjustmentPayload, employeeCorrectionWizardReducer } from "../src/lib/attendance/employee-correction-wizard.ts";

const clockIn = { event_type: "clock_in", occurred_at: "2026-12-08T15:00:00.000Z" };
const breakStart = { event_type: "break_start", occurred_at: "2026-12-08T18:00:00.000Z", counts_as_work: false };
const breakEnd = { event_type: "break_end", occurred_at: "2026-12-08T18:30:00.000Z", counts_as_work: false };
const clockOut = { event_type: "clock_out", occurred_at: "2026-12-09T00:00:00.000Z" };

test("detecta entrada/salida faltantes y movimientos incorrectos a partir de la sesión", () => {
  assert.equal(inferCorrectionScenario([clockOut]), "forgot_clock_in");
  assert.equal(inferCorrectionScenario([clockIn]), "forgot_clock_out");
  assert.equal(inferCorrectionScenario([]), "forgot_both_movements");
  assert.equal(inferCorrectionScenario([clockIn, clockOut]), "correct_clock_in_out");
});

test("prepara campos condicionales sin perder registros válidos ni descansos múltiples", () => {
  const original = [clockIn, breakStart, breakEnd, clockOut];
  const missingOut = prepareCorrectionScenarioEvents([clockIn, breakStart, breakEnd], "forgot_clock_out");
  assert.deepEqual(missingOut, [clockIn, breakStart, breakEnd, { event_type: "clock_out", occurred_at: "" }]);
  const missingIn = prepareCorrectionScenarioEvents([breakStart, breakEnd, clockOut], "forgot_clock_in");
  assert.deepEqual(missingIn, [{ event_type: "clock_in", occurred_at: "" }, breakStart, breakEnd, clockOut]);
  const both = prepareCorrectionScenarioEvents(original, "forgot_both_movements");
  assert.deepEqual(both, [{ ...clockIn, occurred_at: "" }, breakStart, breakEnd, { ...clockOut, occurred_at: "" }]);
  assert.deepEqual(prepareCorrectionScenarioEvents(original, "correct_clock_in_out"), original);
});

test("conserva el borrador de movimientos y motivo al regresar entre etapas", () => {
  let state = createEmployeeCorrectionWizard([clockIn, clockOut]);
  state = employeeCorrectionWizardReducer(state, { type: "select-scenario", scenario: "forgot_clock_out" });
  state = employeeCorrectionWizardReducer(state, { type: "change-proposal", proposal: [clockIn, { event_type: "clock_out", occurred_at: "2026-12-09T01:00:00.000Z" }] });
  state = employeeCorrectionWizardReducer(state, { type: "change-reason", reason: "La salida se registró después." });
  state = employeeCorrectionWizardReducer(state, { type: "next" });
  state = employeeCorrectionWizardReducer(state, { type: "next" });
  assert.equal(state.step, 3);
  state = employeeCorrectionWizardReducer(state, { type: "back" });
  state = employeeCorrectionWizardReducer(state, { type: "back" });
  assert.equal(state.step, 1);
  assert.equal(state.reason, "La salida se registró después.");
  assert.deepEqual(state.proposal, [clockIn, { event_type: "clock_out", occurred_at: "2026-12-09T01:00:00.000Z" }]);
});

test("el cambio de incidencia actualiza movimientos requeridos sin borrar descansos o el motivo", () => {
  let state = createEmployeeCorrectionWizard([clockIn, breakStart, breakEnd, clockOut]);
  state = employeeCorrectionWizardReducer(state, { type: "change-reason", reason: "El inicio fue posterior." });
  state = employeeCorrectionWizardReducer(state, { type: "select-scenario", scenario: "forgot_both_movements" });
  assert.equal(state.reason, "El inicio fue posterior.");
  assert.deepEqual(state.proposal, [{ ...clockIn, occurred_at: "" }, breakStart, breakEnd, { ...clockOut, occurred_at: "" }]);
});

test("el envío conserva el contrato de la API de propuestas y omite campos solo de UI", () => {
  assert.deepEqual(employeeAdjustmentPayload("request-1", "session-1", "Faltó la salida", [clockIn, clockOut]), {
    requestId: "request-1",
    sessionId: "session-1",
    reason: "Faltó la salida",
    proposedEvents: [clockIn, clockOut],
  });
});
