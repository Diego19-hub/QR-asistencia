import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { classifyAttendanceCalendarRows, datesWithPossibleInsufficientWeeklyRest, isMexicanSunday, mexicanMandatoryRestDay } from "../src/lib/attendance/mexican-labor-calendar.ts";

test("federal mandatory rest dates follow Article 74 dates without inventing local election dates", () => {
  assert.deepEqual(mexicanMandatoryRestDay("2026-01-01"), { code: "new_year", label: "Año Nuevo · descanso obligatorio" });
  assert.equal(mexicanMandatoryRestDay("2026-02-02")?.code, "constitution_day");
  assert.equal(mexicanMandatoryRestDay("2026-03-16")?.code, "benito_juarez_day");
  assert.equal(mexicanMandatoryRestDay("2026-05-01")?.code, "labor_day");
  assert.equal(mexicanMandatoryRestDay("2026-11-16")?.code, "revolution_day");
  assert.equal(mexicanMandatoryRestDay("2026-12-25")?.code, "christmas");
  assert.equal(mexicanMandatoryRestDay("2030-10-01")?.code, "federal_transfer");
  assert.equal(mexicanMandatoryRestDay("2026-10-01"), null);
  assert.equal(mexicanMandatoryRestDay("2018-12-01")?.code, "federal_transfer");
  assert.equal(mexicanMandatoryRestDay("2024-12-01"), null);
  assert.equal(mexicanMandatoryRestDay("2026-06-07"), null, "electoral dates require the applicable federal/local authority date or a recorded exception");
  assert.equal(mexicanMandatoryRestDay("2026-02-30"), null);
});

test("Sunday work is separate from the assigned weekly rest day", () => {
  assert.equal(isMexicanSunday("2026-12-13"), true);
  assert.equal(isMexicanSunday("2026-12-14"), false);
  const [sunday] = classifyAttendanceCalendarRows([{ employeeId: "e1", workDate: "2026-12-13", scheduledMinutes: 480 }]);
  assert.equal(sunday.legalCalendar.electoralRestDayStatus, "indeterminate_without_official_calendar");
  assert.equal(sunday.legalCalendar.sundayAttendanceRegistered, true);
  assert.equal(sunday.legalCalendar.scheduleReference, "historical_schedule_available");
  assert.equal(sunday.legalCalendar.weeklyRestReview, "not_indicated_by_available_records");
});

test("electoral uncertainty remains internal without rendering its incident label", () => {
  const [day] = classifyAttendanceCalendarRows([{ employeeId: "e1", workDate: "2026-12-13", scheduledMinutes: 480 }]);
  assert.equal(day.legalCalendar.electoralRestDayStatus, "indeterminate_without_official_calendar");
  for (const path of [
    "../src/components/schedules/schedule-management.tsx",
    "../src/components/reports/reports-dashboard.tsx",
    "../src/lib/reports/export-files.ts",
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.doesNotMatch(source, /Festivo electoral no verificado|Festivos electorales no verificados/u);
  }
});

test("only actual attendance on seven consecutive dates raises a weekly-rest review", () => {
  const seven = Array.from({ length: 7 }, (_, day) => `2026-12-${String(7 + day).padStart(2, "0")}`);
  assert.deepEqual([...datesWithPossibleInsufficientWeeklyRest(seven)].sort(), seven);
  assert.equal(datesWithPossibleInsufficientWeeklyRest([...seven.slice(0, 6), "2026-12-14"]).size, 0);
  assert.equal(datesWithPossibleInsufficientWeeklyRest([...seven, seven[0]]).size, 7, "duplicate sessions on a date do not multiply attendance days");
  const classified = classifyAttendanceCalendarRows(seven.map((workDate) => ({ employeeId: "e1", workDate, scheduledMinutes: null })));
  assert.ok(classified.every((row) => row.legalCalendar.weeklyRestReview === "possible_consecutive_seven_workdays"));
  assert.ok(classified.every((row) => row.legalCalendar.scheduleReference === "unavailable"));
  assert.ok(classifyAttendanceCalendarRows([{ employeeId: "e2", workDate: seven[0], scheduledMinutes: 480 }])[0].legalCalendar.weeklyRestReview === "not_indicated_by_available_records");
});
