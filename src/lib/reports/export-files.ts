import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import type { ReportRow } from "./data";
import type { AttendanceExportSnapshot } from "./snapshot";

export async function createReportWorkbook(company: string, generatedAt: Date, filters: string[], rows: ReportRow[], snapshot?: AttendanceExportSnapshot) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "QR-asistencia";
  workbook.created = generatedAt;
  workbook.subject = "Reporte de jornadas y asistencia";
  workbook.title = `Reporte de asistencia - ${company}`;
  const navy = "14264A";
  const blue = "2563EB";
  const meta = [company, "Reporte de asistencia", `Generado: ${generatedAt.toLocaleString("es-MX", { timeZone: "America/Mexico_City" })}`, ...filters];
  const summary = workbook.addWorksheet("Resumen", { properties: { tabColor: { argb: blue } } });
  summary.columns = [{ width: 40 }, { width: 22 }, { width: 24 }];
  summary.addRow([safeText(meta[0]), safeText(meta[1])]);
  summary.mergeCells("A1:C1");
  summary.addRow([safeText(meta[2])]); summary.mergeCells("A2:C2");
  for (const item of filters) { summary.addRow([safeText(item)]); summary.mergeCells(`A${summary.rowCount}:C${summary.rowCount}`); }
  if (snapshot?.coverage) { summary.addRow([safeText(`Cobertura: ${snapshot.coverage.from} a ${snapshot.coverage.to}`)]); summary.mergeCells(`A${summary.rowCount}:C${summary.rowCount}`); }
  summary.addRow([]);
  summary.addRow(["Indicador", "Valor numérico", "Lectura en horas"]);
  const metrics: [string, number, string][] = [
    ["Empleados con asistencia", new Set(rows.map((row) => row.employeeId)).size, ""], ["Jornadas registradas", rows.length, ""],
    ["Presencia (minutos)", rows.reduce((sum, row) => sum + row.presenceMinutes, 0), "minutos"],
    ["Efectivo (minutos)", rows.reduce((sum, row) => sum + row.effectiveMinutes, 0), "minutos"],
    ["Descansos computables (minutos)", rows.reduce((sum, row) => sum + row.paidBreakMinutes, 0), "minutos"],
    ["Descansos no computables (minutos)", rows.reduce((sum, row) => sum + row.unpaidBreakMinutes, 0), "minutos"],
    ["Retardos (minutos)", rows.reduce((sum, row) => sum + (row.latenessMinutes ?? 0), 0), "minutos"],
    ["Salidas anticipadas (minutos)", rows.reduce((sum, row) => sum + (row.earlyDepartureMinutes ?? 0), 0), "minutos"],
    ["Tiempo excedente detectado (minutos)", rows.reduce((sum, row) => sum + (row.detectedOvertimeMinutes ?? 0), 0), "minutos"],
    ["Horas extra autorizadas (minutos)", rows.reduce((sum, row) => sum + row.approvedOvertimeMinutes, 0), "minutos"],
    ["Jornadas incompletas", rows.filter((row) => row.incomplete).length, ""],
  ];
  for (const [label, value, unit] of metrics) summary.addRow([label, value, unit === "minutos" ? human(value) : ""]);
  if (snapshot?.summary) {
    const metrics = snapshot.summary.metrics as Record<string, unknown> | undefined;
    summary.addRow([]); summary.addRow(["Indicadores laborales (cálculo del servidor)", "Valor", "Notas"]);
    const attendancePercent = metrics?.attendance_percentage;
    const percentDetail = metrics?.attendance_percentage_detail as Record<string, unknown> | undefined;
    const unavailable = snapshot.summary.unavailable_indicators as Record<string, string | null> | undefined;
    for (const [label, key] of [["Jornadas programadas verificables", "scheduled_verifiable_days"], ["Jornadas exigibles", "exigible_days"], ["Asistencias registradas", "attendance_registered_days"], ["Jornadas incompletas", "incomplete_days"], ["Ausencias justificadas", "justified_absences"], ["Posibles faltas (no confirmadas)", "possible_absences"], ["Días no laborables", "non_working_days"], ["Información insuficiente", "insufficient_information_days"]]) {
      summary.addRow([label, metrics?.[key] == null ? "No disponible" : Number(metrics[key]), "Valor agregado del servidor"]);
    }
    summary.addRow(["Porcentaje de asistencia registrada", attendancePercent == null ? "No disponible" : Number(attendancePercent) / 100,
      `Numerador ${String(percentDetail?.numerator ?? "—")} / denominador ${String(percentDetail?.denominator ?? "—")}; exclusiones ${String(percentDetail?.excluded_justified_or_nonworking ?? "—")}; ${unavailable?.attendance_percentage ?? ""}`]);
    summary.getCell(summary.rowCount, 2).numFmt = "0.00%";
    summary.addRow(["Correcciones aprobadas", "No aplicadas", "La revisión administrativa no modifica el resultado laboral"]);
  }
  styleSheet(summary, navy, blue);
  summary.views = [{ state: "frozen", ySplit: 8 }];

  const detail = workbook.addWorksheet("Asistencias", { views: [{ state: "frozen", ySplit: 1 }] });
  detail.columns = [
    { header: "Empleado", key: "employee", width: 28 }, { header: "Número", key: "number", width: 16 }, { header: "Estado actual", key: "employeeActive", width: 20 }, { header: "Sucursal", key: "branch", width: 22 },
    { header: "Fecha laboral", key: "date", width: 15 }, { header: "Horario programado", key: "schedule", width: 27 },
    { header: "Entrada", key: "in", width: 24 }, { header: "Inicio comida", key: "mealStart", width: 24 }, { header: "Fin comida", key: "mealEnd", width: 24 }, { header: "Salida", key: "out", width: 24 },
    { header: "Presencia (min)", key: "presence", width: 17 }, { header: "Presencia (h:mm)", key: "presenceHours", width: 17 },
    { header: "Descanso computable (min)", key: "paid", width: 22 }, { header: "Computable (h:mm)", key: "paidHours", width: 18 },
    { header: "Descanso no computable (min)", key: "unpaid", width: 25 }, { header: "No computable (h:mm)", key: "unpaidHours", width: 19 },
    { header: "Efectivo (min)", key: "effective", width: 17 }, { header: "Efectivo (h:mm)", key: "effectiveHours", width: 17 }, { header: "Retardo (min)", key: "late", width: 16 }, { header: "Salida anticipada (min)", key: "early", width: 22 },
    { header: "Excedente detectado (min)", key: "detected", width: 23 }, { header: "Autorizado (min)", key: "approved", width: 18 }, { header: "Estado", key: "status", width: 16 }, { header: "Incidencias", key: "incidents", width: 36 },
  ];
  const detailSegments = splitRows(rows, 500);
  detailSegments.forEach((segment, segmentIndex) => {
    const sheet = segmentIndex === 0 ? detail : workbook.addWorksheet(`Asistencias ${segmentIndex + 1}`, { views: [{ state: "frozen", ySplit: 1 }] });
    if (segmentIndex > 0) sheet.columns = detail.columns.map((column) => ({ ...column }));
    for (const row of segment) sheet.addRow({ employee: safeText(row.employeeName), number: safeText(row.employeeNumber), employeeActive: row.employeeActive === undefined ? "No disponible" : row.employeeActive ? "Activo actualmente" : "Inactivo actualmente", branch: safeText(row.branchName), date: row.workDate,
    schedule: row.scheduledMinutes === null ? "Sin horario" : `${time(row.scheduledStartAt, row.timezone)}–${time(row.scheduledEndAt, row.timezone)} (${row.scheduledMinutes} min)`,
    in: time(row.clockIn, row.timezone), mealStart: time(row.mealStart, row.timezone), mealEnd: time(row.mealEnd, row.timezone), out: time(row.clockOut, row.timezone),
    presence: row.presenceMinutes, presenceHours: row.presenceMinutes / 1440, paid: row.paidBreakMinutes, paidHours: row.paidBreakMinutes / 1440,
    unpaid: row.unpaidBreakMinutes, unpaidHours: row.unpaidBreakMinutes / 1440, effective: row.effectiveMinutes, effectiveHours: row.effectiveMinutes / 1440,
    late: row.latenessMinutes, early: row.earlyDepartureMinutes, detected: row.detectedOvertimeMinutes, approved: row.approvedOvertimeMinutes,
    status: row.incomplete ? (row.status === "open" ? "Abierta" : "Incompleta") : row.unscheduled ? "Sin horario" : "Cerrada", incidents: safeText(row.incidents.join(", ")) });
    styleSheet(sheet, navy, blue);
    for (const row of sheet.getRows(2, Math.max(0, sheet.rowCount - 1)) ?? []) for (const column of [12, 14, 16, 18]) row.getCell(column).numFmt = "[h]:mm";
  });
  const overtime = workbook.addWorksheet("Horas extra", { views: [{ state: "frozen", ySplit: 1 }] });
  overtime.columns = [{ header: "Empleado", width: 28 }, { header: "Sucursal", width: 22 }, { header: "Fecha laboral", width: 16 }, { header: "Excedente detectado (min)", width: 28 }, { header: "Horas extra autorizadas (min)", width: 30 }, { header: "Jornada", width: 16 }];
  for (const row of rows.filter((item) => (item.detectedOvertimeMinutes ?? 0) > 0 || item.approvedOvertimeMinutes > 0)) overtime.addRow([safeText(row.employeeName), safeText(row.branchName), row.workDate, row.detectedOvertimeMinutes, row.approvedOvertimeMinutes, row.incomplete ? "Incompleta" : row.unscheduled ? "Sin horario" : "Cerrada"]);
  styleSheet(overtime, navy, blue);
  const incidents = workbook.addWorksheet("Incidencias", { views: [{ state: "frozen", ySplit: 1 }] });
  incidents.columns = [{ header: "Empleado", width: 28 }, { header: "Número", width: 16 }, { header: "Sucursal", width: 22 }, { header: "Fecha", width: 16 }, { header: "Estado", width: 18 }, { header: "Incidencias", width: 44 }];
  for (const row of rows.filter((item) => item.incidents.length)) incidents.addRow([safeText(row.employeeName), safeText(row.employeeNumber), safeText(row.branchName), row.workDate, row.status === "open" ? "Abierta" : row.incomplete ? "Incompleta" : "Cerrada", safeText(row.incidents.join(", "))]);
  styleSheet(incidents, navy, blue);
  if (snapshot) {
    const rawEvents = snapshot.events ?? [];
    for (const [index, segment] of splitRows(rawEvents, 500).entries()) {
      const movements = workbook.addWorksheet(index === 0 ? "Movimientos originales" : `Movimientos ${index + 1}`, { views: [{ state: "frozen", ySplit: 1 }] });
      movements.columns = [{ header: "Jornada", width: 38 }, { header: "Secuencia", width: 12 }, { header: "Movimiento", width: 24 }, { header: "Fecha y hora original", width: 32 }];
      for (const event of segment) movements.addRow([event.session_id, event.sequence_no, safeText(event.event_type), event.occurred_at]);
      styleSheet(movements, navy, blue);
    }
    const exceptionSheet = workbook.addWorksheet("Excepciones");
    exceptionSheet.columns = [{ header: "Tipo", width: 26 }, { header: "Estado", width: 18 }, { header: "Desde", width: 16 }, { header: "Hasta", width: 16 }, { header: "Referencia", width: 24 }];
    for (const item of snapshot.exceptions ?? []) exceptionSheet.addRow([safeText(item.exception_type), safeText(item.status), item.starts_on, item.ends_on, safeText(item.reference_code ?? "")]);
    styleSheet(exceptionSheet, navy, blue);
  }
  const output = await workbook.xlsx.writeBuffer();
  return Buffer.from(output);
}

function styleSheet(sheet: ExcelJS.Worksheet, navy: string, blue: string) {
  const header = sheet.getRow(sheet.name === "Resumen" ? 8 : 1);
  header.height = 26;
  header.eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: navy } }; cell.font = { color: { argb: "FFFFFFFF" }, bold: true, size: 10 }; cell.alignment = { vertical: "middle", wrapText: true }; });
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber > (sheet.name === "Resumen" ? 8 : 1)) {
      if (rowNumber % 2 === 0) row.eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF4F7FC" } }; });
      row.eachCell((cell) => { cell.alignment = { vertical: "middle", wrapText: true }; if (typeof cell.value === "number") cell.numFmt = "#,##0;[Red]-#,##0;–"; });
    }
  });
  if (sheet.name === "Resumen") { sheet.getRow(1).font = { bold: true, size: 18, color: { argb: `FF${blue}` } }; sheet.getRow(1).height = 30; }
}

export async function createReportPdf(company: string, generatedAt: Date, filters: string[], rows: ReportRow[], snapshot?: AttendanceExportSnapshot) {
  const doc = new PDFDocument({ size: "LETTER", layout: "landscape", margins: { top: 36, bottom: 38, left: 30, right: 30 }, bufferPages: true, info: { Title: `Reporte de asistencia - ${company}`, Author: "QR-asistencia", Subject: "Jornadas laborales" } });
  const chunks: Buffer[] = [];
  const complete = new Promise<Buffer>((resolve, reject) => { doc.on("data", (chunk: Buffer) => chunks.push(chunk)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject); });
  doc.fillColor("#14264a").fontSize(19).font("Helvetica-Bold").text("Reporte de asistencia", { continued: false });
  doc.moveDown(0.25).fontSize(12).text(company, { continued: false });
  doc.moveDown(0.4).fillColor("#475569").font("Helvetica").fontSize(8).text(`Generado: ${generatedAt.toLocaleString("es-MX", { timeZone: "America/Mexico_City" })}  ·  ${filters.join("  ·  ")}${snapshot?.coverage ? `  ·  Cobertura ${snapshot.coverage.from} a ${snapshot.coverage.to}` : ""}`, { width: 730 });
  doc.moveDown(0.7);
  const totals: [string, string | number][] = [
    ["Jornadas", rows.length], ["Presencia", human(rows.reduce((sum, row) => sum + row.presenceMinutes, 0))], ["Efectivo", human(rows.reduce((sum, row) => sum + row.effectiveMinutes, 0))],
    ["Descansos", human(rows.reduce((sum, row) => sum + row.allBreakMinutes, 0))], ["Retardos", human(rows.reduce((sum, row) => sum + (row.latenessMinutes ?? 0), 0))],
    ["Salidas anticipadas", human(rows.reduce((sum, row) => sum + (row.earlyDepartureMinutes ?? 0), 0))],
    ["Excedente detectado", human(rows.reduce((sum, row) => sum + (row.detectedOvertimeMinutes ?? 0), 0))], ["Autorizadas", human(rows.reduce((sum, row) => sum + row.approvedOvertimeMinutes, 0))],
    ["Incompletas", rows.filter((row) => row.incomplete).length],
  ];
  const laborMetrics = snapshot?.summary?.metrics as Record<string, unknown> | undefined;
  const boxW = (730 - (totals.length - 1) * 4) / totals.length;
  const boxY = doc.y;
  totals.forEach(([label, value], index) => { const x = 30 + index * (boxW + 4); doc.roundedRect(x, boxY, boxW, 38, 5).fillAndStroke("#f1f5f9", "#dbe3ef"); doc.fillColor("#64748b").fontSize(6).text(String(label), x + 5, boxY + 6, { width: boxW - 10, height: 12, lineBreak: false, ellipsis: true }); doc.fillColor("#14264a").font("Helvetica-Bold").fontSize(8).text(String(value), x + 5, boxY + 22, { width: boxW - 10, height: 10, lineBreak: false, ellipsis: true }); });
  doc.y = boxY + 49;
  if (laborMetrics) {
    const detail = laborMetrics.attendance_percentage_detail as Record<string, unknown> | undefined;
    const percent = laborMetrics.attendance_percentage;
    const unavailable = snapshot?.summary?.unavailable_indicators as Record<string, string | null> | undefined;
    doc.font("Helvetica").fontSize(7).fillColor("#475569").text(
      `Indicadores laborales (servidor): programadas verificables ${String(laborMetrics.scheduled_verifiable_days ?? "—")} · exigibles ${String(laborMetrics.exigible_days ?? "—")} · asistencias ${String(laborMetrics.attendance_registered_days ?? "—")} · incompletas ${String(laborMetrics.incomplete_days ?? "—")} · justificadas ${String(laborMetrics.justified_absences ?? "—")} · posibles no confirmadas ${String(laborMetrics.possible_absences ?? "—")} · no laborables ${String(laborMetrics.non_working_days ?? "—")} · información insuficiente ${String(laborMetrics.insufficient_information_days ?? "—")}`,
      { width: 730 });
    doc.moveDown(0.3).text(`Asistencia registrada: ${percent == null ? `No disponible${unavailable?.attendance_percentage ? ` (${unavailable.attendance_percentage})` : ""}` : `${Number(percent).toFixed(2)}%`} · Numerador ${String(detail?.numerator ?? "—")} / denominador ${String(detail?.denominator ?? "—")} · exclusiones justificadas/no laborables ${String(detail?.excluded_justified_or_nonworking ?? "—")}. Revisiones aprobadas no significan correcciones aplicadas.`, { width: 730 });
    doc.moveDown(0.5);
  }
  const columns: [string, number, (row: ReportRow) => string][] = [
    ["Fecha", 44, (r) => r.workDate], ["Empleado", 92, (r) => `${r.employeeName}${r.employeeActive === undefined ? "" : r.employeeActive ? " · activo actual" : " · inactivo actual"}`], ["Sucursal", 65, (r) => r.branchName], ["Programado", 62, (r) => r.scheduledMinutes === null ? "—" : `${time(r.scheduledStartAt, r.timezone)}-${time(r.scheduledEndAt, r.timezone)}`],
    ["Entrada/salida", 64, (r) => `${time(r.clockIn, r.timezone)}-${time(r.clockOut, r.timezone)}`], ["Presencia", 42, (r) => human(r.presenceMinutes)], ["Descanso P/NP", 48, (r) => `${human(r.paidBreakMinutes)}/${human(r.unpaidBreakMinutes)}`],
    ["Efectivo", 42, (r) => human(r.effectiveMinutes)], ["Retardo", 36, (r) => nullableHuman(r.latenessMinutes)], ["Anticipada", 40, (r) => nullableHuman(r.earlyDepartureMinutes)], ["Detectado", 42, (r) => nullableHuman(r.detectedOvertimeMinutes)], ["Autorizado", 42, (r) => human(r.approvedOvertimeMinutes)], ["Estado/incidencias", 65, (r) => `${r.status === "open" ? "Abierta" : r.incomplete ? "Incompleta" : r.unscheduled ? "Sin horario" : "Cerrada"}${r.incidents.length ? ` · ${r.incidents.join(", ")}` : ""}`],
  ];
  const left = 30; const tableWidth = columns.reduce((sum, [, width]) => sum + width, 0);
  function tableHeader() {
    doc.font("Helvetica-Bold").fontSize(6).fillColor("#fff").rect(left, doc.y, tableWidth, 22).fill("#14264a");
    let x = left;
    for (const [label, width] of columns) { doc.fillColor("#fff").text(label, x + 3, doc.y + 6, { width: width - 5, height: 14, ellipsis: true }); x += width; }
    doc.y += 22;
  }
  tableHeader();
  for (const row of rows) {
    if (doc.y > 530) { doc.addPage(); doc.y = 36; tableHeader(); }
    const top = doc.y; doc.font("Helvetica").fontSize(6.5).fillColor("#1e293b");
    let x = left;
    for (const [label, width, value] of columns) { void label; doc.text(pdfText(value(row)), x + 3, top + 4, { width: width - 6, height: 20, ellipsis: true }); x += width; }
    doc.moveTo(left, top + 24).lineTo(left + tableWidth, top + 24).strokeColor("#dbe3ef").lineWidth(0.35).stroke(); doc.y = top + 25;
  }
  if (!rows.length) doc.fillColor("#64748b").fontSize(10).text("No hay jornadas en el rango seleccionado.", left, doc.y + 12);
  const rawEvents = snapshot?.events ?? [];
  if (rawEvents.length) {
    doc.addPage(); doc.fillColor("#14264a").font("Helvetica-Bold").fontSize(14).text("Movimientos originales", left, 36);
    doc.moveDown(0.5).font("Helvetica").fontSize(7).fillColor("#1e293b");
    for (const event of rawEvents) {
      const line = `${event.session_id} · #${event.sequence_no} · ${event.event_type} · ${event.occurred_at}`;
      if (doc.y > 550) doc.addPage();
      doc.text(pdfText(line), left, doc.y, { width: 730 });
    }
  }
  const exceptions = snapshot?.exceptions ?? [];
  if (exceptions.length) {
    doc.addPage(); doc.fillColor("#14264a").font("Helvetica-Bold").fontSize(14).text("Excepciones visibles en este alcance", left, 36);
    doc.moveDown(0.5).font("Helvetica").fontSize(8).fillColor("#1e293b");
    for (const item of exceptions) doc.text(pdfText(`${item.exception_type} · ${item.status} · ${item.starts_on} a ${item.ends_on}${item.reference_code ? ` · Ref. ${item.reference_code}` : ""}`), { width: 730 });
  }
  if (snapshot?.limitations?.length) {
    if (doc.y > 500) doc.addPage();
    doc.moveDown(0.5).font("Helvetica-Bold").fontSize(8).fillColor("#475569").text("Alcance y limitaciones");
    doc.font("Helvetica").fontSize(7);
    for (const item of snapshot.limitations) doc.text(pdfText(item), { width: 730 });
  }
  const pages = doc.bufferedPageRange();
  // Keep the footer inside the printable area; PDFKit auto-paginates text that
  // starts at the bottom margin, which used to append a blank trailing page.
  for (let index = pages.start; index < pages.start + pages.count; index++) { doc.switchToPage(index); doc.font("Helvetica").fontSize(7).fillColor("#64748b").text(`QR-asistencia  ·  Página ${index + 1} de ${pages.count}`, 30, 560, { width: 730, align: "right" }); }
  doc.end();
  return complete;
}

function safeText(value: string) { return /^[\s]*[=+@\-\t\r]/.test(value) ? `'${value}` : value; }
function splitRows<T>(rows: T[], size: number) { const parts: T[][] = []; for (let i = 0; i < rows.length; i += size) parts.push(rows.slice(i, i + size)); return parts.length ? parts : [[]]; }
function time(value: string | null, timezone: string) { return value ? new Intl.DateTimeFormat("es-MX", { timeZone: timezone, dateStyle: "short", timeStyle: "short" }).format(new Date(value)) : "—"; }
function human(minutes: number) { return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`; }
function nullableHuman(minutes: number | null) { return minutes === null ? "—" : human(minutes); }
function pdfText(value: string) { return value.replace(/[\r\n\t]+/g, " ").replace(/[^\x20-\xFF]/g, "?"); }
