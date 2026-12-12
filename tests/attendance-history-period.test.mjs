import assert from "node:assert/strict";
import test from "node:test";

import { dateInTimeZone, formatDateOnly } from "../src/lib/datetime.ts";
import { attendanceCalendarMonthGrid, attendanceCalendarRange, attendanceHistoryRange, initialAttendanceHistoryFilters, shiftAttendanceCalendarDate, suggestAttendanceHistoryGrouping } from "../src/lib/attendance/history-period.ts";

test("attendance history starts historical and includes all current employee states", () => {
  const defaults = initialAttendanceHistoryFilters(new URLSearchParams());
  assert.equal(defaults.period, "historical");
  assert.equal(defaults.employeeStatus, "all");
  assert.equal(defaults.employeeId, "");

  const legacy = initialAttendanceHistoryFilters(new URLSearchParams("from=2024-02-01&to=2024-03-01&branchId=20000000-0000-4000-8000-000000000001"));
  assert.equal(legacy.period, "custom");
  assert.equal(legacy.from, "2024-02-01");
  assert.equal(legacy.to, "2024-03-01");
  assert.equal(legacy.employeeStatus, "all");
});

test("daily, weekly, monthly, yearly, historical, and custom periods use work dates", () => {
  assert.deepEqual(attendanceHistoryRange("daily", "2024-02-29"), { from: "2024-02-29", to: "2024-02-29" });
  assert.deepEqual(attendanceHistoryRange("weekly", "2024-03-03"), { from: "2024-02-26", to: "2024-03-03" });
  assert.deepEqual(attendanceHistoryRange("monthly", "2024-02-29"), { from: "2024-02-01", to: "2024-02-29" });
  assert.deepEqual(attendanceHistoryRange("monthly", "2026-04-15"), { from: "2026-04-01", to: "2026-04-30" });
  assert.deepEqual(attendanceHistoryRange("yearly", "2024-11-05"), { from: "2024-01-01", to: "2024-12-31" });
  assert.deepEqual(attendanceHistoryRange("historical", "2026-11-27"), { from: "", to: "2026-11-27" });
  assert.deepEqual(attendanceHistoryRange("custom", "2026-11-27", "2020-01-01", "2024-12-31"), { from: "2020-01-01", to: "2024-12-31" });
  assert.throws(() => attendanceHistoryRange("custom", "2026-11-27", "2024-03-01", "2024-02-01"), RangeError);
});

test("work-date anchor follows the selected work timezone and is independent of overnight clock timestamps", () => {
  const instant = new Date("2026-01-01T02:00:00.000Z");
  const mexicoWorkDate = dateInTimeZone(instant, "America/Mexico_City");
  const aucklandWorkDate = dateInTimeZone(instant, "Pacific/Auckland");
  assert.equal(mexicoWorkDate, "2025-12-31");
  assert.equal(aucklandWorkDate, "2026-01-01");
  assert.deepEqual(attendanceHistoryRange("daily", mexicoWorkDate), { from: "2025-12-31", to: "2025-12-31" });
});

test("work-date labels stay on the database date across browser timezones", () => {
  const originalTimezone = process.env.TZ;
  try {
    for (const timezone of ["America/Los_Angeles", "America/Mexico_City", "UTC", "Pacific/Auckland"]) {
      process.env.TZ = timezone;
      assert.equal(formatDateOnly("2026-12-12"), "12 dic 2026", timezone);
      assert.equal(formatDateOnly("2026-12-11"), "11 dic 2026", timezone);
    }
  } finally {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  }
});

test("history charts choose a grouping suited to the selected period duration", () => {
  assert.equal(suggestAttendanceHistoryGrouping({ period: "daily", from: "2026-11-27", to: "2026-11-27" }), "day");
  assert.equal(suggestAttendanceHistoryGrouping({ period: "weekly", from: "2026-11-23", to: "2026-11-29" }), "day");
  assert.equal(suggestAttendanceHistoryGrouping({ period: "monthly", from: "2026-11-01", to: "2026-11-30" }), "day");
  assert.equal(suggestAttendanceHistoryGrouping({ period: "yearly", from: "2026-01-01", to: "2026-12-31" }), "month");
  assert.equal(suggestAttendanceHistoryGrouping({ period: "historical", from: "", to: "2026-11-27" }), "year");
  assert.equal(suggestAttendanceHistoryGrouping({ period: "custom", from: "2026-01-01", to: "2026-01-20" }), "day");
  assert.equal(suggestAttendanceHistoryGrouping({ period: "custom", from: "2026-01-01", to: "2027-01-01" }), "week");
  assert.equal(suggestAttendanceHistoryGrouping({ period: "custom", from: "2010-01-01", to: "2026-01-01" }), "year");
});

test("attendance calendar ranges navigate days, cross-month weeks, leap months, and annual summaries", () => {
  assert.deepEqual(attendanceCalendarRange("day", "2024-02-29"), { from: "2024-02-29", to: "2024-02-29", groupBy: "day" });
  assert.deepEqual(attendanceCalendarRange("week", "2021-01-01"), { from: "2020-12-28", to: "2021-01-03", groupBy: "day" });
  assert.deepEqual(attendanceCalendarRange("month", "2024-02-29"), { from: "2024-02-01", to: "2024-02-29", groupBy: "day" });
  assert.deepEqual(attendanceCalendarRange("year", "2024-02-29"), { from: "2024-01-01", to: "2024-12-31", groupBy: "month" });
  assert.equal(shiftAttendanceCalendarDate("2025-01-31", "month", 1), "2025-02-28");
  assert.equal(shiftAttendanceCalendarDate("2024-02-29", "year", 1), "2025-02-28");
  assert.equal(shiftAttendanceCalendarDate("2025-01-01", "day", -1), "2024-12-31");
  assert.equal(shiftAttendanceCalendarDate("2026-12-31", "year", 1), "2027-12-31");
});

test("month grid is Monday-first, handles leap February, and uses null outside dates", () => {
  const grid = attendanceCalendarMonthGrid("2024-02-01");
  assert.equal(grid.length, 35);
  assert.deepEqual(grid.slice(0, 3), [null, null, null]);
  assert.equal(grid[3], "2024-02-01");
  assert.equal(grid[31], "2024-02-29");
  assert.deepEqual(grid.slice(32), [null, null, null]);
});
