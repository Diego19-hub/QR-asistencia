import assert from "node:assert/strict";
import test from "node:test";

import { createReportRequestDiagnostics, withRequestId } from "../src/lib/observability/report-request-diagnostics.ts";

test("report diagnostics correlate concurrent failures without logging request data", () => {
  const originalInfo = console.info;
  const output = [];
  console.info = (line) => output.push(String(line));
  try {
    const first = createReportRequestDiagnostics("GET /api/reports");
    const second = createReportRequestDiagnostics("GET /api/reports/export", "xlsx");
    second.setPhase("xlsx_generation");
    second.dependency("rpc", "synthetic_rpc", 1, "secret012345678901234567890123456789");
    second.finish(200);
    first.setPhase("weekly_classification");
    first.dependency("query", "attendance_labor_week_totals", 31, "57014", 2, 2, 44);
    first.failed("weekly_classification", "57014");
    const response = withRequestId(Response.json({ error: { code: "labor_week_report_unavailable" } }, { status: 503 }), first.requestId);
    assert.equal(response.headers.get("x-request-id"), first.requestId);
    first.finish(503, "labor_week_report_unavailable");
  } finally {
    console.info = originalInfo;
  }

  assert.equal(output.length, 2);
  const concurrency = JSON.parse(output[0]);
  assert.equal(concurrency.route, "GET /api/reports/export");
  assert.equal(concurrency.format, "xlsx");
  assert.ok(concurrency.processPeakConcurrentRequests >= 2);
  const failure = JSON.parse(output[1]);
  assert.equal(failure.event, "report_api_request");
  assert.equal(failure.route, "GET /api/reports");
  assert.equal(failure.status, 503);
  assert.equal(failure.failurePhase, "weekly_classification");
  assert.equal(failure.errorCode, "57014");
  assert.equal(failure.dependencies[0].calls, 2);
  assert.equal(failure.dependencies[0].durationMs, 31);
  assert.equal(failure.dependencies[0].totalDurationMs, 44);
  assert.equal(failure.dependencies[0].peakConcurrency, 2);
  assert.match(failure.requestId, /^[0-9a-f-]{36}$/i);
  assert.doesNotMatch(output.join("\n"), /@|Bearer|cookie|employeeId|companyId|private query detail|secret012345678901234567890123456789/i);
});
