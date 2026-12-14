import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ExcelJS from "exceljs";

import { createReportPdf, createReportWorkbook } from "../src/lib/reports/export-files.ts";
import { createDossierDigest, stableJson, stripAuthorizedOvertime } from "../src/lib/reports/employee-dossier.ts";
import { extractPdfText } from "./helpers/pdf-text.mjs";

const dossier = {
  schemaVersion: 1,
  company: { id: "company-1", name: "Empresa" },
  employee: { id: "employee-1", number: "E-1", name: "Empleado sintético" },
  period: { from: "2026-12-01", to: "2026-12-31" },
  generatedAt: "2026-12-14T12:00:00.000Z",
  sourceTables: { originalEvents: "public.attendance_events" },
  legalContext: { references: ["LFT 132", "LFT 784", "LFT 804", "LFT 805", "LFT 836-B a 836-D"], limitation: "No determina valor probatorio pleno." },
  sessions: [{ session: { session_id: "session-1", scheduled_start_at: "2026-12-01T15:00:00Z" }, employee: { id: "employee-1", number: "E-1", name: "Empleado sintético", active: true }, branch: { id: "branch-1", name: "Sucursal" } }],
  laborIndicators: { available: true, authorizedOvertimeAvailable: false, rows: [] },
  originalEvents: [{ id: "event-1", session_id: "session-1", event_type: "clock_in", occurred_at: "2026-12-01T15:00:00Z", recorded_by: "actor-1", device_id: "device-1" }],
  originalBreaks: [], captureAudit: [], captureAuditAvailable: false, captureAuditComplete: false,
  ownerDirectEntries: [{ id: "entry-1", session_id: "session-2", created_by: "owner-1", captured_at: "2026-12-02T20:00:00Z", record_version: 1, record_hash: "a".repeat(64) }],
  ownerDirectAcknowledgements: [{ id: "ack-1", session_id: "session-2", actor_user_id: "employee-user-1", record_version: 1, acknowledged_at: "2026-12-03T18:00:00Z" }],
  corrections: [{ id: "adjustment-1", session_id: "session-1", requested_by: "employee-user-1", created_at: "2026-12-04T18:00:00Z", reason: "Ajuste sintético", proposal_version: 2, proposal_hash: "b".repeat(64), status: "rejected", original_values: { events: [] }, proposed_events: [] }],
  correctionResponses: [{ id: "response-1", adjustment_id: "adjustment-1", party: "owner", actor_user_id: "owner-1", decision: "rejected", reason: "Motivo sintético", proposal_version: 2, created_at: "2026-12-04T19:00:00Z" }],
  correctionResolutions: [], disputes: [{ id: "dispute-1", adjustment_id: "adjustment-1", status: "open" }],
  disputeStatements: [{ id: "statement-1", dispute_id: "dispute-1", actor_user_id: "employee-user-1", statement: "Inconformidad sintética" }],
};

test("dossier fingerprint is deterministic, verifiable from its content, and changes with source data", () => {
  assert.equal(stableJson({ z: 1, a: { y: 2, b: 3 } }), '{"a":{"b":3,"y":2},"z":1}');
  const digest = createDossierDigest(dossier);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(digest, createDossierDigest({ ...dossier }));
  assert.notEqual(digest, createDossierDigest({ ...dossier, originalEvents: [] }));
});

test("JSON dossier serialization preserves the complete synthetic evidence and matching integrity hash", () => {
  const payload = { ...dossier, integrity: { algorithm: "SHA-256", digest: createDossierDigest(dossier),
    scope: "downloaded-file-content", canonicalization: "JSON UTF-8 compacto; llaves ordenadas", note: "No es firma certificada." } };
  const decoded = JSON.parse(JSON.stringify(payload));
  assert.equal(decoded.integrity.digest, createDossierDigest(Object.fromEntries(Object.entries(decoded).filter(([key]) => key !== "integrity"))));
  assert.deepEqual(decoded.sessions, dossier.sessions);
  assert.deepEqual(decoded.originalEvents, dossier.originalEvents);
  assert.deepEqual(decoded.originalBreaks, dossier.originalBreaks);
  assert.deepEqual(decoded.ownerDirectEntries, dossier.ownerDirectEntries);
  assert.deepEqual(decoded.ownerDirectAcknowledgements, dossier.ownerDirectAcknowledgements);
  assert.deepEqual(decoded.corrections, dossier.corrections);
  assert.deepEqual(decoded.correctionResponses, dossier.correctionResponses);
  assert.deepEqual(decoded.disputes, dossier.disputes);
  assert.deepEqual(decoded.disputeStatements, dossier.disputeStatements);
  assert.equal(decoded.captureAuditAvailable, dossier.captureAuditAvailable);
  assert.equal(decoded.captureAuditComplete, dossier.captureAuditComplete);
});

test("restricted overtime values are removed recursively while unavailable status remains explicit", () => {
  const value = stripAuthorizedOvertime({ laborIndicators: { authorizedOvertimeAvailable: false }, original_values: { authorized_overtime: { minutes: 90 }, totals: { approved_overtime_minutes: 60, presence_minutes: 400 } } });
  assert.deepEqual(value, { laborIndicators: { authorizedOvertimeAvailable: false }, original_values: { totals: { presence_minutes: 400 } } });
});

test("employee dossier exports retain source identifiers, versions, dissent, and a non-certified hash disclaimer", async () => {
  const reportRow = {
    employeeId: "employee-1", employeeNumber: "E-1", employeeName: "Empleado sintético", employeeActive: true,
    branchId: "branch-1", branchName: "Sucursal", workDate: "2026-12-01", timezone: "America/Mexico_City",
    originKind: "qr_scan", scheduledStartAt: null, scheduledEndAt: null, scheduledMinutes: null, clockIn: "2026-12-01T15:00:00Z",
    mealStart: null, mealEnd: null, clockOut: null, presenceMinutes: 0, originalClockIn: "2026-12-01T15:00:00Z",
    originalMealStart: null, originalMealEnd: null, originalClockOut: null, paidBreakMinutes: 0, unpaidBreakMinutes: 0,
    allBreakMinutes: 0, effectiveMinutes: 0, latenessMinutes: null, earlyDepartureMinutes: null, detectedOvertimeMinutes: null,
    approvedOvertimeMinutes: null, status: "open", pendingReview: false, correctionApplied: false, appliedResolutionId: null,
    resolutionVersion: null, resolutionAppliedAt: null, resolutionImpact: null, incomplete: true, unscheduled: true,
    incidents: [], legalCalendar: { mandatoryRestDay: null, sundayAttendanceRegistered: false, weeklyRestReview: "not_indicated_by_available_records", scheduleReference: "unavailable" },
  };
  const workbookBuffer = await createReportWorkbook("Empresa", new Date(dossier.generatedAt), [], [reportRow], undefined, true, [], true, {
    ...dossier, integrity: { algorithm: "SHA-256", digest: createDossierDigest(dossier), scope: "downloaded-file-content", canonicalization: "prueba", note: "No es firma certificada." },
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(workbookBuffer);
  assert.ok(workbook.getWorksheet("Índice expediente"));
  assert.equal(workbook.getWorksheet("Movimientos íntegros").getRow(2).getCell(1).value, "event-1");
  assert.match(workbook.getWorksheet("Respuestas").getRow(2).getCell(4).value, /Motivo sintético/);
  assert.equal(workbook.getWorksheet("Inconformidades").getRow(2).getCell(1).value, "statement-1");

  const pdf = await createReportPdf("Empresa", new Date(dossier.generatedAt), [], [reportRow], undefined, true, [], true, {
    ...dossier, integrity: { algorithm: "SHA-256", digest: createDossierDigest(dossier), scope: "downloaded-file-content", canonicalization: "prueba", note: "No es firma certificada." },
  });
  const text = await extractPdfText(pdf);
  assert.match(text, /no es firma electrónica certificada/i);
  assert.match(text, /descarga el JSON del expediente/i);
  assert.match(text, /Inconformidad sintética/);
});

test("dossier route is employee-filtered, uses the authenticated scope client, and refuses partial history", async () => {
  const route = await readFile(new URL("../src/app/api/reports/export/route.ts", import.meta.url), "utf8");
  const source = await readFile(new URL("../src/lib/reports/employee-dossier.ts", import.meta.url), "utf8");
  assert.match(route, /format === "json" \|\| url\.searchParams\.get\("dossier"\) === "true"/);
  assert.match(route, /includeDossier && !employeeId/);
  assert.match(route, /supabase: admin\.scope\.supabase/);
  assert.match(source, /item\.employee\.id === input\.employeeId/);
  assert.match(source, /if \(error\) throw error/);
  assert.match(source, /Dossier audit history exceeds the export limit/);
  assert.match(source, /Dossier source is incomplete/);
  assert.match(source, /stripAuthorizedOvertime/);
  assert.match(route, /correction_history_forbidden/);
  assert.match(route, /format === "json" \|\| url\.searchParams\.get\("dossier"\) === "true"/);
  assert.match(route, /"Content-Type": "application\/json; charset=utf-8"/);
  assert.match(route, /new Response\(dossierBody/);
  assert.match(route, /stage = "dossier_serialization"/);
  assert.match(route, /event: "report_export_failure"/);
  assert.doesNotMatch(route, /error\.message|error\.stack|request\.url\s*,/);
  assert.doesNotMatch(source, /service_role/i);
});

test("dossier history sources are queried together once their correction identifiers are known", async () => {
  const source = await readFile(new URL("../src/lib/reports/employee-dossier.ts", import.meta.url), "utf8");
  const relatedQueries = source.slice(source.indexOf("const [correctionResponses"), source.indexOf("const disputeIds"));
  assert.match(relatedQueries, /const \[correctionResponses, correctionResolutions, disputes\] = await Promise\.all\(/);
  assert.match(relatedQueries, /"attendance_disputes"/);
  assert.match(source, /const disputeStatements = await selectByIds/);
});
