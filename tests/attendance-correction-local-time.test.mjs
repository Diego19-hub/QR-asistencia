import test from "node:test";
import assert from "node:assert/strict";

import { calculateCorrectionClockOut, correctionBreakMinutes, correctionOriginalBreakMinutes, correctionProposedBreakMinutes, correctionTotalBreakMinutes, localDateTimeAfterMinutes, localDateTimeCandidates, localDateTimeParts, mergeCorrectionBreaks, orderCorrectionEvents } from "../src/lib/attendance/correction-local-time.ts";

test("convierte la hora en la zona laboral y no en la zona del navegador", () => {
  const [candidate] = localDateTimeCandidates("2026-12-07", "09:25", "America/Mexico_City");
  assert.equal(candidate.iso, "2026-12-07T15:25:00.000Z");
  assert.deepEqual(localDateTimeParts(candidate.iso, "America/Mexico_City"), { date: "2026-12-07", time: "09:25" });
});

test("distingue horas inexistentes y repetidas durante cambios de horario", () => {
  assert.equal(localDateTimeCandidates("2024-03-10", "02:30", "America/New_York").length, 0);
  assert.equal(localDateTimeCandidates("2024-11-03", "01:30", "America/New_York").length, 2);
});

test("calcula el fin en el día siguiente y conserva el reloj de la zona laboral", () => {
  assert.deepEqual(localDateTimeAfterMinutes("2026-12-07", "09:25", 10 * 60, "America/Mexico_City"), { date: "2026-12-07", time: "19:25" });
  assert.deepEqual(localDateTimeAfterMinutes("2026-12-07", "23:30", 2 * 60, "America/Mexico_City"), { date: "2026-12-08", time: "01:30" });
  assert.equal(localDateTimeAfterMinutes("2024-11-03", "01:30", 60, "America/New_York"), null);
});

test("conserva descansos originales, los cuenta una sola vez y respeta descansos considerados trabajo", () => {
  const events = [
    { event_type: "clock_in", occurred_at: "2026-12-07T15:25:00.000Z" },
    { event_type: "break_start", occurred_at: "2026-12-07T17:25:00.000Z" },
    { event_type: "break_end", occurred_at: "2026-12-07T17:55:00.000Z" },
    { event_type: "clock_out", occurred_at: "2026-12-08T01:55:00.000Z" },
  ];
  const originalBreaks = [
    { started_at: "2026-12-07T17:25:00.000Z", ended_at: "2026-12-07T17:55:00.000Z", counts_as_work: false },
  ];
  const merged = mergeCorrectionBreaks(events, originalBreaks);
  assert.equal(merged.length, 4, "break events already in a corrected projection are not duplicated");
  assert.equal(correctionBreakMinutes(merged), 30);
  assert.equal(correctionProposedBreakMinutes(merged), 30);
  assert.deepEqual(calculateCorrectionClockOut("2026-12-07T15:25:00.000Z", 10 * 60, correctionBreakMinutes(merged), "America/Mexico_City"), {
    date: "2026-12-07", time: "19:55", candidates: [{ iso: "2026-12-08T01:55:00.000Z", offsetMinutes: -360 }],
  });
  const paidBreak = mergeCorrectionBreaks(events, [
    { ...originalBreaks[0], counts_as_work: true },
  ]);
  assert.equal(correctionBreakMinutes(paidBreak), 0, "a break paid as worked time is not deducted from proposed work twice");
  assert.equal(correctionProposedBreakMinutes(paidBreak), 30, "the preview still shows the full recorded break interval");
  assert.deepEqual(calculateCorrectionClockOut("2026-12-07T15:25:00.000Z", 10 * 60, 0, "America/Mexico_City"), {
    date: "2026-12-07", time: "19:25", candidates: [{ iso: "2026-12-08T01:25:00.000Z", offsetMinutes: -360 }],
  });
});

test("reordena cronológicamente la propuesta cuando se editan horas existentes", () => {
  const editedOut = "2026-12-08T01:55:00.000Z";
  const events = [
    { event_type: "clock_in", occurred_at: "2026-12-07T15:25:00.000Z" },
    { event_type: "break_start", occurred_at: "2026-12-07T19:00:00.000Z" },
    { event_type: "break_end", occurred_at: "2026-12-07T19:30:00.000Z" },
    { event_type: "clock_out", occurred_at: editedOut },
  ];
  const outOfOrder = [events[3], events[1], events[0], events[2]];
  assert.deepEqual(orderCorrectionEvents(outOfOrder), events);
  assert.equal(correctionBreakMinutes(orderCorrectionEvents(outOfOrder)), 30);
});

test("acumula los segundos de descansos antes de truncar los minutos como PostgreSQL", () => {
  const breaks = [
    { started_at: "2026-12-12T10:00:00Z", ended_at: "2026-12-12T10:00:20Z", counts_as_work: false },
    { started_at: "2026-12-12T11:00:00Z", ended_at: "2026-12-12T11:00:20Z", counts_as_work: false },
  ];
  assert.equal(correctionBreakMinutes([
    { event_type: "break_start", occurred_at: breaks[0].started_at },
    { event_type: "break_end", occurred_at: breaks[0].ended_at },
    { event_type: "break_start", occurred_at: breaks[1].started_at },
    { event_type: "break_end", occurred_at: breaks[1].ended_at },
  ]), 0);
  assert.equal(correctionTotalBreakMinutes(breaks), 0);
  assert.equal(correctionOriginalBreakMinutes(breaks), 0);
});
