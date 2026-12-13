import test from "node:test";
import assert from "node:assert/strict";

import { calculateCorrectionClockOut, correctionBreakMinutes, localDateTimeCandidates } from "../src/lib/attendance/correction-local-time.ts";
import { correctionClockOutDateAfterTimeEdit, correctionEffectiveMinutes, correctionScheduleEvents, mergeCorrectionScheduleReference, switchCorrectionPreparationMode } from "../src/lib/attendance/correction-preparation.ts";
import { prepareCorrectionScenarioEvents } from "../src/lib/attendance/correction-scenarios.ts";

const weekdayReference = {
  source: "historical_assignment",
  label: "Horario de tienda",
  workday: true,
  start: "09:00:00",
  end: "18:00:00",
  scheduledMinutes: 510,
  breaks: [
    { start: "13:00:00", end: "14:00:00", minutes: 60, name: "Comida", countsAsWork: false },
    { start: "16:00:00", end: "16:15:00", minutes: 15, name: "Pausa", countsAsWork: true },
  ],
};

test("jornada habitual incluye descansos múltiples y distingue el descanso laborado", () => {
  const events = correctionScheduleEvents(weekdayReference, "2026-12-08", "America/Mexico_City");
  assert.ok(events);
  assert.deepEqual(events.map((event) => [event.event_type, event.occurred_at, event.counts_as_work]), [
    ["clock_in", "2026-12-08T15:00:00.000Z", undefined],
    ["break_start", "2026-12-08T19:00:00.000Z", false],
    ["break_end", "2026-12-08T20:00:00.000Z", false],
    ["break_start", "2026-12-08T22:00:00.000Z", true],
    ["break_end", "2026-12-08T22:15:00.000Z", true],
    ["clock_out", "2026-12-09T00:00:00.000Z", undefined],
  ]);
  assert.equal(correctionBreakMinutes(events), 60);
  assert.equal(correctionEffectiveMinutes(events), 480);
});

test("jornada habitual cruza medianoche y coloca descansos en la fecha laboral correcta", () => {
  const reference = { ...weekdayReference, start: "22:00:00", end: "06:00:00", breaks: [
    { start: "01:00:00", end: "01:30:00", minutes: 30, name: "Comida nocturna", countsAsWork: false },
    { start: "04:00:00", end: "04:10:00", minutes: 10, name: "Pausa", countsAsWork: true },
  ] };
  const events = correctionScheduleEvents(reference, "2026-12-08", "America/Mexico_City");
  assert.ok(events);
  assert.equal(events[0].occurred_at, "2026-12-09T04:00:00.000Z");
  assert.equal(events.at(-1).occurred_at, "2026-12-09T12:00:00.000Z");
  assert.equal(events[1].occurred_at, "2026-12-09T07:00:00.000Z");
  assert.equal(events[3].occurred_at, "2026-12-09T10:00:00.000Z");
});

test("ordena descansos nocturnos por instante, aunque el horario los entregue por hora de reloj", () => {
  const reference = { ...weekdayReference, start: "22:00:00", end: "06:00:00", breaks: [
    { start: "00:30:00", end: "00:45:00", minutes: 15, name: "Pausa después de medianoche", countsAsWork: true },
    { start: "23:15:00", end: "23:30:00", minutes: 15, name: "Pausa antes de medianoche", countsAsWork: false },
  ] };
  const events = correctionScheduleEvents(reference, "2026-12-08", "America/Mexico_City");
  assert.ok(events);
  assert.deepEqual(events.slice(1, 5).map((event) => event.occurred_at), [
    "2026-12-09T05:15:00.000Z",
    "2026-12-09T05:30:00.000Z",
    "2026-12-09T06:30:00.000Z",
    "2026-12-09T06:45:00.000Z",
  ]);
  assert.equal(events[1].counts_as_work, false);
  assert.equal(events[3].counts_as_work, true);
});

test("rechaza horario asignado con fechas inválidas u hora local inexistente", () => {
  assert.equal(correctionScheduleEvents(weekdayReference, "2026-02-30", "America/Mexico_City"), null);
  assert.equal(correctionScheduleEvents({ ...weekdayReference, start: "02:30:00", end: "04:00:00" }, "2024-03-10", "America/New_York"), null);
  assert.equal(correctionScheduleEvents({ ...weekdayReference, workday: false }, "2026-12-08", "America/Mexico_City"), null);
  const unordered = correctionScheduleEvents({ ...weekdayReference, breaks: [weekdayReference.breaks[1], weekdayReference.breaks[0]] }, "2026-12-08", "America/Mexico_City");
  assert.ok(unordered);
  assert.deepEqual(unordered.slice(1, 5).map((event) => event.occurred_at), [
    "2026-12-08T19:00:00.000Z",
    "2026-12-08T20:00:00.000Z",
    "2026-12-08T22:00:00.000Z",
    "2026-12-08T22:15:00.000Z",
  ]);
});

test("cálculo por tiempo efectivo suma solo descansos no laborados y funciona de noche", () => {
  const events = [
    { event_type: "clock_in", occurred_at: "2026-12-09T04:00:00.000Z" },
    { event_type: "break_start", occurred_at: "2026-12-09T07:00:00.000Z", counts_as_work: false },
    { event_type: "break_end", occurred_at: "2026-12-09T07:30:00.000Z", counts_as_work: false },
    { event_type: "break_start", occurred_at: "2026-12-09T10:00:00.000Z", counts_as_work: true },
    { event_type: "break_end", occurred_at: "2026-12-09T10:15:00.000Z", counts_as_work: true },
    { event_type: "clock_out", occurred_at: "2026-12-09T12:00:00.000Z" },
  ];
  assert.equal(correctionEffectiveMinutes(events), 450);
  assert.deepEqual(calculateCorrectionClockOut(events[0].occurred_at, 7 * 60 + 30, correctionBreakMinutes(events), "America/Mexico_City"), {
    date: "2026-12-09", time: "06:00", candidates: [{ iso: "2026-12-09T12:00:00.000Z", offsetMinutes: -360 }],
  });
});

test("cambiar a jornada habitual rellena solo faltantes y conserva movimientos válidos y descansos existentes", () => {
  const referenceEvents = correctionScheduleEvents(weekdayReference, "2026-12-08", "America/Mexico_City");
  assert.ok(referenceEvents);
  const existing = [
    { event_type: "clock_in", occurred_at: "2026-12-08T15:10:00.000Z" },
    { event_type: "break_start", occurred_at: "2026-12-08T19:10:00.000Z", counts_as_work: true },
    { event_type: "break_end", occurred_at: "2026-12-08T19:20:00.000Z", counts_as_work: true },
    { event_type: "clock_out", occurred_at: "" },
  ];
  const merged = mergeCorrectionScheduleReference(existing, referenceEvents);
  assert.equal(merged.find((event) => event.event_type === "clock_in")?.occurred_at, existing[0].occurred_at);
  assert.equal(merged.find((event) => event.event_type === "clock_out")?.occurred_at, "2026-12-09T00:00:00.000Z");
  assert.equal(merged.filter((event) => event.event_type === "break_start").length, 1);
  assert.equal(merged.find((event) => event.event_type === "break_start")?.counts_as_work, true);
  assert.equal(merged.length, 4);
});

test("la calculadora rechaza duración inválida y el cambio a horario personalizado conserva la propuesta", () => {
  const events = [{ event_type: "clock_in", occurred_at: "fecha-inválida" }, { event_type: "clock_out", occurred_at: "" }];
  assert.equal(calculateCorrectionClockOut(events[0].occurred_at, 480, 0, "America/Mexico_City"), null);
  const usual = switchCorrectionPreparationMode(events, "usual_schedule");
  const hours = switchCorrectionPreparationMode(usual.events, "worked_hours");
  const custom = switchCorrectionPreparationMode(hours.events, "custom");
  assert.equal(custom.mode, "custom");
  assert.equal(custom.events, events, "mode changes keep the same draft movements");
  assert.deepEqual(events, [{ event_type: "clock_in", occurred_at: "fecha-inválida" }, { event_type: "clock_out", occurred_at: "" }]);
});

test("una propuesta sin evidencia original prepara entrada y salida editables en todas las modalidades", () => {
  for (const scenario of ["no_recorded_day", "correct_clock_in_out"]) {
    const proposal = prepareCorrectionScenarioEvents([], scenario);
    assert.deepEqual(proposal.map(({ event_type, occurred_at }) => [event_type, occurred_at]), [
      ["clock_in", ""], ["clock_out", ""],
    ]);
    for (const mode of ["usual_schedule", "worked_hours", "custom"]) {
      const switched = switchCorrectionPreparationMode(proposal, mode);
      assert.equal(switched.events.find((event) => event.event_type === "clock_in")?.occurred_at, "");
      assert.equal(switched.events.find((event) => event.event_type === "clock_out")?.occurred_at, "");
    }
  }
});

test("SQL parity: accumulate break seconds before truncating the effective minutes", () => {
  const events = [
    { event_type: "clock_in", occurred_at: "2026-12-12T09:00:00Z" },
    { event_type: "break_start", occurred_at: "2026-12-12T10:00:00Z" },
    { event_type: "break_end", occurred_at: "2026-12-12T10:00:20Z" },
    { event_type: "break_start", occurred_at: "2026-12-12T11:00:00Z" },
    { event_type: "break_end", occurred_at: "2026-12-12T11:00:20Z" },
    { event_type: "clock_out", occurred_at: "2026-12-12T17:00:00Z" },
  ];
  assert.equal(correctionEffectiveMinutes(events), 479);
  assert.equal(correctionBreakMinutes(events), 0);
  const original = structuredClone(events);
  assert.equal(correctionEffectiveMinutes(events.map(event => ({ ...event, counts_as_work: true }))), 480);
  assert.deepEqual(events, original);
});

test("original long evidence stays intact while corrected, declared and night proposals use their own instants", () => {
  const original = [
    { event_type: "clock_in", occurred_at: "2026-12-11T09:00:00Z" },
    { event_type: "clock_out", occurred_at: "2026-12-12T19:00:00Z" },
  ];
  const snapshot = structuredClone(original);
  assert.equal(correctionEffectiveMinutes(original), 2040);
  const corrected = original.map(event => ({ ...event, occurred_at: event.event_type === "clock_out" ? "2026-12-11T19:00:00Z" : event.occurred_at }));
  assert.equal(correctionEffectiveMinutes(corrected), 600);
  const declared = corrected.map(event => ({ ...event }));
  assert.equal(correctionEffectiveMinutes(declared), 600);
  const night = [
    { event_type: "clock_in", occurred_at: "2026-12-11T22:00:00Z" },
    { event_type: "clock_out", occurred_at: "2026-12-12T06:00:00Z" },
  ];
  assert.equal(correctionEffectiveMinutes(night), 480);
  assert.deepEqual(original, snapshot);
});

test("editing a stale over-24-hour clock-out replaces its date while preserving ordinary and overnight dates", () => {
  const timezone = "America/Mexico_City";
  const entry = "2026-12-11T15:00:00.000Z"; // 09:00 local
  const staleExit = "2026-12-12T21:00:00.000Z"; // 15:00 local, 30 hours after entry
  assert.equal(correctionClockOutDateAfterTimeEdit(entry, staleExit, "17:00", timezone), "2026-12-11");

  const ordinaryExit = "2026-12-11T23:00:00.000Z"; // 17:00 local, same work date
  assert.equal(correctionClockOutDateAfterTimeEdit(entry, ordinaryExit, "18:00", timezone), null);

  const nightEntry = "2026-12-12T04:00:00.000Z"; // 22:00 local
  const nightExit = "2026-12-12T12:00:00.000Z"; // 06:00 next day, 8 hours
  assert.equal(correctionClockOutDateAfterTimeEdit(nightEntry, nightExit, "05:30", timezone), null);

  const staleNightExit = "2026-12-13T12:00:00.000Z"; // 06:00 two days later
  assert.equal(correctionClockOutDateAfterTimeEdit(nightEntry, staleNightExit, "06:00", timezone), "2026-12-12");
});

test("successive correction timelines replace the current projection without changing raw evidence", () => {
  const original = [
    { event_type: "clock_in", occurred_at: "2026-12-11T15:00:00.000Z" },
    { event_type: "clock_out", occurred_at: "2026-12-12T21:00:00.000Z" },
  ];
  const evidence = structuredClone(original);
  const versionOne = [original[0], { event_type: "clock_out", occurred_at: "2026-12-11T23:00:00.000Z" }];
  const versionTwo = [original[0], { event_type: "clock_out", occurred_at: "2026-12-12T00:00:00.000Z" }];

  assert.equal(correctionEffectiveMinutes(original), 1800);
  assert.equal(correctionEffectiveMinutes(versionOne), 480);
  assert.equal(correctionEffectiveMinutes(versionTwo), 540);
  assert.notEqual(correctionEffectiveMinutes(versionTwo), correctionEffectiveMinutes(versionOne) + 540);
  assert.deepEqual(original, evidence);

  const overnightOne = [
    { event_type: "clock_in", occurred_at: "2026-12-11T04:00:00.000Z" },
    { event_type: "clock_out", occurred_at: "2026-12-11T12:00:00.000Z" },
  ];
  const overnightTwo = [overnightOne[0], { event_type: "clock_out", occurred_at: "2026-12-11T12:30:00.000Z" }];
  assert.equal(correctionEffectiveMinutes(overnightOne), 480);
  assert.equal(correctionEffectiveMinutes(overnightTwo), 510);
});

test("the editor can prepare an 8-hour replacement from 30 h 40 min without hiding overtime against a 5-hour schedule", () => {
  const timezone = "America/Mexico_City";
  const original = [
    { event_type: "clock_in", occurred_at: "2026-12-05T15:00:00.000Z" }, // 09:00 local
    { event_type: "break_start", occurred_at: "2026-12-05T19:00:00.000Z", counts_as_work: false }, // 13:00
    { event_type: "break_end", occurred_at: "2026-12-05T20:00:00.000Z", counts_as_work: false }, // 14:00
    { event_type: "clock_out", occurred_at: "2026-12-06T21:40:00.000Z" }, // 15:40 next day
  ];
  const originalEvidence = structuredClone(original);
  assert.equal(Date.parse(original[3].occurred_at) - Date.parse(original[0].occurred_at), 30 * 60 * 60_000 + 40 * 60_000);

  const correctedDate = correctionClockOutDateAfterTimeEdit(original[0].occurred_at, original[3].occurred_at, "18:00", timezone);
  assert.equal(correctedDate, "2026-12-05");
  const correctedExit = localDateTimeCandidates(correctedDate, "18:00", timezone);
  assert.equal(correctedExit.length, 1);
  const corrected = original.map((event) => event.event_type === "clock_out" ? { ...event, occurred_at: correctedExit[0].iso } : { ...event });
  const effectiveMinutes = correctionEffectiveMinutes(corrected);
  assert.equal(effectiveMinutes, 480);

  assert.equal(Math.max(0, effectiveMinutes - 480), 0, "an applicable 8-hour schedule has no excess");
  assert.equal(Math.max(0, effectiveMinutes - 300), 180, "a 5-hour schedule retains 3 hours of detected excess");
  assert.deepEqual(original, originalEvidence, "source evidence remains unchanged after preparing the replacement");
});
