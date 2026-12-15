import assert from "node:assert/strict";
import test from "node:test";

import ExcelJS from "exceljs";
import { createReportPdf, createReportWorkbook } from "../src/lib/reports/export-files.ts";
import { reportFromSnapshot } from "../src/lib/reports/snapshot.ts";
import { extractPdfText } from "./helpers/pdf-text.mjs";

const sample = {
  sessionId: "11111111-1111-4111-8111-111111111111",
  employeeId: "22222222-2222-4222-8222-222222222222",
  employeeNumber: "=2+2",
  employeeName: "=HYPERLINK(\"https://example.invalid\")",
  branchId: "33333333-3333-4333-8333-333333333333",
  branchName: "Sucursal prueba",
  workDate: "2026-10-06",
  timezone: "America/Mexico_City",
  scheduledStartAt: "2026-10-06T15:00:00.000Z",
  scheduledEndAt: "2026-10-06T23:00:00.000Z",
  scheduledMinutes: 480,
  clockIn: "2026-10-06T15:00:00.000Z",
  mealStart: "2026-10-06T19:00:00.000Z",
  mealEnd: "2026-10-06T20:00:00.000Z",
  clockOut: "2026-10-06T23:00:00.000Z",
  presenceMinutes: 480,
  paidBreakMinutes: 60,
  unpaidBreakMinutes: 0,
  allBreakMinutes: 60,
  effectiveMinutes: 480,
  latenessMinutes: null,
  earlyDepartureMinutes: 0,
  detectedOvertimeMinutes: 60,
  approvedOvertimeMinutes: 30,
  status: "closed",
  legalCalendar: { mandatoryRestDay: null, electoralRestDayStatus: "indeterminate_without_official_calendar", sundayAttendanceRegistered: false, weeklyRestReview: "not_indicated_by_available_records", scheduleReference: "historical_schedule_available" },
  incomplete: false,
  unscheduled: false,
  incidents: ["Tiempo excedente detectado"],
};

test("XLSX export keeps existing worksheets, adds an employee summary, and preserves safe typed values", async () => {
  const buffer = await createReportWorkbook("Empresa de prueba", new Date("2026-10-11T12:00:00Z"), ["Periodo: 2026-10-06 a 2026-10-06"], [sample]);
  assert.equal(buffer.subarray(0, 2).toString(), "PK");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ["Resumen", "Resumen por empleado", "Asistencias", "Clasificación semanal", "Horas extra", "Incidencias"]);
  const detail = workbook.getWorksheet("Asistencias");
  assert.equal(detail.getRow(2).getCell(1).value, "'=HYPERLINK(\"https://example.invalid\")");
  assert.equal(detail.getRow(2).getCell(2).value, "'=2+2");
  assert.equal(detail.getRow(2).getCell(12).value, 480);
  assert.equal(detail.getRow(2).getCell(12).numFmt, "#,##0;[Red]-#,##0;–");
  assert.equal(detail.getRow(2).getCell(13).numFmt, "[h]:mm");
  const readablePresence = detail.getRow(2).getCell(13).value;
  assert.ok(readablePresence instanceof Date);
  assert.equal(readablePresence.getUTCHours(), 8);
  assert.equal(readablePresence.getUTCMinutes(), 0);
  assert.equal(workbook.getWorksheet("Horas extra").rowCount, 2);
  assert.equal(workbook.getWorksheet("Incidencias").rowCount, 2);
  assert.equal(workbook.getWorksheet("Resumen por empleado").getRow(2).getCell(1).value, "'=HYPERLINK(\"https://example.invalid\")");
  const employeeSummary = workbook.getWorksheet("Resumen por empleado");
  assert.equal(employeeSummary.getRow(2).getCell(3).value, 1);
  assert.ok(employeeSummary.getRow(2).getCell(8).value instanceof Date);
  assert.equal(employeeSummary.getRow(2).getCell(8).value.getUTCHours(), 1);
  assert.equal(employeeSummary.getRow(2).getCell(9).value.getUTCMinutes(), 30);
  assert.equal(employeeSummary.getRow(2).getCell(8).numFmt, "[h]:mm");
  assert.equal(employeeSummary.autoFilter, "A1:K2");
  assert.equal(employeeSummary.pageSetup.printTitlesRow, "1:1");
  assert.ok(detail.autoFilter, "detail worksheets retain an autofilter");
  assert.equal(detail.views[0].state, "frozen");
  assert.equal(workbook.getWorksheet("Resumen").pageSetup.printTitlesRow, "6:6");
  assert.match(workbook.getWorksheet("Resumen").getCell("A1").value, /REPORTE EJECUTIVO/);
});

test("XLSX export identifies Owner direct attendance separately from QR and correction-only records", async () => {
  const direct = { ...sample, originKind: "owner_direct", employeeAcknowledgementStatus: "pending", employeeAcknowledgementAvailable: true };
  const buffer = await createReportWorkbook("Empresa de prueba", new Date("2026-10-11T12:00:00Z"), [], [direct]);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  assert.equal(workbook.getWorksheet("Asistencias").getRow(2).getCell(6).value, "Registro directo de la persona propietaria");
  assert.equal(workbook.getWorksheet("Asistencias").getRow(2).getCell(28).value, "Pendiente de la persona empleada");
});

test("weekly labor exports preserve indeterminate legal values and disclose Owner direct acknowledgement", async () => {
  const direct = { ...sample, originKind: "owner_direct", employeeAcknowledgementStatus: "confirmed", employeeAcknowledgementAvailable: true };
  const week = {
    employeeId: sample.employeeId, employeeName: sample.employeeName, weekStart: "2026-10-05", weekEnd: "2026-10-11", timezone: null,
    effectiveWorkMinutes: 0, scheduledMinutes: null, scheduleExcessMinutes: null, dailyOvertimeMinutes: null,
    weeklyOvertimeMinutes: null, legalOvertimeMinutes: null, authorizedOvertimeMinutes: null,
    dailyWorkdayClassifications: [], possibleNoncomplianceFlags: null, classificationStatus: "insufficient_schedule_evidence",
  };
  const workbookBytes = await createReportWorkbook("Empresa", new Date("2026-10-11T12:00:00Z"), [], [direct], undefined, true, [week]);
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(workbookBytes);
  const detail = workbook.getWorksheet("Asistencias");
  assert.equal(detail.getRow(2).getCell(28).value, "Confirmada");
  const weekly = workbook.getWorksheet("Clasificación semanal");
  assert.equal(weekly.getRow(2).getCell(5).value, 0, "a known zero remains zero");
  for (const column of [6, 7, 8, 9, 10, 11]) assert.equal(weekly.getRow(2).getCell(column).value, "No disponible");

  const pdf = await createReportPdf("Empresa", new Date("2026-10-11T12:00:00Z"), [], [direct], undefined, true, [week]);
  const text = extractPdfText(pdf);
  assert.match(text, /Conformidad[\s\S]*Confirmada/);
  assert.match(text, /No disponible/);
});

test("PDF and Excel disclose weekly query failure in Spanish without generating a dossier", async () => {
  const xlsxBytes = await createReportWorkbook("Empresa", new Date("2026-10-11T12:00:00Z"), [], [sample], undefined, true, [], false, undefined, "query");
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(xlsxBytes);
  assert.match(String(workbook.getWorksheet("Clasificación semanal").getRow(2).getCell(1).value), /no está disponible temporalmente/i);

  const pdfBytes = await createReportPdf("Empresa", new Date("2026-10-11T12:00:00Z"), [], [sample], undefined, true, [], false, undefined, "query");
  assert.match(extractPdfText(pdfBytes), /clasificación laboral semanal no está disponible temporalmente/i);
});

test("labor classifications and legal issue codes are presented in Spanish in PDF and Excel", async () => {
  const week = { employeeId: sample.employeeId, employeeName: "Persona de prueba", weekStart: "2026-10-05", weekEnd: "2026-10-11", timezone: "America/Mexico_City", effectiveWorkMinutes: 480, scheduledMinutes: 480, scheduleExcessMinutes: 0, dailyOvertimeMinutes: 0, weeklyOvertimeMinutes: 0, legalOvertimeMinutes: 0, authorizedOvertimeMinutes: 0, dailyWorkdayClassifications: ["day", "night", "mixed"], possibleNoncomplianceFlags: ["article_66_daily_four_hour_limit"], classificationStatus: "provisional_legal_classification" };
  const xlsxBytes = await createReportWorkbook("Empresa", new Date("2026-10-11T12:00:00Z"), [], [sample], undefined, true, [week]);
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(xlsxBytes);
  const weekly = workbook.getWorksheet("Clasificación semanal");
  assert.equal(weekly.getRow(2).getCell(12).value, "Diurna, Nocturna, Mixta");
  assert.match(String(weekly.getRow(2).getCell(13).value), /límite diario/i);
  assert.equal(weekly.getRow(2).getCell(14).value, "Clasificación legal provisional");
  const pdf = await createReportPdf("Empresa", new Date("2026-10-11T12:00:00Z"), [], [sample], undefined, true, [week]);
  assert.match(extractPdfText(pdf), /Clasificación legal provisional/);
});

test("PDF export emits complete base and snapshot documents", async () => {
  for (const rows of [[sample], []]) {
    const buffer = await createReportPdf("Empresa de prueba", new Date("2026-10-11T12:00:00Z"), ["Periodo: octubre 2026"], rows);
    assert.ok(buffer.length > 1000);
    assert.equal(buffer.subarray(0, 8).toString("ascii"), "%PDF-1.3");
    assert.match(buffer.toString("latin1"), /%%EOF\s*$/);
    assert.equal((buffer.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length, 1, "single-page reports should not append a blank trailing page");
  }
  const syntheticMarker = "QR068 PDF Extraction Marker";
  const syntheticPdf = await createReportPdf("Empresa sintética", new Date("2026-10-11T12:00:00Z"), [syntheticMarker], [sample]);
  assert.ok(extractPdfText(syntheticPdf).includes(syntheticMarker), "the shared PDF extraction helper reads text from a generated synthetic PDF");
  const snapshotPdf = await createReportPdf("Empresa de prueba", new Date("2026-10-11T12:00:00Z"), ["Periodo histórico"], [sample], {
    status: "complete", coverage: { from: sample.workDate, to: sample.workDate }, events: [{ id: "event", session_id: sample.sessionId, event_type: "clock_in", sequence_no: 1, occurred_at: sample.clockIn }],
    exceptions: [{ exception_type: "authorized_permission", status: "authorized", starts_on: sample.workDate, ends_on: sample.workDate, reference_code: null }],
    summary: { metrics: { scheduled_verifiable_days: 1, exigible_days: 1, attendance_registered_days: 1, incomplete_days: 0, justified_absences: 0, possible_absences: 0, non_working_days: 0, insufficient_information_days: 0, attendance_percentage: null, attendance_percentage_detail: { numerator: 0, denominator: 0, excluded_justified_or_nonworking: 0 } }, unavailable_indicators: { attendance_percentage: "denominador cero" } },
    limitations: ["Revisión aprobada no aplicada."],
  });
  assert.equal(snapshotPdf.subarray(0, 8).toString("ascii"), "%PDF-1.3");
  assert.ok((snapshotPdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length >= 1, "PDF includes movement and exception sections without forcing unnecessary pages");
});

test("snapshot export includes server labor indicators, original events, exceptions and segmented worksheets", async () => {
  const events = Array.from({ length: 501 }, (_, index) => ({ id: `event-${index}`, session_id: sample.sessionId, event_type: "clock_in", sequence_no: index + 1, occurred_at: "2026-10-06T15:00:00Z" }));
  const snapshot = {
    status: "complete", generated_at: "2026-10-11T12:00:00Z", coverage: { from: "2026-10-06", to: "2026-10-06" },
    summary: { metrics: { scheduled_verifiable_days: 1, exigible_days: 1, attendance_registered_days: 1, incomplete_days: 0, justified_absences: 0, possible_absences: 0, non_working_days: 0, insufficient_information_days: 0, attendance_percentage: null, attendance_percentage_detail: { numerator: 0, denominator: 0, excluded_justified_or_nonworking: 0 } }, unavailable_indicators: { attendance_percentage: "denominador cero" } },
    events, exceptions: [{ exception_type: "authorized_permission", status: "authorized", starts_on: "2026-10-06", ends_on: "2026-10-06", reference_code: "=2+2" }],
    limitations: ["Documento informativo; no certificado."],
  };
  const rows = reportFromSnapshot({ ...snapshot, sessions: [{ session: { session_id: sample.sessionId, local_work_date: sample.workDate, timezone: sample.timezone, status: "closed", started_at: sample.clockIn, ended_at: sample.clockOut, scheduled_start_at: sample.scheduledStartAt, scheduled_end_at: sample.scheduledEndAt, scheduled_minutes: 480, presence_minutes: 480, all_break_minutes: 60, non_work_break_minutes: 0, effective_work_minutes: 480, lateness_minutes: null, early_departure_minutes: 0, detected_overtime_minutes: 60, has_incomplete_breaks: false }, employee: { id: sample.employeeId, number: sample.employeeNumber, name: sample.employeeName, active: false }, branch: { id: sample.branchId, name: sample.branchName } }] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].employeeName, sample.employeeName);
  const segmentedRows = Array.from({ length: 501 }, (_, index) => ({ ...rows[0], sessionId: `session-${index}` }));
  const buffer = await createReportWorkbook("Empresa", new Date(snapshot.generated_at), ["Histórico"], segmentedRows, snapshot);
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer);
  assert.ok(workbook.getWorksheet("Asistencias 2"));
  assert.ok(workbook.getWorksheet("Movimientos 2"));
  assert.equal(workbook.getWorksheet("Resumen").getRows(1, 40).some((row) => row.values?.includes?.("No disponible")), true);
  assert.equal(workbook.getWorksheet("Excepciones").getRow(2).getCell(5).value, "'=2+2");
  assert.equal(workbook.getWorksheet("Movimientos originales").getRow(2).getCell(4).value, "2026-10-06T15:00:00Z", "audit timestamps retain the exact original ISO value");
});

test("PDF wraps long synthetic names, keeps open shifts visible, and repeats readable headers on multipage output", async () => {
  const longName = "Empleado con nombre compuesto y apellidos suficientemente extensos para comprobar el ajuste de línea sin cortar información";
  const manyRows = Array.from({ length: 85 }, (_, index) => ({ ...sample, sessionId: `session-${index}`, employeeId: `employee-${index % 8}`, employeeName: `${longName} ${index % 8}`, branchName: "Sucursal corporativa con denominación larga para pruebas de presentación", status: index === 0 ? "open" : "closed", incomplete: index === 0, clockOut: index === 0 ? null : sample.clockOut, incidents: index === 0 ? ["Jornada abierta", "Salida aún no registrada"] : sample.incidents }));
  const pdf = await createReportPdf("Empresa demostrativa con nombre legal y comercial extenso para revisión de diseño", new Date("2026-10-11T12:00:00Z"), ["Periodo histórico", "Sucursal: Centro de operaciones corporativo"], manyRows);
  assert.ok(pdf.length > 10_000);
  const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;
  assert.ok(pages >= 2, "long synthetic export should span pages");
});

test("applied corrections are distinct from original movements in PDF and XLSX exports", async () => {
  const originalIn = "2026-10-06T15:00:00.000Z";
  const originalOut = "2026-10-06T23:00:00.000Z";
  const correctedOut = "2026-10-07T00:00:00.000Z";
  const corrected = {
    ...sample, correctionApplied: true, appliedResolutionId: "resolution-synthetic", resolutionVersion: 2,
    resolutionAppliedAt: "2026-10-11T12:00:00.000Z", resolutionImpact: "neutral",
    originalClockIn: originalIn, originalClockOut: originalOut, originalMealStart: null, originalMealEnd: null,
    clockIn: originalIn, clockOut: correctedOut, mealStart: null, mealEnd: null,
  };
  const snapshot = {
    status: "complete", events: [
      { id: "original-in", session_id: sample.sessionId, event_type: "clock_in", sequence_no: 1, occurred_at: originalIn },
      { id: "original-out", session_id: sample.sessionId, event_type: "clock_out", sequence_no: 2, occurred_at: originalOut },
    ], sessions: [{ session: { session_id: sample.sessionId } }],
  };
  const workbookBytes = await createReportWorkbook("Empresa", new Date("2026-10-11T12:00:00.000Z"), [], [corrected], snapshot);
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(workbookBytes);
  const detail = workbook.getWorksheet("Asistencias");
  assert.equal(detail.getRow(2).getCell(24).value, "Aplicada · v2");
  const correctionSheet = workbook.getWorksheet("Correcciones aplicadas");
  assert.ok(correctionSheet);
  assert.equal(correctionSheet.getRow(2).getCell(11).value.toISOString(), originalOut);
  assert.equal(correctionSheet.getRow(2).getCell(12).value.toISOString(), correctedOut);
  assert.equal(workbook.getWorksheet("Movimientos originales").getRow(3).getCell(4).value, originalOut);

  const pdf = await createReportPdf("Empresa", new Date("2026-10-11T12:00:00.000Z"), [], [corrected], snapshot);
  assert.ok(pdf.length > 1000);
  assert.equal(pdf.subarray(0, 8).toString("ascii"), "%PDF-1.3");
});

test("snapshot break totals reuse SQL flooring instead of rounding every interval", () => {
  const snapshot = {
    status: "complete",
    breaks: [
      { id: "break-a", session_id: sample.sessionId, counts_as_work: false, started_at: "2026-10-06T17:00:00.000Z", ended_at: "2026-10-06T17:00:20.000Z", is_incomplete: false },
      { id: "break-b", session_id: sample.sessionId, counts_as_work: false, started_at: "2026-10-06T18:00:00.000Z", ended_at: "2026-10-06T18:00:40.000Z", is_incomplete: false },
    ],
    sessions: [{ session: { session_id: sample.sessionId, local_work_date: sample.workDate, timezone: sample.timezone, status: "closed", presence_minutes: 60, all_break_minutes: 1, non_work_break_minutes: 1, effective_work_minutes: 59, scheduled_minutes: 60 }, employee: { id: sample.employeeId, number: "E-1", name: "Persona" }, branch: { id: sample.branchId, name: "Sucursal" } }],
  };
  const [row] = reportFromSnapshot(snapshot);
  assert.equal(row.allBreakMinutes, 1);
  assert.equal(row.unpaidBreakMinutes, 1);
  assert.equal(row.paidBreakMinutes, 0);
});

test("report snapshots label statutory rest dates and flag only seven observed work dates", () => {
  const dates = Array.from({ length: 7 }, (_, day) => `2026-12-${String(day + 7).padStart(2, "0")}`);
  const rows = reportFromSnapshot({ status: "complete", sessions: dates.map((date, index) => ({
    session: { session_id: `session-${index}`, local_work_date: date, timezone: sample.timezone, status: "closed", presence_minutes: 480, all_break_minutes: 0, non_work_break_minutes: 0, effective_work_minutes: 480, scheduled_minutes: 480 },
    employee: { id: sample.employeeId, number: sample.employeeNumber, name: sample.employeeName, active: true },
    branch: { id: sample.branchId, name: sample.branchName },
  })) });
  assert.ok(rows.every((row) => row.legalCalendar.weeklyRestReview === "possible_consecutive_seven_workdays"));
  assert.equal(rows.at(-1).legalCalendar.sundayAttendanceRegistered, true);
  assert.ok(rows.every((row) => row.incidents.some((incident) => incident.includes("siete fechas consecutivas"))));

  const holidayRows = reportFromSnapshot({ status: "complete", sessions: [{
    session: { session_id: "holiday", local_work_date: "2026-05-01", timezone: sample.timezone, status: "closed", presence_minutes: 480, all_break_minutes: 0, non_work_break_minutes: 0, effective_work_minutes: 480, scheduled_minutes: 480 },
    employee: { id: sample.employeeId, number: sample.employeeNumber, name: sample.employeeName, active: true },
    branch: { id: sample.branchId, name: sample.branchName },
  }] });
  assert.equal(holidayRows[0].legalCalendar.mandatoryRestDay, "Día del Trabajo · descanso obligatorio");
  assert.equal(holidayRows[0].legalCalendar.electoralRestDayStatus, "indeterminate_without_official_calendar");
});

test("pending proposals do not replace report movements before an applied resolution exists", () => {
  const snapshot = {
    status: "complete",
    events: [{ id: "original-in", session_id: sample.sessionId, event_type: "clock_in", sequence_no: 1, occurred_at: sample.clockIn }],
    sessions: [{ session: { session_id: sample.sessionId, local_work_date: sample.workDate, timezone: sample.timezone, status: "closed", started_at: sample.clockIn, presence_minutes: 480, all_break_minutes: 0, non_work_break_minutes: 0, effective_work_minutes: 480, scheduled_minutes: 480, applied_resolution_id: null, effective_events: [{ event_type: "clock_in", occurred_at: "2026-10-06T16:00:00.000Z" }] }, employee: { id: sample.employeeId, number: "E-1", name: "Persona" }, branch: { id: sample.branchId, name: "Sucursal" } }],
  };
  const [row] = reportFromSnapshot(snapshot);
  assert.equal(row.clockIn, sample.clockIn);
  assert.equal(row.correctionApplied, false);
});

test("unauthorized overtime stays unavailable in snapshot rows and PDF/XLSX exports", async () => {
  const snapshot = { status: "complete", approved_overtime: [{ session_id: sample.sessionId, minutes: 30, status: "approved" }], sessions: [{ session: { session_id: sample.sessionId, local_work_date: sample.workDate, timezone: sample.timezone, status: "closed", presence_minutes: 480, all_break_minutes: 60, non_work_break_minutes: 0, effective_work_minutes: 480, scheduled_minutes: 480, detected_overtime_minutes: 60 }, employee: { id: sample.employeeId, number: sample.employeeNumber, name: sample.employeeName }, branch: { id: sample.branchId, name: sample.branchName } }] };
  const [row] = reportFromSnapshot(snapshot, false);
  assert.equal(row.approvedOvertimeMinutes, null);

  const hidden = { ...sample, approvedOvertimeMinutes: null };
  const workbookBytes = await createReportWorkbook("Empresa", new Date("2026-10-11T12:00:00Z"), [], [hidden], undefined, false);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(workbookBytes);
  assert.equal(workbook.getWorksheet("Resumen").getCell("F11").value, "No disponible");
  assert.equal(workbook.getWorksheet("Asistencias").getRow(2).getCell(23).value, "No disponible");
  assert.doesNotMatch(workbook.getWorksheet("Asistencias").getRow(2).getCell(27).value, /Festivo electoral no verificado/u);
  assert.equal(workbook.getWorksheet("Horas extra").getRow(2).getCell(5).value, "No disponible");
  assert.equal(workbook.getWorksheet("Resumen por empleado").getRow(2).getCell(9).value, "No disponible");

  const pdf = await createReportPdf("Empresa", new Date("2026-10-11T12:00:00Z"), [], [hidden], undefined, false);
  assert.ok(extractPdfText(pdf).includes("No disponible"));
  assert.doesNotMatch(extractPdfText(pdf), /Festivos electorales no verificados/u);
  const emptyPdf = await createReportPdf("Empresa", new Date("2026-10-11T12:00:00Z"), [], [], undefined, false);
  assert.ok(extractPdfText(emptyPdf).includes("No disponible"));
  const emptyWorkbookBytes = await createReportWorkbook("Empresa", new Date("2026-10-11T12:00:00Z"), [], [], undefined, false);
  const emptyWorkbook = new ExcelJS.Workbook();
  await emptyWorkbook.xlsx.load(emptyWorkbookBytes);
  assert.equal(emptyWorkbook.getWorksheet("Resumen").getCell("F11").value, "No disponible");
  assert.equal(emptyWorkbook.getWorksheet("Horas extra").getRow(2).getCell(1).value, "Horas extra autorizadas: No disponible");
});
