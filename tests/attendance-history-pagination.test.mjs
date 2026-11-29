import assert from "node:assert/strict";
import test from "node:test";

import { decodeAttendanceHistoryCursor, encodeAttendanceHistoryCursor } from "../src/lib/attendance/history-cursor.ts";

const context = {
  companyId: "10000000-0000-4000-8000-000000000001",
  from: "2020-01-01",
  to: "2026-12-31",
  branchId: "20000000-0000-4000-8000-000000000001",
  employeeId: null,
  employeeStatus: "all",
  period: "historical",
  status: "closed",
  pageSize: 50,
};
const position = { localWorkDate: "2026-11-27", id: "30000000-0000-4000-8000-000000000001" };

test("attendance history cursor round-trips the stable work-date and id boundary", () => {
  const token = encodeAttendanceHistoryCursor(position, context);
  assert.deepEqual(decodeAttendanceHistoryCursor(token, context), { ...position, context });
});

test("attendance history cursor rejects changed company, filters, page size, and malformed boundaries", () => {
  const token = encodeAttendanceHistoryCursor(position, context);
  assert.equal(decodeAttendanceHistoryCursor(token, { ...context, companyId: "10000000-0000-4000-8000-000000000002" }), null);
  assert.equal(decodeAttendanceHistoryCursor(token, { ...context, status: "all" }), null);
  assert.equal(decodeAttendanceHistoryCursor(token, { ...context, period: "monthly" }), null);
  assert.equal(decodeAttendanceHistoryCursor(token, { ...context, employeeStatus: "inactive" }), null);
  assert.equal(decodeAttendanceHistoryCursor(token, { ...context, pageSize: 100 }), null);

  const invalidDate = Buffer.from(JSON.stringify({ ...context, ...position, localWorkDate: "2026-02-31" })).toString("base64url");
  const invalidId = Buffer.from(JSON.stringify({ ...context, ...position, id: "not-a-uuid" })).toString("base64url");
  assert.equal(decodeAttendanceHistoryCursor(invalidDate, context), null);
  assert.equal(decodeAttendanceHistoryCursor(invalidId, context), null);
  assert.equal(decodeAttendanceHistoryCursor("!invalid", context), null);
});
