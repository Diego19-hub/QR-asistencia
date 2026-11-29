export const ATTENDANCE_HISTORY_PERIODS = ["daily", "weekly", "monthly", "yearly", "historical", "custom"] as const;
export type AttendanceHistoryPeriod = typeof ATTENDANCE_HISTORY_PERIODS[number];

export type AttendanceHistoryFilters = {
  period: AttendanceHistoryPeriod;
  from: string;
  to: string;
  branchId: string;
  employeeId: string;
  employeeStatus: "all" | "active" | "inactive";
  status: string;
};

export type AttendanceHistoryGrouping = "day" | "week" | "month" | "year";
export type AttendanceCalendarView = "day" | "week" | "month" | "year";

export function attendanceCalendarRange(view: AttendanceCalendarView, anchorDate: string) {
  if (!isCalendarDate(anchorDate)) throw new RangeError("La fecha laboral del calendario no es válida.");
  const [year, month, day] = anchorDate.split("-").map(Number);
  const anchor = new Date(Date.UTC(year, month - 1, day));
  if (view === "day") return { from: anchorDate, to: anchorDate, groupBy: "day" as const };
  if (view === "week") {
    const monday = addDays(anchor, -((anchor.getUTCDay() + 6) % 7));
    return { from: formatDate(monday), to: formatDate(addDays(monday, 6)), groupBy: "day" as const };
  }
  if (view === "month") {
    return { from: `${year}-${pad(month)}-01`, to: formatDate(new Date(Date.UTC(year, month, 0))), groupBy: "day" as const };
  }
  return { from: `${year}-01-01`, to: `${year}-12-31`, groupBy: "month" as const };
}

export function shiftAttendanceCalendarDate(anchorDate: string, view: AttendanceCalendarView, amount: number) {
  if (!isCalendarDate(anchorDate) || !Number.isInteger(amount)) throw new RangeError("El desplazamiento del calendario no es válido.");
  const [year, month, day] = anchorDate.split("-").map(Number);
  if (view === "day" || view === "week") return formatDate(addDays(new Date(Date.UTC(year, month - 1, day)), amount * (view === "week" ? 7 : 1)));
  const targetMonth = month - 1 + (view === "year" ? 0 : amount);
  const targetYear = year + (view === "year" ? amount : Math.floor(targetMonth / 12));
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  return formatDate(new Date(Date.UTC(targetYear, normalizedMonth, Math.min(day, lastDay))));
}

/** Monday-first month grid; nulls are leading/trailing cells, never dates or absences. */
export function attendanceCalendarMonthGrid(anchorDate: string) {
  if (!isCalendarDate(anchorDate)) throw new RangeError("El mes del calendario no es válido.");
  const [year, month] = anchorDate.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const leading = (first.getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<string | null> = Array.from({ length: leading }, () => null);
  for (let day = 1; day <= count; day += 1) cells.push(`${year}-${pad(month)}-${pad(day)}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}

export function suggestAttendanceHistoryGrouping(filters: Pick<AttendanceHistoryFilters, "period" | "from" | "to">): AttendanceHistoryGrouping {
  if (filters.period === "daily" || filters.period === "weekly" || filters.period === "monthly") return "day";
  if (filters.period === "yearly") return "month";
  if (filters.period === "historical") return "year";
  if (!filters.from || !filters.to || !isCalendarDate(filters.from) || !isCalendarDate(filters.to) || filters.from > filters.to) return "month";
  const days = (Date.parse(`${filters.to}T00:00:00Z`) - Date.parse(`${filters.from}T00:00:00Z`)) / 86_400_000 + 1;
  return days <= 100 ? "day" : days <= 730 ? "week" : days <= 3650 ? "month" : "year";
}

export function initialAttendanceHistoryFilters(search: URLSearchParams): AttendanceHistoryFilters {
  const requestedPeriod = search.get("period");
  const hasLegacyDateRange = Boolean(search.get("from") || search.get("to"));
  const period = isAttendanceHistoryPeriod(requestedPeriod)
    ? requestedPeriod
    : hasLegacyDateRange ? "custom" : "historical";
  const employeeStatus = search.get("employeeStatus");
  return {
    period,
    from: period === "historical" ? "" : search.get("from") ?? "",
    to: search.get("to") ?? "",
    branchId: search.get("branchId") ?? "",
    employeeId: search.get("employeeId") ?? "",
    employeeStatus: employeeStatus === "active" || employeeStatus === "inactive" ? employeeStatus : "all",
    status: search.get("status") ?? "all",
  };
}

export function isAttendanceHistoryPeriod(value: string | null): value is AttendanceHistoryPeriod {
  return value !== null && ATTENDANCE_HISTORY_PERIODS.includes(value as AttendanceHistoryPeriod);
}

/** Uses a YYYY-MM-DD work-date anchor already calculated in the relevant work timezone. */
export function attendanceHistoryRange(period: AttendanceHistoryPeriod, anchorDate: string, customFrom = "", customTo = anchorDate) {
  if (!isCalendarDate(anchorDate)) throw new RangeError("La fecha laboral de referencia no es válida.");
  if (period === "historical") return { from: "", to: anchorDate };
  if (period === "custom") {
    if (!isCalendarDate(customTo) || (customFrom && !isCalendarDate(customFrom)) || (customFrom && customFrom > customTo)) {
      throw new RangeError("El rango de fechas personalizado no es válido.");
    }
    return { from: customFrom, to: customTo };
  }

  const [year, month, day] = anchorDate.split("-").map(Number);
  const anchor = new Date(Date.UTC(year, month - 1, day));
  if (period === "daily") return { from: anchorDate, to: anchorDate };
  if (period === "weekly") {
    const mondayOffset = (anchor.getUTCDay() + 6) % 7;
    const monday = addDays(anchor, -mondayOffset);
    return { from: formatDate(monday), to: formatDate(addDays(monday, 6)) };
  }
  if (period === "monthly") {
    return { from: `${year}-${pad(month)}-01`, to: formatDate(new Date(Date.UTC(year, month, 0))) };
  }
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

export function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function formatDate(date: Date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function pad(value: number) { return String(value).padStart(2, "0"); }
