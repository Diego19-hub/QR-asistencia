import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import type { ReportRow } from "./data";
import type { AttendanceExportSnapshot } from "./snapshot";
import type { ReportLaborWeek } from "./labor-weeks";
import type { EmployeeAttendanceDossier } from "./employee-dossier";
import { laborClassificationStatusLabel, laborWeeksUnavailableLabel, possibleLaborIssueLabel, reportRecordCodeLabel, reportRoleLabels, workdayClassificationLabel } from "./presentation.ts";

const COLORS = { navy: "14264A", blue: "2563EB", pale: "F1F5F9", stripe: "F7F9FC", border: "D7DFEA", text: "243247", muted: "64748B", white: "FFFFFF" };

export async function createReportWorkbook(company: string, generatedAt: Date, filters: string[], rows: ReportRow[], snapshot?: AttendanceExportSnapshot, authorizedOvertimeIncluded = true, laborWeeks: ReportLaborWeek[] = [], laborWeeksAvailable = true, dossier?: EmployeeAttendanceDossier, laborWeeksUnavailableReason: "permission" | "query" = "permission") {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "QR-asistencia";
  workbook.created = generatedAt;
  workbook.subject = "Reporte de jornadas y asistencia";
  workbook.title = `Reporte de asistencia - ${company}`;
  workbook.company = safeText(company);

  const summary = workbook.addWorksheet("Resumen", { properties: { tabColor: { argb: `FF${COLORS.blue}` } } });
  summary.columns = [{ width: 32 }, { width: 20 }, { width: 21 }, { width: 21 }, { width: 21 }, { width: 21 }, { width: 21 }];
  summary.mergeCells("A1:G1"); summary.getCell("A1").value = "REPORTE EJECUTIVO DE ASISTENCIA";
  summary.mergeCells("A2:G2"); summary.getCell("A2").value = safeText(company);
  summary.mergeCells("A3:G3"); summary.getCell("A3").value = `Generado: ${formatDateTime(generatedAt)}${snapshot?.coverage ? `   ·   Cobertura: ${snapshot.coverage.from} a ${snapshot.coverage.to}` : ""}`;
  summary.mergeCells("A4:G4"); summary.getCell("A4").value = `Filtros: ${safeText(filters.join(" · ") || "Sin filtros adicionales")}`;
  summary.getRow(1).height = 30; summary.getRow(2).height = 25; summary.getRow(3).height = 22; summary.getRow(4).height = 30;
  const totals = reportTotals(rows, authorizedOvertimeIncluded);
  summary.addRow([]);
  summary.addRow(["Indicador", "Valor", "Unidad", "", "Indicador", "Valor", "Unidad"]);
  const executiveMetrics: [string, number | null, string][] = [
    ["Empleados con jornadas", totals.employees, "empleados"], ["Jornadas registradas", rows.length, "jornadas"],
    ["Presencia", totals.presence, "minutos"], ["Trabajo confirmado (cerradas completas)", totals.effective, "minutos"],
    ["Descansos computables", totals.paidBreak, "minutos"], ["Descansos no computables", totals.unpaidBreak, "minutos"],
    ["Retardos", totals.lateness, "minutos"], ["Salidas anticipadas", totals.early, "minutos"],
    ["Excedente detectado", totals.detected, "minutos"], ["Horas extra autorizadas", totals.approved, "minutos"],
    ["Jornadas incompletas", totals.incomplete, "jornadas"], ["Jornadas abiertas", totals.open, "jornadas"],
  ];
  executiveMetrics.forEach((metric, index) => {
    const rowNumber = 7 + Math.floor(index / 2);
    const startColumn = index % 2 === 0 ? 1 : 5;
    summary.getCell(rowNumber, startColumn).value = metric[0];
    summary.getCell(rowNumber, startColumn + 1).value = metric[1] === null ? "No disponible" : metric[1];
    summary.getCell(rowNumber, startColumn + 2).value = metric[2] === "minutos" ? human(metric[1]) : metric[2];
  });
  const serverMetrics = snapshot?.summary?.metrics as Record<string, unknown> | undefined;
  if (serverMetrics) {
    const unavailable = snapshot?.summary?.unavailable_indicators as Record<string, string | null> | undefined;
    const detail = serverMetrics.attendance_percentage_detail as Record<string, unknown> | undefined;
    const headingRow = 14;
    summary.mergeCells(`A${headingRow}:G${headingRow}`); summary.getCell(`A${headingRow}`).value = "INDICADORES LABORALES · CÁLCULO DEL SERVIDOR";
    const serverRows: [string, unknown, string][] = [
      ["Jornadas programadas verificables", serverMetrics.scheduled_verifiable_days, "Valor agregado del servidor"],
      ["Jornadas exigibles", serverMetrics.exigible_days, "Valor agregado del servidor"],
      ["Asistencias registradas", serverMetrics.attendance_registered_days, "Valor agregado del servidor"],
      ["Jornadas incompletas", serverMetrics.incomplete_days, "Valor agregado del servidor"],
      ["Ausencias justificadas", serverMetrics.justified_absences, "Valor agregado del servidor"],
      ["Posibles faltas (no confirmadas)", serverMetrics.possible_absences, "No son faltas confirmadas"],
      ["Días no laborables", serverMetrics.non_working_days, "Valor agregado del servidor"],
      ["Información insuficiente", serverMetrics.insufficient_information_days, "Valor agregado del servidor"],
      ["Porcentaje de asistencia registrada", serverMetrics.attendance_percentage == null ? null : Number(serverMetrics.attendance_percentage) / 100,
        `Numerador ${String(detail?.numerator ?? "—")} / denominador ${String(detail?.denominator ?? "—")}; exclusiones ${String(detail?.excluded_justified_or_nonworking ?? "—")}${unavailable?.attendance_percentage ? ` · ${unavailable.attendance_percentage}` : ""}`],
    ];
    serverRows.forEach(([label, value, note]) => {
      const row = summary.addRow([label, value == null ? "No disponible" : value, note]);
      summary.mergeCells(row.number, 3, row.number, 7);
      if (label === "Porcentaje de asistencia registrada" && value != null) row.getCell(2).numFmt = "0.00%";
      row.height = 30;
    });
    summary.mergeCells(`A${summary.rowCount + 1}:G${summary.rowCount + 1}`);
    summary.getCell(`A${summary.rowCount}`).value = "Una revisión aprobada no significa que la corrección se haya aplicado. Los eventos originales se conservan.";
    summary.getRow(summary.rowCount).height = 28;
  }
  if (snapshot?.limitations?.length) {
    const heading = summary.addRow(["Alcance y limitaciones"]); summary.mergeCells(heading.number, 1, heading.number, 7);
    for (const limitation of snapshot.limitations) { const row = summary.addRow([safeText(limitation)]); summary.mergeCells(row.number, 1, row.number, 7); row.height = 30; }
  }
  const incompleteNote = summary.addRow(["El trabajo efectivo solo suma jornadas cerradas sin descansos incompletos. Las jornadas abiertas o incompletas muestran tiempo efectivo no disponible."]);
  summary.mergeCells(incompleteNote.number, 1, incompleteNote.number, 7);
  incompleteNote.height = 30;
  const employeeSummary = buildEmployeeSummary(rows);
  addEmployeeSummarySheet(workbook, employeeSummary);
  styleSummary(summary);
  summary.views = [{ state: "frozen", ySplit: 6 }];
  summary.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, horizontalDpi: 300, verticalDpi: 300 };
  summary.pageSetup.printTitlesRow = "6:6";
  summary.pageSetup.margins = { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 };
  summary.headerFooter.oddFooter = "QR-asistencia · &A · Página &P de &N";

  const detail = workbook.addWorksheet("Asistencias", { views: [{ state: "frozen", ySplit: 1 }], properties: { tabColor: { argb: "FF64748B" } } });
  const detailColumns: Partial<ExcelJS.Column>[] = [
    { header: "Persona empleada", key: "employee", width: 34 }, { header: "Número", key: "number", width: 16 }, { header: "Estado actual", key: "employeeActive", width: 21 }, { header: "Sucursal", key: "branch", width: 30 },
    { header: "Fecha laboral", key: "date", width: 15 }, { header: "Origen de jornada", key: "origin", width: 36 }, { header: "Horario programado", key: "schedule", width: 30 },
    { header: "Entrada", key: "in", width: 23 }, { header: "Inicio comida", key: "mealStart", width: 23 }, { header: "Fin comida", key: "mealEnd", width: 23 }, { header: "Salida", key: "out", width: 23 },
    { header: "Presencia (min)", key: "presence", width: 17 }, { header: "Presencia (h:mm)", key: "presenceHours", width: 17 },
    { header: "Descanso computable (min)", key: "paid", width: 22 }, { header: "Computable (h:mm)", key: "paidHours", width: 18 },
    { header: "Descanso no computable (min)", key: "unpaid", width: 25 }, { header: "No computable (h:mm)", key: "unpaidHours", width: 19 },
    { header: "Efectivo (min)", key: "effective", width: 17 }, { header: "Efectivo (h:mm)", key: "effectiveHours", width: 17 }, { header: "Retardo (min)", key: "late", width: 16 }, { header: "Salida anticipada (min)", key: "early", width: 22 },
    { header: "Excedente detectado (min)", key: "detected", width: 23 }, { header: "Autorizado (min)", key: "approved", width: 18 }, { header: "Corrección aplicada", key: "correction", width: 22 }, { header: "Estado", key: "status", width: 16 }, { header: "Incidencias", key: "incidents", width: 42 }, { header: "Calendario laboral", key: "legalCalendar", width: 48 }, { header: "Conformidad de la persona empleada", key: "acknowledgement", width: 34 },
  ];
  for (const [index, segment] of splitRows(rows, 500).entries()) {
    const sheet = index === 0 ? detail : workbook.addWorksheet(`Asistencias ${index + 1}`, { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.columns = detailColumns;
    for (const row of segment) {
      sheet.addRow({ employee: safeText(row.employeeName), number: safeText(row.employeeNumber), employeeActive: row.employeeActive === undefined ? "No disponible" : row.employeeActive ? "Activo actualmente" : "Inactivo actualmente", branch: safeText(row.branchName), date: excelDate(row.workDate), origin: row.originKind === "agreed_correction" ? "Jornada incorporada por acuerdo · sin evidencia QR" : row.originKind === "owner_direct" ? `Registro directo de la ${reportRoleLabels.owner}` : "Registro original por escaneo QR",
        schedule: row.scheduledMinutes === null ? "Sin horario histórico" : `${time(row.scheduledStartAt, row.timezone)}–${time(row.scheduledEndAt, row.timezone)} (${row.scheduledMinutes} min)`,
        in: dateTime(row.clockIn, row.timezone), mealStart: dateTime(row.mealStart, row.timezone), mealEnd: dateTime(row.mealEnd, row.timezone), out: dateTime(row.clockOut, row.timezone),
        presence: row.presenceMinutes, presenceHours: row.presenceMinutes / 1440, paid: row.paidBreakMinutes, paidHours: row.paidBreakMinutes / 1440, unpaid: row.unpaidBreakMinutes, unpaidHours: row.unpaidBreakMinutes / 1440,
        effective: row.incomplete ? "No disponible" : row.effectiveMinutes, effectiveHours: row.incomplete ? "No disponible" : row.effectiveMinutes / 1440, late: row.latenessMinutes, early: row.earlyDepartureMinutes, detected: row.detectedOvertimeMinutes, approved: row.approvedOvertimeMinutes ?? "No disponible",
        correction: row.correctionApplied ? `Aplicada · v${row.resolutionVersion ?? "?"}` : "Sin aplicar",
        status: row.pendingReview ? "Pendiente de revisión" : row.incomplete ? (row.status === "open" ? "En curso" : "Incompleta") : row.unscheduled ? "Sin horario" : "Cerrada", incidents: safeText(row.incidents.join(", ")),
        legalCalendar: safeText([row.legalCalendar.mandatoryRestDay, row.legalCalendar.sundayAttendanceRegistered ? "Registro dominical; no se calcula prima" : null, row.legalCalendar.weeklyRestReview === "possible_consecutive_seven_workdays" ? "Revisar posible descanso insuficiente: registros en siete fechas consecutivas" : null, row.legalCalendar.scheduleReference === "unavailable" ? "Horario histórico no disponible" : null].filter(Boolean).join(" · ") || "Sin señal legal en los registros disponibles"),
        acknowledgement: row.originKind !== "owner_direct" ? "No aplica" : row.employeeAcknowledgementAvailable === false ? "No disponible" : row.employeeAcknowledgementStatus === "confirmed" ? "Confirmada" : row.employeeAcknowledgementStatus === "pending" ? `Pendiente de la ${reportRoleLabels.employee}` : "No disponible" });
    }
    styleDataSheet(sheet, COLORS.navy, COLORS.blue);
    sheet.autoFilter = { from: "A1", to: `${columnLetter(detailColumns.length)}${sheet.rowCount}` };
    for (const row of sheet.getRows(2, Math.max(0, sheet.rowCount - 1)) ?? []) {
      for (const column of [13, 15, 17, 19]) row.getCell(column).numFmt = "[h]:mm";
      row.getCell(5).numFmt = "dd/mm/yyyy";
      for (const column of [8, 9, 10, 11]) row.getCell(column).numFmt = "dd/mm/yyyy hh:mm";
      for (const column of [12, 14, 16, 18, 20, 21, 22, 23]) row.getCell(column).numFmt = "#,##0;[Red]-#,##0;–";
      row.height = estimateRowHeight([row.getCell(1).text, row.getCell(4).text, row.getCell(7).text, row.getCell(26).text, row.getCell(27).text, row.getCell(28).text], [34, 30, 36, 42, 48, 26]);
    }
    configurePrint(sheet, "landscape", "1:1");
  }

  const laborWeekSheet = workbook.addWorksheet("Clasificación semanal", { views: [{ state: "frozen", ySplit: 1 }] });
  laborWeekSheet.columns = [
    { header: "Empleado", width: 34 }, { header: "Semana desde", width: 16 }, { header: "Semana hasta", width: 16 }, { header: "Zona horaria", width: 26 },
    { header: "Tiempo efectivo (min)", width: 23 }, { header: "Programado (min)", width: 20 }, { header: "Excedente programado (min)", width: 28 },
    { header: "Extra diaria legal (min)", width: 25 }, { header: "Extra semanal legal (min)", width: 27 }, { header: "Extra legal (min)", width: 20 },
    { header: "Extra autorizada (min)", width: 24 }, { header: "Clasificación diaria", width: 38 }, { header: "Alertas posibles", width: 40 }, { header: "Estado de cálculo", width: 27 },
  ];
  if (!laborWeeksAvailable) laborWeekSheet.addRow([laborWeeksUnavailableLabel(laborWeeksUnavailableReason)]);
  else for (const week of laborWeeks) laborWeekSheet.addRow([
    safeText(week.employeeName), excelDate(week.weekStart), excelDate(week.weekEnd), week.timezone ?? "No disponible",
    week.effectiveWorkMinutes ?? "No disponible", week.scheduledMinutes ?? "No disponible", week.scheduleExcessMinutes ?? "No disponible",
    week.dailyOvertimeMinutes ?? "No disponible", week.weeklyOvertimeMinutes ?? "No disponible", week.legalOvertimeMinutes ?? "No disponible",
    week.authorizedOvertimeMinutes ?? "No disponible", safeText(week.dailyWorkdayClassifications.map(workdayClassificationLabel).join(", ") || "No disponible"),
    safeText(week.possibleNoncomplianceFlags?.map(possibleLaborIssueLabel).join(", ") || "No disponible"), safeText(laborClassificationStatusLabel(week.classificationStatus)),
  ]);
  styleDataSheet(laborWeekSheet, COLORS.navy, COLORS.blue);
  if (laborWeekSheet.rowCount > 1) laborWeekSheet.autoFilter = `A1:N${laborWeekSheet.rowCount}`;
  for (const row of laborWeekSheet.getRows(2, Math.max(0, laborWeekSheet.rowCount - 1)) ?? []) {
    row.getCell(2).numFmt = "dd/mm/yyyy"; row.getCell(3).numFmt = "dd/mm/yyyy";
    row.height = estimateRowHeight([row.getCell(1).text, row.getCell(12).text, row.getCell(13).text], [34, 38, 40]);
  }
  configurePrint(laborWeekSheet, "landscape", "1:1");

  const overtime = workbook.addWorksheet("Horas extra", { views: [{ state: "frozen", ySplit: 1 }] });
  overtime.columns = [{ header: "Empleado", width: 34 }, { header: "Sucursal", width: 30 }, { header: "Fecha laboral", width: 16 }, { header: "Excedente detectado (min)", width: 28 }, { header: "Horas extra autorizadas (min)", width: 30 }, { header: "Jornada", width: 18 }];
  for (const row of rows.filter((item) => (item.detectedOvertimeMinutes ?? 0) > 0 || (item.approvedOvertimeMinutes ?? 0) > 0 || !authorizedOvertimeIncluded)) overtime.addRow([safeText(row.employeeName), safeText(row.branchName), excelDate(row.workDate), row.detectedOvertimeMinutes, row.approvedOvertimeMinutes ?? "No disponible", row.incomplete ? "Incompleta" : row.unscheduled ? "Sin horario" : "Cerrada"]);
  if (!authorizedOvertimeIncluded && overtime.rowCount === 1) overtime.addRow(["Horas extra autorizadas: No disponible"]);
  styleDataSheet(overtime, COLORS.navy, COLORS.blue); if (overtime.rowCount > 1) overtime.autoFilter = `A1:F${overtime.rowCount}`;
  for (const row of overtime.getRows(2, Math.max(0, overtime.rowCount - 1)) ?? []) { row.getCell(3).numFmt = "dd/mm/yyyy"; row.getCell(4).numFmt = "#,##0;[Red]-#,##0;–"; row.getCell(5).numFmt = "#,##0;[Red]-#,##0;–"; row.height = estimateRowHeight([row.getCell(1).text, row.getCell(2).text], [34, 30]); }
  configurePrint(overtime, "landscape", "1:1");

  const incidents = workbook.addWorksheet("Incidencias", { views: [{ state: "frozen", ySplit: 1 }] });
  incidents.columns = [{ header: "Empleado", width: 34 }, { header: "Número", width: 16 }, { header: "Sucursal", width: 30 }, { header: "Fecha", width: 16 }, { header: "Estado", width: 18 }, { header: "Incidencias", width: 48 }];
  for (const row of rows.filter((item) => item.incidents.length)) incidents.addRow([safeText(row.employeeName), safeText(row.employeeNumber), safeText(row.branchName), excelDate(row.workDate), row.pendingReview ? "Pendiente de revisión" : row.status === "open" ? "En curso" : row.incomplete ? "Incompleta" : "Cerrada", safeText(row.incidents.join(", "))]);
  styleDataSheet(incidents, COLORS.navy, COLORS.blue); if (incidents.rowCount > 1) incidents.autoFilter = `A1:F${incidents.rowCount}`;
  for (const row of incidents.getRows(2, Math.max(0, incidents.rowCount - 1)) ?? []) { row.getCell(4).numFmt = "dd/mm/yyyy"; row.height = estimateRowHeight([row.getCell(1).text, row.getCell(3).text, row.getCell(6).text], [34, 30, 48]); }
  configurePrint(incidents, "landscape", "1:1");

  if (snapshot) {
    const corrected = rows.filter((row) => row.correctionApplied);
    if (corrected.length) {
      const corrections = workbook.addWorksheet("Correcciones aplicadas", { views: [{ state: "frozen", ySplit: 1 }] });
      corrections.columns = [
        { header: "Empleado", width: 34 }, { header: "Fecha laboral", width: 16 }, { header: "Versión", width: 13 },
        { header: "Aplicada el", width: 25 }, { header: "Entrada original", width: 25 }, { header: "Entrada efectiva", width: 25 },
        { header: "Inicio descanso original", width: 25 }, { header: "Inicio descanso efectivo", width: 25 },
        { header: "Fin descanso original", width: 25 }, { header: "Fin descanso efectivo", width: 25 },
        { header: "Salida original", width: 25 }, { header: "Salida efectiva", width: 25 },
      ];
      for (const row of corrected) corrections.addRow([
        safeText(row.employeeName), excelDate(row.workDate), row.resolutionVersion ?? "No disponible",
        row.resolutionAppliedAt ? new Date(row.resolutionAppliedAt) : "No disponible",
        row.originalClockIn ? new Date(row.originalClockIn) : "Sin movimiento original", row.clockIn ? new Date(row.clockIn) : "Sin movimiento efectivo",
        row.originalMealStart ? new Date(row.originalMealStart) : "Sin movimiento original", row.mealStart ? new Date(row.mealStart) : "Sin movimiento efectivo",
        row.originalMealEnd ? new Date(row.originalMealEnd) : "Sin movimiento original", row.mealEnd ? new Date(row.mealEnd) : "Sin movimiento efectivo",
        row.originalClockOut ? new Date(row.originalClockOut) : "Sin movimiento original", row.clockOut ? new Date(row.clockOut) : "Sin movimiento efectivo",
      ]);
      styleDataSheet(corrections, COLORS.navy, COLORS.blue);
      corrections.autoFilter = `A1:L${corrections.rowCount}`;
      for (const item of corrections.getRows(2, Math.max(0, corrections.rowCount - 1)) ?? []) {
        item.getCell(2).numFmt = "dd/mm/yyyy"; item.getCell(4).numFmt = "dd/mm/yyyy hh:mm:ss";
        for (const column of [5, 6, 7, 8, 9, 10, 11, 12]) item.getCell(column).numFmt = "dd/mm/yyyy hh:mm:ss";
        item.height = 30;
      }
      configurePrint(corrections, "landscape", "1:1");
    }
    const rawEvents = snapshot.events ?? [];
    for (const [index, segment] of splitRows(rawEvents, 500).entries()) {
      const movements = workbook.addWorksheet(index === 0 ? "Movimientos originales" : `Movimientos ${index + 1}`, { views: [{ state: "frozen", ySplit: 1 }] });
      movements.columns = [{ header: "Jornada", width: 40 }, { header: "Secuencia", width: 14 }, { header: "Movimiento", width: 24 }, { header: "Fecha y hora original", width: 26 }];
      for (const event of segment) movements.addRow([safeText(event.session_id), event.sequence_no, reportRecordCodeLabel(event.event_type), event.occurred_at]);
      styleDataSheet(movements, COLORS.navy, COLORS.blue); if (movements.rowCount > 1) movements.autoFilter = `A1:D${movements.rowCount}`;
      for (const row of movements.getRows(2, Math.max(0, movements.rowCount - 1)) ?? []) { row.getCell(4).numFmt = "dd/mm/yyyy hh:mm:ss"; row.height = 22; }
      configurePrint(movements, "landscape", "1:1");
    }
    const exceptionSheet = workbook.addWorksheet("Excepciones", { views: [{ state: "frozen", ySplit: 1 }] });
    exceptionSheet.columns = [{ header: "Tipo", width: 28 }, { header: "Estado", width: 20 }, { header: "Desde", width: 16 }, { header: "Hasta", width: 16 }, { header: "Referencia", width: 28 }];
    for (const item of snapshot.exceptions ?? []) exceptionSheet.addRow([reportRecordCodeLabel(item.exception_type), reportRecordCodeLabel(item.status), excelDate(item.starts_on), excelDate(item.ends_on), safeText(item.reference_code ?? "")]);
    styleDataSheet(exceptionSheet, COLORS.navy, COLORS.blue); if (exceptionSheet.rowCount > 1) exceptionSheet.autoFilter = `A1:E${exceptionSheet.rowCount}`;
    for (const row of exceptionSheet.getRows(2, Math.max(0, exceptionSheet.rowCount - 1)) ?? []) { row.getCell(3).numFmt = "dd/mm/yyyy"; row.getCell(4).numFmt = "dd/mm/yyyy"; row.height = 25; }
    configurePrint(exceptionSheet, "landscape", "1:1");
  }
  if (dossier) addDossierSheets(workbook, dossier);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

type EmployeeSummary = ReturnType<typeof buildEmployeeSummary>[number];
function addDossierSheets(workbook: ExcelJS.Workbook, dossier: EmployeeAttendanceDossier) {
  const index = workbook.addWorksheet("Índice expediente");
  index.columns = [{ header: "Campo", width: 36 }, { header: "Valor", width: 92 }];
  index.addRow(["Empleado", `${dossier.employee.number} · ${dossier.employee.name}`]);
  index.addRow(["Empresa / periodo", `${dossier.company.name} · ${dossier.period.from} a ${dossier.period.to}`]);
  index.addRow(["Jornadas / movimientos originales", `${dossier.sessions.length} / ${dossier.originalEvents.length}`]);
  index.addRow(["Descansos / propuestas / respuestas", `${dossier.originalBreaks.length} / ${dossier.corrections.length} / ${dossier.correctionResponses.length}`]);
  index.addRow(["Fechas de captura originales", dossier.captureAuditComplete ? "Bitácora disponible para todos los movimientos originales" : dossier.captureAuditAvailable ? "Bitácora parcial; verificar registro por registro en 'Captura'" : "No disponible por permisos"]);
  index.addRow(["Huella del JSON", `SHA-256 ${dossier.integrity.digest}`]);
  index.addRow(["Alcance de la huella", dossier.integrity.note]);
  index.addRow(["Referencias legales", dossier.legalContext.references.join(", ")]);
  index.addRow(["Alcance jurídico", dossier.legalContext.limitation]);
  index.addRow(["Recuperación estructurada", "Descarga también el JSON del expediente; las celdas de detalle de Excel pueden truncarse por límites del formato."]);
  styleDataSheet(index, COLORS.navy, COLORS.blue);
  for (const row of index.getRows(2, index.rowCount - 1) ?? []) row.height = 34;
  configurePrint(index, "landscape", "1:1");

  const recordSheets: [string, AuditRows][] = [
    ["Trazabilidad", dossier.ownerDirectEntries], ["Conformidades", dossier.ownerDirectAcknowledgements],
    ["Propuestas", dossier.corrections], ["Respuestas", dossier.correctionResponses],
    ["Resoluciones", dossier.correctionResolutions], ["Disputas", dossier.disputes], ["Inconformidades", dossier.disputeStatements],
    ["Captura", dossier.captureAudit],
  ];
  for (const [name, records] of recordSheets) {
    const sheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.columns = [{ header: "Registro", width: 38 }, { header: "Fecha", width: 28 }, { header: "Responsable", width: 40 }, { header: "Datos del registro", width: 100 }];
    for (const record of records) sheet.addRow([
      safeText(String(record.id ?? record.session_id ?? record.adjustment_id ?? record.dispute_id ?? "")),
      safeText(String(record.captured_at ?? record.acknowledged_at ?? record.created_at ?? record.applied_at ?? "")),
      safeText(String(record.created_by ?? record.actor_user_id ?? record.requested_by ?? record.applied_by ?? "")),
      auditJson(record),
    ]);
    styleDataSheet(sheet, COLORS.navy, COLORS.blue);
    if (sheet.rowCount > 1) sheet.autoFilter = `A1:D${sheet.rowCount}`;
    for (const row of sheet.getRows(2, Math.max(0, sheet.rowCount - 1)) ?? []) row.height = 40;
    configurePrint(sheet, "landscape", "1:1");
  }
  for (const [name, records] of [["Movimientos íntegros", dossier.originalEvents], ["Descansos íntegros", dossier.originalBreaks]] as const) {
    const sheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.columns = [{ header: "ID de origen", width: 40 }, { header: "Jornada", width: 40 }, { header: "Fecha original", width: 30 }, { header: "Tipo", width: 24 }, { header: "Responsable / datos", width: 75 }];
    for (const record of records) sheet.addRow([
      safeText(String(record.id ?? "")), safeText(String(record.session_id ?? "")),
      safeText(String(record.occurred_at ?? record.started_at ?? "")),
      safeText(String(record.event_type ?? (record.counts_as_work === true ? "descanso computable" : "descanso no computable"))),
      auditJson(record),
    ]);
    styleDataSheet(sheet, COLORS.navy, COLORS.blue);
    if (sheet.rowCount > 1) sheet.autoFilter = `A1:E${sheet.rowCount}`;
    configurePrint(sheet, "landscape", "1:1");
  }
}

type AuditRows = EmployeeAttendanceDossier["corrections"];
function addEmployeeSummarySheet(workbook: ExcelJS.Workbook, employees: EmployeeSummary[]) {
  const sheet = workbook.addWorksheet("Resumen por empleado", { views: [{ state: "frozen", ySplit: 1 }], properties: { tabColor: { argb: `FF${COLORS.blue}` } } });
  sheet.columns = [{ header: "Empleado", width: 38 }, { header: "Número", width: 18 }, { header: "Jornadas", width: 14 }, { header: "Presencia (h:mm)", width: 19 }, { header: "Efectivo (h:mm)", width: 19 }, { header: "Descanso (h:mm)", width: 19 }, { header: "Retardo (h:mm)", width: 18 }, { header: "Extra detectada (h:mm)", width: 23 }, { header: "Extra autorizada (h:mm)", width: 23 }, { header: "Incompletas", width: 15 }, { header: "Incidencias", width: 45 }];
  for (const employee of employees) sheet.addRow([safeText(employee.name), safeText(employee.number), employee.sessions, employee.presence / 1440, employee.effective / 1440, employee.breaks / 1440, employee.lateness / 1440, employee.detected / 1440, employee.approved === null ? "No disponible" : employee.approved / 1440, employee.incomplete, safeText(employee.incidents)]);
  styleDataSheet(sheet, COLORS.navy, COLORS.blue); if (sheet.rowCount > 1) sheet.autoFilter = `A1:K${sheet.rowCount}`;
  for (const row of sheet.getRows(2, Math.max(0, sheet.rowCount - 1)) ?? []) { for (const column of [4, 5, 6, 7, 8, 9]) row.getCell(column).numFmt = "[h]:mm"; row.height = estimateRowHeight([row.getCell(1).text, row.getCell(11).text], [38, 45]); }
  configurePrint(sheet, "landscape", "1:1");
}

function styleSummary(sheet: ExcelJS.Worksheet) {
  for (const rowNumber of [1, 6, 14]) {
    if (rowNumber > sheet.rowCount) continue;
    const row = sheet.getRow(rowNumber); row.height = rowNumber === 1 ? 30 : 24;
    row.eachCell((cell) => { cell.fill = solid(COLORS.navy); cell.font = { name: "Aptos", color: { argb: `FF${COLORS.white}` }, bold: true, size: rowNumber === 1 ? 15 : 10 }; cell.alignment = { vertical: "middle", wrapText: true }; });
  }
  sheet.getRow(2).font = { name: "Aptos", size: 13, bold: true, color: { argb: `FF${COLORS.navy}` } };
  sheet.getRow(3).font = { name: "Aptos", size: 9, color: { argb: `FF${COLORS.muted}` } };
  sheet.getRow(4).font = { name: "Aptos", size: 9, color: { argb: `FF${COLORS.muted}` } }; sheet.getRow(4).alignment = { wrapText: true, vertical: "middle" };
  for (let rowNumber = 7; rowNumber <= 12; rowNumber++) {
    const row = sheet.getRow(rowNumber); row.height = 23;
    for (const index of [1, 5]) { row.getCell(index).font = { name: "Aptos", bold: true, color: { argb: `FF${COLORS.navy}` } }; row.getCell(index).fill = solid(COLORS.pale); }
    for (const index of [2, 6]) row.getCell(index).font = { name: "Aptos", bold: true, size: 12, color: { argb: `FF${COLORS.blue}` } };
    for (const index of [3, 7]) row.getCell(index).alignment = { vertical: "middle", wrapText: true };
    for (const index of [2, 6]) row.getCell(index).numFmt = "#,##0;[Red]-#,##0;–";
  }
  for (let rowNumber = 15; rowNumber <= sheet.rowCount; rowNumber++) {
    const row = sheet.getRow(rowNumber); row.eachCell((cell) => { cell.font = { name: "Aptos", size: 9, color: { argb: `FF${COLORS.text}` } }; cell.alignment = { vertical: "middle", wrapText: true }; if (rowNumber % 2 === 0) cell.fill = solid(COLORS.stripe); });
    if (row.height === undefined) row.height = 25;
  }
  sheet.eachRow((row) => row.eachCell((cell) => { cell.border = { bottom: { style: "hair", color: { argb: `FF${COLORS.border}` } } }; }));
}

function styleDataSheet(sheet: ExcelJS.Worksheet, navy: string, blue: string) {
  const header = sheet.getRow(1); header.height = 34;
  header.eachCell((cell) => { cell.fill = solid(navy); cell.font = { name: "Aptos", color: { argb: `FF${COLORS.white}` }, bold: true, size: 10 }; cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true }; cell.border = { bottom: { style: "medium", color: { argb: `FF${blue}` } } }; });
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    row.eachCell((cell) => { cell.font = { name: "Aptos", size: 9, color: { argb: `FF${COLORS.text}` } }; cell.alignment = { vertical: "middle", wrapText: true }; if (rowNumber % 2 === 0) cell.fill = solid(COLORS.stripe); cell.border = { bottom: { style: "hair", color: { argb: `FF${COLORS.border}` } } }; });
  });
}

function configurePrint(sheet: ExcelJS.Worksheet, orientation: "landscape" | "portrait", repeatedRows: string) {
  sheet.pageSetup = { orientation, fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, horizontalDpi: 300, verticalDpi: 300 };
  sheet.pageSetup.margins = { left: 0.25, right: 0.25, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 };
  sheet.pageSetup.printTitlesRow = repeatedRows;
  sheet.headerFooter.oddFooter = "QR-asistencia · &A · Página &P de &N";
}

export async function createReportPdf(company: string, generatedAt: Date, filters: string[], rows: ReportRow[], snapshot?: AttendanceExportSnapshot, authorizedOvertimeIncluded = true, laborWeeks: ReportLaborWeek[] = [], laborWeeksAvailable = true, dossier?: EmployeeAttendanceDossier, laborWeeksUnavailableReason: "permission" | "query" = "permission") {
  const doc = new PDFDocument({ size: "LETTER", layout: "landscape", margins: { top: 30, bottom: 36, left: 30, right: 30 }, bufferPages: true, info: { Title: `Reporte de asistencia - ${company}`, Author: "QR-asistencia", Subject: "Jornadas laborales" } });
  const chunks: Buffer[] = [];
  const complete = new Promise<Buffer>((resolve, reject) => { doc.on("data", (chunk: Buffer) => chunks.push(chunk)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject); });
  const pageWidth = doc.page.width; const left = 30; const width = pageWidth - 60; const bottom = doc.page.height - 70;
  doc.rect(0, 0, pageWidth, 86).fill(`#${COLORS.navy}`);
  doc.fillColor(`#${COLORS.white}`).font("Helvetica-Bold").fontSize(17).text("REPORTE EJECUTIVO DE ASISTENCIA", left, 20, { width: width - 20 });
  doc.font("Helvetica").fontSize(12).text(pdfText(company), left, 48, { width: width - 20, height: 30 });
  doc.y = 101;
  paragraph(doc, `Generado: ${formatDateTime(generatedAt)}${snapshot?.coverage ? `   ·   Cobertura: ${snapshot.coverage.from} a ${snapshot.coverage.to}` : ""}`, left, width, { size: 8, color: COLORS.muted });
  paragraph(doc, `Filtros: ${filters.join(" · ") || "Sin filtros adicionales"}`, left, width, { size: 8, color: COLORS.muted });
  drawKpis(doc, reportTotals(rows, authorizedOvertimeIncluded), left, width);
  const laborMetrics = snapshot?.summary?.metrics as Record<string, unknown> | undefined;
  if (snapshot && laborMetrics) drawServerMetrics(doc, snapshot, laborMetrics, left, width);
  if (snapshot?.limitations?.length) drawNotes(doc, "Alcance y limitaciones", snapshot.limitations, left, width, bottom);

  const employeeRows = buildEmployeeSummary(rows);
  drawSection(doc, "Resumen por empleado", left, width, bottom);
  drawTable(doc, left, width, bottom, [
    { title: "Persona empleada", width: 190, value: (item: EmployeeSummary) => item.name }, { title: "Número", width: 70, value: (item: EmployeeSummary) => item.number },
    { title: "Jornadas", width: 48, value: (item: EmployeeSummary) => String(item.sessions) }, { title: "Presencia", width: 74, value: (item: EmployeeSummary) => human(item.presence) },
    { title: "Efectivo confirmado", width: 74, value: (item: EmployeeSummary) => human(item.effective) }, { title: "Descansos", width: 74, value: (item: EmployeeSummary) => human(item.breaks) },
    { title: "Retardos", width: 74, value: (item: EmployeeSummary) => human(item.lateness) }, { title: "Extra detectada", width: 74, value: (item: EmployeeSummary) => human(item.detected) }, { title: "Extra autorizada", width: 74, value: (item: EmployeeSummary) => human(item.approved) },
    { title: "Incidencias", width: 54, value: (item: EmployeeSummary) => item.incidents || "—" },
  ], employeeRows, "Sin empleados con jornadas en este alcance.");

  drawSection(doc, "Jornadas", left, width, bottom);
  drawTable(doc, left, width, bottom, [
    { title: "Fecha", width: 54, value: (r: ReportRow) => r.workDate },
    { title: "Persona empleada", width: 121, value: (r: ReportRow) => `${r.employeeName}${r.employeeActive === undefined ? "" : r.employeeActive ? " · activo actual" : " · inactivo actual"}` },
    { title: "Sucursal", width: 80, value: (r: ReportRow) => r.branchName },
    { title: "Origen", width: 90, value: (r: ReportRow) => r.originKind === "agreed_correction" ? "Corrección acordada · sin evidencia original" : r.originKind === "owner_direct" ? `Registro directo de la ${reportRoleLabels.owner}` : "Escaneo QR" },
    { title: "Conformidad", width: 75, value: (r: ReportRow) => r.originKind !== "owner_direct" ? "No aplica" : r.employeeAcknowledgementAvailable === false ? "No disponible" : r.employeeAcknowledgementStatus === "confirmed" ? "Confirmada" : r.employeeAcknowledgementStatus === "pending" ? `Pendiente de la ${reportRoleLabels.employee}` : "No disponible" },
    { title: "Horario", width: 105, value: (r: ReportRow) => r.scheduledMinutes === null ? "Sin horario histórico" : `${time(r.scheduledStartAt, r.timezone)} – ${time(r.scheduledEndAt, r.timezone)} (${r.scheduledMinutes} min)` },
    { title: "Movimientos", width: 114, value: (r: ReportRow) => `Entrada: ${time(r.clockIn, r.timezone)}\nComida: ${time(r.mealStart, r.timezone)} – ${time(r.mealEnd, r.timezone)}\nSalida: ${time(r.clockOut, r.timezone)}` },
    { title: "Horas", width: 105, value: (r: ReportRow) => `Presencia ${human(r.presenceMinutes)}\nEfectivo ${r.incomplete ? "No disponible (jornada incompleta)" : human(r.effectiveMinutes)}\nDescanso ${human(r.allBreakMinutes)}` },
    { title: "Horas extra", width: 80, value: (r: ReportRow) => `Detectadas ${human(r.detectedOvertimeMinutes ?? 0)}\nAutorizadas ${human(r.approvedOvertimeMinutes)}` },
    { title: "Incidencias y estado", width: 75, value: (r: ReportRow) => `${r.pendingReview ? "Pendiente de revisión" : r.status === "open" ? "En curso" : r.incomplete ? "Incompleta" : r.unscheduled ? "Sin horario" : "Cerrada"}${r.legalCalendar.mandatoryRestDay ? `\n${r.legalCalendar.mandatoryRestDay}` : ""}${r.legalCalendar.sundayAttendanceRegistered ? "\nRegistro dominical; prima no calculada" : ""}${r.legalCalendar.weeklyRestReview === "possible_consecutive_seven_workdays" ? "\nRevisar posible descanso insuficiente" : ""}${r.incidents.length ? `\n${r.incidents.join(", ")}` : ""}` },
    { title: "Corrección", width: 52, value: (r: ReportRow) => r.correctionApplied ? `Aplicada · versión ${r.resolutionVersion ?? "?"}` : "Sin aplicar" },
  ], rows, "No hay jornadas en el rango seleccionado.");

  drawSection(doc, "Clasificación laboral semanal", left, width, bottom);
  if (!laborWeeksAvailable) paragraph(doc, laborWeeksUnavailableLabel(laborWeeksUnavailableReason), left + 4, width - 8, { size: 8, color: COLORS.muted });
  else drawTable(doc, left, width, bottom, [
    { title: "Empleado", width: 120, value: (week: ReportLaborWeek) => week.employeeName },
    { title: "Semana", width: 72, value: (week: ReportLaborWeek) => `${week.weekStart} a ${week.weekEnd}` },
    { title: "Efectivo", width: 64, value: (week: ReportLaborWeek) => human(week.effectiveWorkMinutes) },
    { title: "Programado", width: 64, value: (week: ReportLaborWeek) => human(week.scheduledMinutes) },
    { title: "Excedente", width: 64, value: (week: ReportLaborWeek) => human(week.scheduleExcessMinutes) },
    { title: "Extra diaria", width: 64, value: (week: ReportLaborWeek) => human(week.dailyOvertimeMinutes) },
    { title: "Extra semanal", width: 70, value: (week: ReportLaborWeek) => human(week.weeklyOvertimeMinutes) },
    { title: "Extra legal", width: 64, value: (week: ReportLaborWeek) => human(week.legalOvertimeMinutes) },
    { title: "Autorizada", width: 64, value: (week: ReportLaborWeek) => laborWeeksAvailable ? human(week.authorizedOvertimeMinutes) : "No disponible" },
    { title: "Clasificación / cálculo", width: 128, value: (week: ReportLaborWeek) => `${laborClassificationStatusLabel(week.classificationStatus)} · ${week.dailyWorkdayClassifications.map(workdayClassificationLabel).join(", ") || "No disponible"}` },
  ], laborWeeks, "No hay clasificación semanal en el periodo.");

  const corrected = rows.filter((row) => row.correctionApplied);
  if (corrected.length) {
    drawSection(doc, "Correcciones efectivamente aplicadas", left, width, bottom);
    drawTable(doc, left, width, bottom, [
      { title: "Empleado", width: 130, value: (r: ReportRow) => r.employeeName },
      { title: "Fecha", width: 55, value: (r: ReportRow) => r.workDate },
      { title: "Versión aplicada", width: 50, value: (r: ReportRow) => `v${r.resolutionVersion ?? "?"} · ${r.resolutionAppliedAt ? formatDateTime(new Date(r.resolutionAppliedAt)) : "fecha no disponible"}` },
      { title: "Entrada original → efectiva", width: 100, value: (r: ReportRow) => `${time(r.originalClockIn ?? null, r.timezone)} → ${time(r.clockIn, r.timezone)}` },
      { title: "Descanso original → efectivo", width: 125, value: (r: ReportRow) => `${time(r.originalMealStart ?? null, r.timezone)}–${time(r.originalMealEnd ?? null, r.timezone)} → ${time(r.mealStart, r.timezone)}–${time(r.mealEnd, r.timezone)}` },
      { title: "Salida original → efectiva", width: 100, value: (r: ReportRow) => `${time(r.originalClockOut ?? null, r.timezone)} → ${time(r.clockOut, r.timezone)}` },
    ], corrected, "No hay correcciones aplicadas en este alcance.");
  }

  const rawEvents = snapshot?.events ?? [];
  if (rawEvents.length) {
    drawSection(doc, "Movimientos originales", left, width, bottom);
    drawTable(doc, left, width, bottom, [
      { title: "Jornada", width: 330, value: (event: NonNullable<AttendanceExportSnapshot["events"]>[number]) => event.session_id },
      { title: "Secuencia", width: 70, value: (event: NonNullable<AttendanceExportSnapshot["events"]>[number]) => String(event.sequence_no) },
      { title: "Movimiento", width: 120, value: (event: NonNullable<AttendanceExportSnapshot["events"]>[number]) => reportRecordCodeLabel(event.event_type) },
      { title: "Fecha y hora original (ISO)", width: width - 520, value: (event: NonNullable<AttendanceExportSnapshot["events"]>[number]) => event.occurred_at },
    ], rawEvents, "No hay movimientos originales en este alcance.");
  }
  if (snapshot?.exceptions?.length) {
    drawSection(doc, "Excepciones visibles en este alcance", left, width, bottom);
    drawTable(doc, left, width, bottom, [
      { title: "Tipo", width: 180, value: (item: NonNullable<AttendanceExportSnapshot["exceptions"]>[number]) => item.exception_type },
      { title: "Estado", width: 120, value: (item: NonNullable<AttendanceExportSnapshot["exceptions"]>[number]) => reportRecordCodeLabel(item.status) },
      { title: "Vigencia", width: 200, value: (item: NonNullable<AttendanceExportSnapshot["exceptions"]>[number]) => `${item.starts_on} a ${item.ends_on}` },
      { title: "Referencia", width: width - 500, value: (item: NonNullable<AttendanceExportSnapshot["exceptions"]>[number]) => item.reference_code ?? "—" },
    ], snapshot.exceptions, "No hay excepciones visibles en este alcance.");
  }
  if (dossier) {
    drawSection(doc, "Expediente laboral · trazabilidad", left, width, bottom);
    paragraph(doc, `Empleado: ${dossier.employee.number} · ${dossier.employee.name} · Periodo: ${dossier.period.from} a ${dossier.period.to} · Jornadas: ${dossier.sessions.length}.`, left + 4, width - 8, { size: 8, color: COLORS.text });
    paragraph(doc, `Movimientos originales: ${dossier.originalEvents.length} · Descansos originales: ${dossier.originalBreaks.length} · Registros directos de la persona propietaria: ${dossier.ownerDirectEntries.length} · Conformidades: ${dossier.ownerDirectAcknowledgements.length}.`, left + 4, width - 8, { size: 8, color: COLORS.text });
    paragraph(doc, `Hora de captura de movimientos QR: ${dossier.captureAuditComplete ? "disponible en bitácora" : dossier.captureAuditAvailable ? "parcial; verificar cada movimiento" : "No disponible por permisos"}. Hora del movimiento y hora de captura son datos distintos.`, left + 4, width - 8, { size: 7.5, color: COLORS.muted });
    drawTable(doc, left, width, bottom, [
      { title: "Creada", width: 65, value: (item: EmployeeAttendanceDossier["corrections"][number]) => String(item.created_at ?? "") },
      { title: "Versión", width: 45, value: (item: EmployeeAttendanceDossier["corrections"][number]) => String(item.proposal_version ?? "—") },
      { title: "Proponente", width: 75, value: (item: EmployeeAttendanceDossier["corrections"][number]) => reportRecordCodeLabel(String(item.proposer_party ?? "")) },
      { title: "Responsable", width: 105, value: (item: EmployeeAttendanceDossier["corrections"][number]) => String(item.requested_by ?? "—") },
      { title: "Motivo / estado", width: width - 290, value: (item: EmployeeAttendanceDossier["corrections"][number]) => `${String(item.reason ?? "")} · ${reportRecordCodeLabel(String(item.status ?? ""))}` },
    ], dossier.corrections, "No hay correcciones vinculadas a estas jornadas.");
    drawTable(doc, left, width, bottom, [
      { title: "Fecha", width: 65, value: (item: EmployeeAttendanceDossier["correctionResponses"][number]) => String(item.created_at ?? "") },
      { title: "Parte", width: 55, value: (item: EmployeeAttendanceDossier["correctionResponses"][number]) => reportRecordCodeLabel(String(item.party ?? "")) },
      { title: "Decisión", width: 70, value: (item: EmployeeAttendanceDossier["correctionResponses"][number]) => reportRecordCodeLabel(String(item.decision ?? "")) },
      { title: "Responsable", width: 120, value: (item: EmployeeAttendanceDossier["correctionResponses"][number]) => String(item.actor_user_id ?? "") },
      { title: "Versión / motivo", width: width - 310, value: (item: EmployeeAttendanceDossier["correctionResponses"][number]) => `v${String(item.proposal_version ?? "—")} · ${String(item.reason ?? "Sin motivo de rechazo")}` },
    ], dossier.correctionResponses, "No hay respuestas registradas.");
    drawTable(doc, left, width, bottom, [
      { title: "Registro del propietario", width: 95, value: (item: EmployeeAttendanceDossier["ownerDirectEntries"][number]) => String(item.id ?? "") },
      { title: "Capturado", width: 85, value: (item: EmployeeAttendanceDossier["ownerDirectEntries"][number]) => String(item.captured_at ?? "") },
      { title: "Responsable", width: 120, value: (item: EmployeeAttendanceDossier["ownerDirectEntries"][number]) => String(item.created_by ?? "") },
      { title: "Versión / hash / plantilla", width: width - 300, value: (item: EmployeeAttendanceDossier["ownerDirectEntries"][number]) => `v${String(item.record_version ?? "—")} · ${String(item.record_hash ?? "")} · asignación ${String(item.schedule_assignment_id ?? "No disponible")}` },
    ], dossier.ownerDirectEntries, "No hay registros directos del propietario.");
    drawTable(doc, left, width, bottom, [
      { title: "Acuse", width: 90, value: (item: EmployeeAttendanceDossier["ownerDirectAcknowledgements"][number]) => String(item.id ?? "") },
      { title: "Confirmado", width: 90, value: (item: EmployeeAttendanceDossier["ownerDirectAcknowledgements"][number]) => String(item.acknowledged_at ?? "") },
      { title: "Responsable", width: 120, value: (item: EmployeeAttendanceDossier["ownerDirectAcknowledgements"][number]) => String(item.actor_user_id ?? "") },
      { title: "Versión / hash", width: width - 300, value: (item: EmployeeAttendanceDossier["ownerDirectAcknowledgements"][number]) => `v${String(item.record_version ?? "—")} · ${String(item.record_hash ?? "")}` },
    ], dossier.ownerDirectAcknowledgements, "No hay conformidades registradas.");
    drawTable(doc, left, width, bottom, [
      { title: "Resolución", width: 95, value: (item: EmployeeAttendanceDossier["correctionResolutions"][number]) => String(item.id ?? "") },
      { title: "Versión", width: 55, value: (item: EmployeeAttendanceDossier["correctionResolutions"][number]) => String(item.resolution_version ?? "—") },
      { title: "Aplicada", width: 90, value: (item: EmployeeAttendanceDossier["correctionResolutions"][number]) => String(item.applied_at ?? "") },
      { title: "Aplicó / propuesta", width: width - 240, value: (item: EmployeeAttendanceDossier["correctionResolutions"][number]) => `${String(item.applied_by ?? "—")} · ${String(item.proposal_hash ?? "")}` },
    ], dossier.correctionResolutions, "No hay resoluciones bilaterales aplicadas.");
    drawTable(doc, left, width, bottom, [
      { title: "Fecha", width: 70, value: (item: EmployeeAttendanceDossier["disputeStatements"][number]) => String(item.created_at ?? "") },
      { title: "Tipo", width: 75, value: (item: EmployeeAttendanceDossier["disputeStatements"][number]) => reportRecordCodeLabel(String(item.statement_kind ?? "")) },
      { title: "Responsable", width: 120, value: (item: EmployeeAttendanceDossier["disputeStatements"][number]) => String(item.actor_user_id ?? "") },
      { title: "Inconformidad", width: width - 265, value: (item: EmployeeAttendanceDossier["disputeStatements"][number]) => String(item.statement ?? "") },
    ], dossier.disputeStatements, "No hay manifestaciones de inconformidad registradas.");
    paragraph(doc, `Huella SHA-256 del contenido estructurado: ${dossier.integrity.digest}. Sirve para detectar cambios posteriores al archivo; no es firma electrónica certificada ni garantiza por sí sola valor probatorio pleno. Identificadores de origen y contenido verificable: descarga el JSON del expediente.`, left, width, { size: 7.5, color: COLORS.muted });
    paragraph(doc, `Referencias legales consideradas: ${dossier.legalContext.references.join(", ")}. Este documento organiza registros y no determina admisibilidad ni sustituye la conservación exigible.`, left, width, { size: 7, color: COLORS.muted });
  }
  const pages = doc.bufferedPageRange();
  for (let index = pages.start; index < pages.start + pages.count; index++) {
    doc.switchToPage(index); doc.font("Helvetica").fontSize(7).fillColor(`#${COLORS.muted}`).text(`QR-asistencia  ·  Documento informativo; no certificado  ·  Página ${index + 1} de ${pages.count}`, 30, 560, { width, align: "right", lineBreak: false });
  }
  doc.end();
  return complete;
}

type PdfColumn<T> = { title: string; width: number; value: (item: T) => string };
function drawSection(doc: PDFKit.PDFDocument, title: string, left: number, width: number, bottom: number) {
  if (doc.y + 90 > bottom) { doc.addPage(); doc.y = 34; }
  doc.moveDown(0.55); doc.fillColor(`#${COLORS.navy}`).font("Helvetica-Bold").fontSize(11).text(title, left, doc.y, { width });
  doc.moveTo(left, doc.y + 3).lineTo(left + width, doc.y + 3).strokeColor(`#${COLORS.blue}`).lineWidth(1).stroke(); doc.y += 12;
}
function drawTable<T>(doc: PDFKit.PDFDocument, left: number, width: number, bottom: number, columns: PdfColumn<T>[], rows: T[], emptyMessage: string) {
  const scale = width / columns.reduce((sum, column) => sum + column.width, 0);
  const normalized = columns.map((column) => ({ ...column, width: column.width * scale }));
  const drawHeader = () => {
    const top = doc.y; doc.rect(left, top, width, 23).fill(`#${COLORS.navy}`); let x = left;
    for (const column of normalized) { doc.font("Helvetica-Bold").fontSize(6.6).fillColor(`#${COLORS.white}`).text(pdfText(column.title), x + 4, top + 6, { width: column.width - 8, height: 12 }); x += column.width; }
    doc.y = top + 23;
  };
  if (!rows.length) {
    drawHeader(); paragraph(doc, emptyMessage, left + 4, width - 8, { size: 8, color: COLORS.muted }); doc.y += 4; return;
  }
  drawHeader();
  rows.forEach((item, index) => {
    doc.font("Helvetica").fontSize(6.8);
    const values = normalized.map((column) => pdfText(column.value(item)));
    const heights = values.map((value, columnIndex) => doc.heightOfString(value || "—", { width: normalized[columnIndex].width - 8, lineGap: 1 }));
    const rowHeight = Math.max(19, ...heights.map((height) => height + 8));
    if (doc.y + rowHeight > bottom) { doc.addPage(); doc.y = 34; drawHeader(); }
    const top = doc.y;
    if (index % 2 === 0) doc.rect(left, top, width, rowHeight).fill(`#${COLORS.stripe}`);
    let x = left;
    values.forEach((value, columnIndex) => { doc.fillColor(`#${COLORS.text}`).font("Helvetica").fontSize(6.8).text(value || "—", x + 4, top + 4, { width: normalized[columnIndex].width - 8, height: rowHeight - 7, lineGap: 1 }); x += normalized[columnIndex].width; });
    doc.moveTo(left, top + rowHeight).lineTo(left + width, top + rowHeight).strokeColor(`#${COLORS.border}`).lineWidth(0.4).stroke(); doc.y = top + rowHeight;
  });
  doc.y += 5;
}

function drawKpis(doc: PDFKit.PDFDocument, totals: ReturnType<typeof reportTotals>, left: number, width: number) {
  const values: [string, string][] = [
    ["Jornadas", String(totals.sessions)], ["Empleados", String(totals.employees)], ["Presencia", human(totals.presence)], ["Trabajo confirmado", human(totals.effective)],
    ["Descansos", human(totals.breaks)], ["Retardos", human(totals.lateness)], ["Salidas anticipadas", human(totals.early)], ["Extra detectado", human(totals.detected)], ["Extra autorizada", human(totals.approved)],
  ];
  const gap = 7; const columns = 3; const boxWidth = (width - gap * 2) / columns; const boxHeight = 35; const startY = doc.y;
  values.forEach(([label, value], index) => {
    const row = Math.floor(index / columns); const column = index % columns; const x = left + column * (boxWidth + gap); const y = startY + row * (boxHeight + 5);
    doc.roundedRect(x, y, boxWidth, boxHeight, 4).fillAndStroke(`#${COLORS.pale}`, `#${COLORS.border}`);
    doc.font("Helvetica").fontSize(6.7).fillColor(`#${COLORS.muted}`).text(label, x + 7, y + 5, { width: boxWidth - 14, height: 9 });
    doc.font("Helvetica-Bold").fontSize(9).fillColor(`#${COLORS.navy}`).text(value, x + 7, y + 17, { width: boxWidth - 14, height: 12 });
  });
  doc.y = startY + 3 * (boxHeight + 5) + 4;
}
function drawServerMetrics(doc: PDFKit.PDFDocument, snapshot: AttendanceExportSnapshot, metrics: Record<string, unknown>, left: number, width: number) {
  const detail = metrics.attendance_percentage_detail as Record<string, unknown> | undefined;
  const unavailable = snapshot.summary?.unavailable_indicators as Record<string, string | null> | undefined;
  const percent = metrics.attendance_percentage;
  doc.font("Helvetica-Bold").fontSize(9).fillColor(`#${COLORS.navy}`).text("Indicadores laborales · cálculo del servidor", left, doc.y, { width }); doc.moveDown(0.25);
  paragraph(doc, `Jornadas programadas verificables: ${show(metrics.scheduled_verifiable_days)} · exigibles: ${show(metrics.exigible_days)} · asistencias: ${show(metrics.attendance_registered_days)} · incompletas: ${show(metrics.incomplete_days)} · ausencias justificadas: ${show(metrics.justified_absences)} · posibles faltas (no confirmadas): ${show(metrics.possible_absences)} · días no laborables: ${show(metrics.non_working_days)} · información insuficiente: ${show(metrics.insufficient_information_days)}.`, left, width, { size: 7.2, color: COLORS.text });
  paragraph(doc, `Porcentaje de asistencia registrada: ${percent == null ? `No disponible${unavailable?.attendance_percentage ? ` (${unavailable.attendance_percentage})` : ""}` : `${Number(percent).toFixed(2)}%`} · Numerador ${String(detail?.numerator ?? "—")} / denominador ${String(detail?.denominator ?? "—")} · exclusiones justificadas/no laborables ${String(detail?.excluded_justified_or_nonworking ?? "—")}. Una revisión aprobada no implica que la corrección se haya aplicado.`, left, width, { size: 7.2, color: COLORS.text });
  doc.moveDown(0.35);
}
function drawNotes(doc: PDFKit.PDFDocument, title: string, notes: string[], left: number, width: number, bottom: number) {
  if (doc.y + 30 > bottom) { doc.addPage(); doc.y = 34; }
  doc.font("Helvetica-Bold").fontSize(8).fillColor(`#${COLORS.navy}`).text(title, left, doc.y, { width }); doc.moveDown(0.25);
  for (const note of notes) paragraph(doc, `• ${note}`, left + 4, width - 4, { size: 7, color: COLORS.text });
  doc.moveDown(0.3);
}
function paragraph(doc: PDFKit.PDFDocument, text: string, x: number, width: number, options: { size: number; color: string }) {
  doc.font("Helvetica").fontSize(options.size).fillColor(`#${options.color}`).text(pdfText(text), x, doc.y, { width, lineGap: 1 });
}

function buildEmployeeSummary(rows: ReportRow[]) {
  const grouped = new Map<string, { name: string; number: string; sessions: number; presence: number; effective: number; breaks: number; lateness: number; detected: number; approved: number | null; incomplete: number; incidents: Set<string> }>();
  for (const row of rows) {
    const value = grouped.get(row.employeeId) ?? { name: row.employeeName, number: row.employeeNumber, sessions: 0, presence: 0, effective: 0, breaks: 0, lateness: 0, detected: 0, approved: row.approvedOvertimeMinutes === null ? null : 0, incomplete: 0, incidents: new Set<string>() };
    value.sessions += 1; value.presence += row.presenceMinutes; value.effective += row.effectiveMinutes; value.breaks += row.allBreakMinutes; value.lateness += row.latenessMinutes ?? 0; value.detected += row.detectedOvertimeMinutes ?? 0; if (value.approved !== null) value.approved = row.approvedOvertimeMinutes === null ? null : value.approved + row.approvedOvertimeMinutes; value.incomplete += row.incomplete ? 1 : 0;
    row.incidents.forEach((incident) => value.incidents.add(incident)); grouped.set(row.employeeId, value);
  }
  return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name, "es")).map((item) => ({ ...item, incidents: [...item.incidents].join(", ") }));
}
function reportTotals(rows: ReportRow[], authorizedOvertimeIncluded = true) {
  return {
    employees: new Set(rows.map((row) => row.employeeId)).size, sessions: rows.length,
    presence: rows.reduce((sum, row) => sum + row.presenceMinutes, 0), effective: rows.reduce((sum, row) => sum + row.effectiveMinutes, 0),
    paidBreak: rows.reduce((sum, row) => sum + row.paidBreakMinutes, 0), unpaidBreak: rows.reduce((sum, row) => sum + row.unpaidBreakMinutes, 0), breaks: rows.reduce((sum, row) => sum + row.allBreakMinutes, 0),
    lateness: rows.reduce((sum, row) => sum + (row.latenessMinutes ?? 0), 0), early: rows.reduce((sum, row) => sum + (row.earlyDepartureMinutes ?? 0), 0),
    detected: rows.reduce((sum, row) => sum + (row.detectedOvertimeMinutes ?? 0), 0), approved: authorizedOvertimeIncluded ? rows.reduce((sum, row) => sum + (row.approvedOvertimeMinutes ?? 0), 0) : null,
    incomplete: rows.filter((row) => row.incomplete).length, open: rows.filter((row) => row.status === "open" && !row.pendingReview).length, pendingReview: rows.filter((row) => row.pendingReview).length,
  };
}
function safeText(value: string) { return /^[\s]*[=+@\-\t\r]/.test(value) ? `'${value}` : value; }
function auditJson(value: unknown) {
  const localized = value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : value;
  if (localized && typeof localized === "object" && !Array.isArray(localized)) {
    for (const key of ["status", "decision", "party", "event_type", "statement_kind", "classification_status", "exception_type"]) {
      const code = (localized as Record<string, unknown>)[key];
      if (typeof code !== "string") continue;
      (localized as Record<string, unknown>)[`${key}_codigo`] = code;
      (localized as Record<string, unknown>)[key] = reportRecordCodeLabel(code);
    }
  }
  const json = JSON.stringify(localized);
  return safeText(json.length > 32_000 ? `${json.slice(0, 31_950)}… (truncado; contenido completo en Expediente JSON)` : json);
}
function solid(color: string): ExcelJS.Fill { return { type: "pattern", pattern: "solid", fgColor: { argb: `FF${color}` } }; }
function splitRows<T>(rows: T[], size: number) { const parts: T[][] = []; for (let i = 0; i < rows.length; i += size) parts.push(rows.slice(i, i + size)); return parts.length ? parts : [[]]; }
function time(value: string | null, timezone: string) { return value ? new Intl.DateTimeFormat("es-MX", { timeZone: timezone, dateStyle: "short", timeStyle: "short" }).format(new Date(value)) : "—"; }
function dateTime(value: string | null, timezone: string) { if (!value) return null; const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value)); const field = (name: string) => Number(parts.find((part) => part.type === name)?.value ?? 0); return new Date(Date.UTC(field("year"), field("month") - 1, field("day"), field("hour"), field("minute"), field("second"))); }
function excelDate(value: string) { const [year, month, day] = value.split("-").map(Number); return new Date(Date.UTC(year, month - 1, day)); }
function formatDateTime(value: Date) { return value.toLocaleString("es-MX", { timeZone: "America/Mexico_City", dateStyle: "medium", timeStyle: "short" }); }
function human(minutes: number | null) { return minutes === null ? "No disponible" : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`; }
function show(value: unknown) { return value == null ? "No disponible" : String(value); }
function columnLetter(number: number) { let result = ""; while (number > 0) { const remainder = (number - 1) % 26; result = String.fromCharCode(65 + remainder) + result; number = Math.floor((number - 1) / 26); } return result; }
function estimateRowHeight(values: string[], widths: number[]) { const lines = values.reduce((max, value, index) => Math.max(max, Math.ceil(Math.max(1, value.length) / Math.max(8, Math.floor(widths[index] * 1.08)))), 1); return Math.min(120, Math.max(24, lines * 14 + 8)); }
function pdfText(value: string) { return value.replace(/[\r\n\t]+/g, " ").replace(/[–—−]/g, "-").replace(/…/g, "...").replace(/•/g, "·").replace(/[^\x20-\xFF]/g, "?"); }
