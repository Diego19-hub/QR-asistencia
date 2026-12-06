export type AttendanceStatus = "open" | "pending_review" | "closed" | "incomplete" | "unscheduled";

export function getAttendanceStatus(input: { status: string; incompleteBreaks: boolean; scheduledMinutes: number | null }): AttendanceStatus {
  if (input.status === "pending_review") return "pending_review";
  if (input.status === "open") return "open";
  if (input.incompleteBreaks) return "incomplete";
  if (input.scheduledMinutes === null) return "unscheduled";
  return "closed";
}

export function hasAttendanceIncident(input: { status?: string; incompleteBreaks: boolean; scheduledMinutes: number | null; latenessMinutes: number | null; earlyDepartureMinutes: number | null }) {
  return input.status === "pending_review" || input.incompleteBreaks || input.scheduledMinutes === null || Number(input.latenessMinutes ?? 0) > 0 || Number(input.earlyDepartureMinutes ?? 0) > 0;
}
