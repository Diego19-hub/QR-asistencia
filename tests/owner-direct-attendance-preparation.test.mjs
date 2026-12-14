import assert from "node:assert/strict";
import test from "node:test";

import { buildConfirmedOwnerDirectBatch, confirmOwnerDirectBatchItem, previewOwnerDirectTemplate, summarizeOwnerDirectMovements } from "../src/lib/attendance/owner-direct-preparation.ts";

const reference = (overrides = {}) => ({
  source: "historical_assignment",
  label: "Horario semanal",
  workday: true,
  start: "09:00",
  end: "17:00",
  scheduledMinutes: 480,
  breaks: [{ start: "13:00", end: "13:30", minutes: 30, name: "Comida", countsAsWork: false, breakRuleId: "a0000000-0000-4000-8000-000000000001" }],
  ...overrides,
});

test("historical template creates a preview with linked break rules, never attendance evidence", () => {
  const preview = previewOwnerDirectTemplate(reference(), "2026-12-14", "America/Mexico_City");
  assert.equal(preview.available, true);
  if (!preview.available) return;
  assert.equal(preview.confirmationRequired, true);
  assert.equal(preview.source, "historical_assignment_template");
  assert.equal(preview.summary.movements[0]?.eventType, "clock_in");
  assert.equal(preview.summary.movements.at(-1)?.eventType, "clock_out");
  assert.equal(preview.summary.movements[1]?.breakRuleId, "a0000000-0000-4000-8000-000000000001");
  assert.equal(preview.summary.presenceMinutes, 480);
  assert.equal(preview.summary.breakMinutes, 30);
  assert.equal(preview.summary.effectiveWorkMinutes, 450);
});

test("overnight templates keep the next-day exit and count labor breaks correctly", () => {
  const preview = previewOwnerDirectTemplate(reference({
    start: "22:00", end: "06:00",
    breaks: [{ start: "02:00", end: "02:30", minutes: 30, name: "Descanso", countsAsWork: true, breakRuleId: "a0000000-0000-4000-8000-000000000002" }],
  }), "2026-12-14", "America/Mexico_City");
  assert.equal(preview.available, true);
  if (!preview.available) return;
  assert.equal(preview.summary.presenceMinutes, 480);
  assert.equal(preview.summary.breakMinutes, 30);
  assert.equal(preview.summary.nonWorkingBreakMinutes, 0);
  assert.equal(preview.summary.effectiveWorkMinutes, 480);
  assert.match(preview.summary.exitAt, /^2026-12-15T/);
});

test("collective preview retains multiple breaks and creates one all-or-nothing confirmed batch", () => {
  const template = reference({ breaks: [
    { start: "11:00", end: "11:15", minutes: 15, name: "Pausa 1", countsAsWork: true, breakRuleId: "a0000000-0000-4000-8000-000000000002" },
    { start: "14:00", end: "14:30", minutes: 30, name: "Comida", countsAsWork: false, breakRuleId: "a0000000-0000-4000-8000-000000000001" },
  ] });
  const preview = previewOwnerDirectTemplate(template, "2026-12-14", "America/Mexico_City");
  assert.equal(preview.available, true);
  if (!preview.available) return;
  assert.equal(preview.summary.movements.filter((event) => event.eventType === "break_start").length, 2);
  assert.equal(preview.summary.breakMinutes, 45);
  assert.equal(preview.summary.nonWorkingBreakMinutes, 30);
  assert.equal(preview.summary.effectiveWorkMinutes, 450);
  const base = {
    workDate: "2026-12-14", scheduleTemplateConfirmed: true, ownerConfirmed: true,
    movements: [{ eventType: "clock_in", occurredAt: "2026-12-14T09:00:00-06:00" }, { eventType: "clock_out", occurredAt: "2026-12-14T17:00:00-06:00" }],
  };
  assert.equal(buildConfirmedOwnerDirectBatch([{ ...base, employeeId: "b0000000-0000-4000-8000-000000000001" }, { ...base, employeeId: "b0000000-0000-4000-8000-000000000002" }])?.length, 2);
  assert.equal(buildConfirmedOwnerDirectBatch([{ ...base, employeeId: "b0000000-0000-4000-8000-000000000001" }, { ...base, employeeId: "b0000000-0000-4000-8000-000000000002", ownerConfirmed: false }]), null);
  assert.equal(buildConfirmedOwnerDirectBatch([{ ...base, employeeId: "b0000000-0000-4000-8000-000000000001" }, { ...base, employeeId: "b0000000-0000-4000-8000-000000000001" }]), null);
});

test("rest days, missing fixed times, and ambiguous wall times do not produce template movements", () => {
  assert.deepEqual(previewOwnerDirectTemplate(reference({ workday: false, start: null, end: null, breaks: [] }), "2026-12-14", "America/Mexico_City"), {
    available: false, confirmationRequired: true, source: "historical_assignment_template", reason: "rest_day",
  });
  assert.equal(previewOwnerDirectTemplate(reference({ start: null }), "2026-12-14", "America/Mexico_City").available, false);
  const ambiguous = previewOwnerDirectTemplate(reference({ start: "01:30", end: "05:00", breaks: [] }), "2026-11-01", "America/New_York");
  assert.equal(ambiguous.available, false);
  if (!ambiguous.available) assert.equal(ambiguous.reason, "ambiguous_local_time");
});

test("manual and collective submissions require explicit confirmation and valid ordered movements", () => {
  const movements = [
    { eventType: "clock_in", occurredAt: "2026-12-14T09:00:00-06:00" },
    { eventType: "break_start", occurredAt: "2026-12-14T13:00:00-06:00", breakRuleId: "a0000000-0000-4000-8000-000000000001" },
    { eventType: "break_end", occurredAt: "2026-12-14T13:30:00-06:00", breakRuleId: "a0000000-0000-4000-8000-000000000001" },
    { eventType: "clock_out", occurredAt: "2026-12-14T17:00:00-06:00" },
  ];
  const rules = new Map([["a0000000-0000-4000-8000-000000000001", false]]);
  assert.equal(summarizeOwnerDirectMovements(movements, rules)?.effectiveWorkMinutes, 450);
  const base = { employeeId: "b0000000-0000-4000-8000-000000000001", workDate: "2026-12-14", movements, scheduleTemplateConfirmed: true, breakRuleCountsAsWork: rules };
  assert.equal(confirmOwnerDirectBatchItem({ ...base, ownerConfirmed: false }), null);
  assert.deepEqual(confirmOwnerDirectBatchItem({ ...base, ownerConfirmed: true }), {
    employeeId: base.employeeId, workDate: base.workDate, ownerConfirmed: true, scheduleTemplateConfirmed: true,
    events: movements,
  });
  assert.equal(summarizeOwnerDirectMovements([movements[0], movements[3], movements[2]], rules), null);
});
