/** Calendar dates established by LFT Article 74 (current national rules). */
export type MexicanRestDay = { code: string; label: string };
export const ELECTORAL_REST_DAY_STATUS = "indeterminate_without_official_calendar" as const;

function calendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, occurrence: number) {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (weekday - first + 7) % 7;
  return `${year}-${String(month).padStart(2, "0")}-${String(1 + offset + (occurrence - 1) * 7).padStart(2, "0")}`;
}

export function mexicanMandatoryRestDay(date: string): MexicanRestDay | null {
  if (!calendarDate(date)) return null;
  const [year, month, day] = date.split("-").map(Number);
  const dateOf = (m: number, d: number) => `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const fixed = new Map([
    [dateOf(1, 1), { code: "new_year", label: "Año Nuevo · descanso obligatorio" }],
    [dateOf(5, 1), { code: "labor_day", label: "Día del Trabajo · descanso obligatorio" }],
    [dateOf(12, 25), { code: "christmas", label: "Navidad · descanso obligatorio" }],
  ]);
  if (fixed.has(date)) return fixed.get(date)!;
  if (date === nthWeekdayOfMonth(year, 2, 1, 1)) return { code: "constitution_day", label: "Conmemoración de la Constitución · descanso obligatorio" };
  if (date === nthWeekdayOfMonth(year, 3, 1, 3)) return { code: "benito_juarez_day", label: "Conmemoración de Benito Juárez · descanso obligatorio" };
  if (date === nthWeekdayOfMonth(year, 11, 1, 3)) return { code: "revolution_day", label: "Conmemoración de la Revolución · descanso obligatorio" };
  if (year >= 2024 && (year - 2024) % 6 === 0 && month === 10 && day === 1) return { code: "federal_transfer", label: "Transmisión del Poder Ejecutivo Federal · descanso obligatorio" };
  if (year < 2024 && year >= 1934 && (year - 2000) % 6 === 0 && month === 12 && day === 1) return { code: "federal_transfer", label: "Transmisión del Poder Ejecutivo Federal · descanso obligatorio" };
  return null;
}

export function isMexicanSunday(date: string) {
  if (!calendarDate(date)) return false;
  return new Date(`${date}T00:00:00.000Z`).getUTCDay() === 0;
}

/** A possible weekly-rest concern requires actual attendance on all seven dates. */
export function datesWithPossibleInsufficientWeeklyRest(workDates: string[]) {
  const worked = new Set(workDates.filter(calendarDate));
  const concern = new Set<string>();
  for (const date of worked) {
    const [year, month, day] = date.split("-").map(Number);
    const start = Date.UTC(year, month - 1, day);
    const window = Array.from({ length: 7 }, (_, offset) => new Date(start + offset * 86_400_000).toISOString().slice(0, 10));
    if (window.every((item) => worked.has(item))) window.forEach((item) => concern.add(item));
  }
  return concern;
}

export function classifyAttendanceCalendarRows<T extends { employeeId: string; workDate: string; scheduledMinutes: number | null }>(rows: T[]) {
  const reviewDates = new Map<string, Set<string>>();
  for (const employeeId of new Set(rows.map((row) => row.employeeId))) {
    reviewDates.set(employeeId, datesWithPossibleInsufficientWeeklyRest(rows.filter((row) => row.employeeId === employeeId).map((row) => row.workDate)));
  }
  return rows.map((row) => {
    const restDay = mexicanMandatoryRestDay(row.workDate);
    const weeklyReview = reviewDates.get(row.employeeId)?.has(row.workDate) === true;
    return {
      ...row,
      legalCalendar: {
        mandatoryRestDay: restDay?.label ?? null,
        electoralRestDayStatus: ELECTORAL_REST_DAY_STATUS,
        sundayAttendanceRegistered: isMexicanSunday(row.workDate),
        weeklyRestReview: weeklyReview ? "possible_consecutive_seven_workdays" as const : "not_indicated_by_available_records" as const,
        scheduleReference: row.scheduledMinutes === null ? "unavailable" as const : "historical_schedule_available" as const,
      },
    };
  });
}
