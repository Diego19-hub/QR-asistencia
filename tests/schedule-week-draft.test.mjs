import assert from "node:assert/strict";
import test from "node:test";

import { applyCommonMealTimes, createWeekDraft, getEnabledWeekdays, toggleWeekday } from "../src/lib/schedules/week-draft.ts";

const makeBreak = (id, name, start = "12:00", end = "12:30") => ({
  id, name, start, end, countsAsWork: false, requiresQr: false, required: false, maxMinutes: "",
});

function makeWeek(sourceDays) {
  return createWeekDraft(sourceDays);
}

test("applies common meal times only to enabled days and preserves other day settings", () => {
  const week = toggleWeekday(makeWeek([
    { iso_weekday: 1, start: "08:00", end: "16:00", breaks: [makeBreak("meal", "Comida", "12:00", "12:30"), makeBreak("rest", "Pausa", "10:00", "10:10")] },
    { iso_weekday: 2, start: "09:00", end: "17:00", breaks: [makeBreak("off-meal", "Comida", "12:00", "12:30")] },
    { iso_weekday: 3, start: "07:00", end: "15:00", breaks: [makeBreak("rest-only", "Descanso")] },
  ]), 2);
  const original = structuredClone(week);
  let nextId = 0;

  const result = applyCommonMealTimes(week, "13:00", "14:00", () => ({
    ...makeBreak(`new-${++nextId}`, "Comida"), countsAsWork: true, requiresQr: true,
  }));

  assert.deepEqual(result.blockedWeekdays, []);
  assert.deepEqual(getEnabledWeekdays(result.days).map((day) => day.weekday), [1, 3]);
  assert.deepEqual(result.days[1].breaks, [
    { ...original[1].breaks[0], start: "13:00", end: "14:00" },
    original[1].breaks[1],
  ]);
  assert.equal(result.days[1].start, original[1].start);
  assert.equal(result.days[1].end, original[1].end);
  assert.deepEqual(result.days[2], original[2], "non-working days remain untouched");
  assert.deepEqual(result.days[3].breaks, [
    original[3].breaks[0],
    { ...makeBreak("new-1", "Comida"), countsAsWork: true, requiresQr: true, start: "13:00", end: "14:00" },
  ]);
  assert.deepEqual(week, original, "the helper does not mutate its input");
});

test("refuses an over-limit application atomically", () => {
  const fullDayBreaks = Array.from({ length: 8 }, (_, index) => makeBreak(`rest-${index}`, `Pausa ${index}`));
  const week = makeWeek([
    { iso_weekday: 1, start: "08:00", end: "16:00", breaks: fullDayBreaks },
    { iso_weekday: 2, start: "08:00", end: "16:00", breaks: [makeBreak("meal", "Alimentos", "12:00", "13:00")] },
  ]);
  const original = structuredClone(week);

  const result = applyCommonMealTimes(week, "13:00", "14:00", () => makeBreak("new", "Comida"));

  assert.deepEqual(result.blockedWeekdays, [1]);
  assert.equal(result.days, week, "no workday is partially changed");
  assert.deepEqual(week, original);
});
