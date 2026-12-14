import type { ReportRow } from "@/lib/reports/data";
import { classifyAttendanceCalendarRows } from "../attendance/mexican-labor-calendar.ts";

type SnapshotRecord = {
  session: Record<string, unknown> & {
    applied_resolution_id?: string | null;
    effective_events?: Array<{ event_type: string; occurred_at: string }>;
    effective_breaks?: Array<{ counts_as_work: boolean; started_at: string; ended_at: string | null; is_incomplete?: boolean }>;
    resolution_version?: number | null;
    resolution_applied_at?: string | null;
    resolution_impact?: string | null;
    origin_kind?: string;
  };
  employee: { id: string; number: string; name: string; active: boolean };
  branch: { id: string; name: string };
};
export type AttendanceExportSnapshot = {
  status: "complete" | "resource_limit";
  generated_at?: string;
  coverage?: { from: string; to: string };
  filters?: Record<string, unknown>;
  summary?: Record<string, unknown>;
  sessions?: SnapshotRecord[];
  events?: Array<{ id: string; session_id: string; event_type: string; sequence_no: number; occurred_at: string }>;
  breaks?: Array<{ id: string; session_id: string; counts_as_work: boolean; started_at: string; ended_at: string | null; is_incomplete: boolean }>;
  approved_overtime?: Array<{ session_id: string; minutes: number; status: string }>;
  exceptions?: Array<{ exception_type: string; status: string; starts_on: string; ends_on: string; reference_code: string | null }>;
  limitations?: string[];
  message?: string;
};

export function reportFromSnapshot(snapshot: AttendanceExportSnapshot, authorizedOvertimeIncluded = true): ReportRow[] {
  if (snapshot.status !== "complete") return [];
  const events = group(snapshot.events ?? []);
  const breaks = group(snapshot.breaks ?? []);
  const overtime = group(snapshot.approved_overtime ?? []);
  const rows: Omit<ReportRow, "legalCalendar">[] = (snapshot.sessions ?? []).map(({ session: s, employee, branch }) => {
    const sessionId = String(s.session_id);
    const rawSessionEvents = events.get(sessionId) ?? [];
    const corrected = Boolean(s.applied_resolution_id);
    const sessionEvents = corrected ? (s.effective_events ?? []) : rawSessionEvents;
    const byType = (type: string) => sessionEvents.find((event) => event.event_type === type)?.occurred_at ?? null;
    const sessionBreaks = corrected ? (s.effective_breaks ?? []) : breaks.get(sessionId) ?? [];
    const sourceBreaks = breaks.get(sessionId) ?? [];
    const pendingReview = s.pending_review === true;
    const incomplete = s.status === "open" || pendingReview || s.has_incomplete_breaks === true || sessionBreaks.some((item) => item.is_incomplete);
    const approved = authorizedOvertimeIncluded ? (overtime.get(sessionId) ?? []).reduce((sum, item) => sum + Number(item.minutes), 0) : null;
    const incidents: string[] = [];
    if (pendingReview) incidents.push("Jornada pendiente de revisión");
    else if (incomplete) incidents.push(pendingReview ? "Pendiente de revisión" : s.status === "open" ? "Jornada en curso" : "Descanso incompleto");
    if (s.scheduled_minutes == null) incidents.push("Sin horario programado");
    if (Number(s.lateness_minutes ?? 0) > 0) incidents.push("Retardo");
    if (Number(s.early_departure_minutes ?? 0) > 0) incidents.push("Salida anticipada");
    if (Number(s.detected_overtime_minutes ?? 0) > 0) incidents.push("Tiempo excedente detectado");
    return {
      sessionId, employeeId: employee.id, employeeNumber: employee.number, employeeName: employee.name, employeeActive: employee.active,
      branchId: branch.id, branchName: branch.name, workDate: String(s.local_work_date), timezone: String(s.timezone),
      originKind: s.origin_kind === "agreed_correction" ? "agreed_correction" : s.origin_kind === "owner_direct" ? "owner_direct" : "qr_scan",
      scheduledStartAt: s.scheduled_start_at as string | null, scheduledEndAt: s.scheduled_end_at as string | null,
      scheduledMinutes: s.scheduled_minutes as number | null, clockIn: byType("clock_in"), mealStart: byType("break_start"),
      mealEnd: byType("break_end"), clockOut: byType("clock_out"), presenceMinutes: Number(s.presence_minutes ?? 0),
      originalClockIn: rawSessionEvents.find((event) => event.event_type === "clock_in")?.occurred_at ?? null,
      originalMealStart: sourceBreaks[0]?.started_at ?? null, originalMealEnd: sourceBreaks[0]?.ended_at ?? null,
      originalClockOut: rawSessionEvents.find((event) => event.event_type === "clock_out")?.occurred_at ?? null,
      paidBreakMinutes: Math.max(0, Number(s.all_break_minutes ?? 0) - Number(s.non_work_break_minutes ?? 0)),
      unpaidBreakMinutes: Number(s.non_work_break_minutes ?? 0),
      allBreakMinutes: Number(s.all_break_minutes ?? 0), effectiveMinutes: Number(s.effective_work_minutes ?? 0),
      latenessMinutes: s.lateness_minutes as number | null, earlyDepartureMinutes: s.early_departure_minutes as number | null,
      detectedOvertimeMinutes: s.detected_overtime_minutes as number | null, approvedOvertimeMinutes: approved,
      status: s.status as "open" | "closed", pendingReview, correctionApplied: corrected,
      appliedResolutionId: corrected ? String(s.applied_resolution_id) : null,
      resolutionVersion: corrected && typeof s.resolution_version === "number" ? s.resolution_version : null,
      resolutionAppliedAt: corrected && typeof s.resolution_applied_at === "string" ? s.resolution_applied_at : null,
      resolutionImpact: corrected && typeof s.resolution_impact === "string" ? s.resolution_impact : null,
      incomplete, unscheduled: s.scheduled_minutes == null, incidents,
    };
  });
  return classifyAttendanceCalendarRows(rows).map((row) => {
    if (row.legalCalendar.weeklyRestReview === "possible_consecutive_seven_workdays") row.incidents.push("Revisar descanso semanal: hay registros de trabajo durante siete fechas consecutivas");
    return row;
  });
}

function group<T extends { session_id: string }>(items: T[]) {
  const result = new Map<string, T[]>();
  for (const item of items) result.set(item.session_id, [...(result.get(item.session_id) ?? []), item]);
  return result;
}
