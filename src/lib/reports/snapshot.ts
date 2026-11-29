import type { ReportRow } from "@/lib/reports/data";

type SnapshotRecord = {
  session: Record<string, unknown>;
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

export function reportFromSnapshot(snapshot: AttendanceExportSnapshot): ReportRow[] {
  if (snapshot.status !== "complete") return [];
  const events = group(snapshot.events ?? []);
  const breaks = group(snapshot.breaks ?? []);
  const overtime = group(snapshot.approved_overtime ?? []);
  return (snapshot.sessions ?? []).map(({ session: s, employee, branch }) => {
    const sessionId = String(s.session_id);
    const sessionEvents = events.get(sessionId) ?? [];
    const byType = (type: string) => sessionEvents.find((event) => event.event_type === type)?.occurred_at ?? null;
    const sessionBreaks = breaks.get(sessionId) ?? [];
    const incomplete = s.status === "open" || s.has_incomplete_breaks === true || sessionBreaks.some((item) => item.is_incomplete);
    const approved = (overtime.get(sessionId) ?? []).reduce((sum, item) => sum + Number(item.minutes), 0);
    const incidents: string[] = [];
    if (incomplete) incidents.push(s.status === "open" ? "Jornada abierta" : "Descanso incompleto");
    if (s.scheduled_minutes == null) incidents.push("Sin horario programado");
    if (Number(s.lateness_minutes ?? 0) > 0) incidents.push("Retardo");
    if (Number(s.early_departure_minutes ?? 0) > 0) incidents.push("Salida anticipada");
    if (Number(s.detected_overtime_minutes ?? 0) > 0) incidents.push("Tiempo excedente detectado");
    return {
      sessionId, employeeId: employee.id, employeeNumber: employee.number, employeeName: employee.name, employeeActive: employee.active,
      branchId: branch.id, branchName: branch.name, workDate: String(s.local_work_date), timezone: String(s.timezone),
      scheduledStartAt: s.scheduled_start_at as string | null, scheduledEndAt: s.scheduled_end_at as string | null,
      scheduledMinutes: s.scheduled_minutes as number | null, clockIn: byType("clock_in"), mealStart: byType("break_start"),
      mealEnd: byType("break_end"), clockOut: byType("clock_out"), presenceMinutes: Number(s.presence_minutes ?? 0),
      paidBreakMinutes: sessionBreaks.filter((item) => item.counts_as_work).reduce((sum, item) => sum + minutes(item.started_at, item.ended_at), 0),
      unpaidBreakMinutes: sessionBreaks.filter((item) => !item.counts_as_work).reduce((sum, item) => sum + minutes(item.started_at, item.ended_at), 0),
      allBreakMinutes: Number(s.all_break_minutes ?? 0), effectiveMinutes: Number(s.effective_work_minutes ?? 0),
      latenessMinutes: s.lateness_minutes as number | null, earlyDepartureMinutes: s.early_departure_minutes as number | null,
      detectedOvertimeMinutes: s.detected_overtime_minutes as number | null, approvedOvertimeMinutes: approved,
      status: s.status as "open" | "closed", incomplete, unscheduled: s.scheduled_minutes == null, incidents,
    };
  });
}

function group<T extends { session_id: string }>(items: T[]) {
  const result = new Map<string, T[]>();
  for (const item of items) result.set(item.session_id, [...(result.get(item.session_id) ?? []), item]);
  return result;
}
function minutes(start: string | null, end: string | null) {
  return start && end ? Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 60_000)) : 0;
}
