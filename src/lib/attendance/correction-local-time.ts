export type LocalDateTimeCandidate = { iso: string; offsetMinutes: number };
export type LocalDateTimeParts = { date: string; time: string };
export type CorrectionEventType = "clock_in" | "break_start" | "break_end" | "clock_out";
export type CorrectionEvent = { event_type: CorrectionEventType; occurred_at: string; counts_as_work?: boolean };
export type CorrectionBreak = { started_at: string; ended_at: string | null; counts_as_work?: boolean; is_incomplete?: boolean };

/** Keeps proposed events in their actual labor-time order, including after edits. */
export function orderCorrectionEvents(events: CorrectionEvent[]): CorrectionEvent[] {
  return events
    .map((event, index) => ({ event, index, instant: Date.parse(event.occurred_at) }))
    .sort((left, right) => {
      const leftValid = Number.isFinite(left.instant);
      const rightValid = Number.isFinite(right.instant);
      if (leftValid && rightValid) return left.instant - right.instant || left.index - right.index;
      if (leftValid !== rightValid) return leftValid ? -1 : 1;
      return left.index - right.index;
    })
    .map(({ event }) => event);
}

export function mergeCorrectionBreaks(events: CorrectionEvent[], breaks: CorrectionBreak[]): CorrectionEvent[] {
  const attendanceEvents = breaks.length
    ? events.filter((event) => event.event_type !== "break_start" && event.event_type !== "break_end")
    : events;
  const breakEvents = breaks.flatMap((item) => [
    { event_type: "break_start" as const, occurred_at: item.started_at, counts_as_work: item.counts_as_work ?? false },
    ...(item.ended_at ? [{ event_type: "break_end" as const, occurred_at: item.ended_at, counts_as_work: item.counts_as_work ?? false }] : []),
  ]);
  return orderCorrectionEvents([...attendanceEvents, ...breakEvents]);
}

/** Preserve sub-minute precision until the final total, as attendance_session_totals does. */
export function correctionBreakMilliseconds(events: CorrectionEvent[], unpaidOnly = true): number {
  let startedAt: { instant: number; countsAsWork: boolean } | null = null;
  let total = 0;
  for (const event of events) {
    if (event.event_type === "break_start") startedAt = { instant: Date.parse(event.occurred_at), countsAsWork: event.counts_as_work ?? false };
    if (event.event_type === "break_end" && startedAt !== null) {
      const endedAt = Date.parse(event.occurred_at);
      if ((!unpaidOnly || !startedAt.countsAsWork) && Number.isFinite(startedAt.instant) && Number.isFinite(endedAt)) {
        total += Math.max(0, endedAt - startedAt.instant);
      }
      startedAt = null;
    }
  }
  return total;
}

export function correctionBreakMinutes(events: CorrectionEvent[]): number {
  return Math.floor(correctionBreakMilliseconds(events) / 60_000);
}

function breakRowsMinutes(breaks: CorrectionBreak[], unpaidOnly: boolean): number {
  const milliseconds = breaks.reduce((total, item) => {
    if (!item.ended_at || (unpaidOnly && item.counts_as_work)) return total;
    const duration = Date.parse(item.ended_at) - Date.parse(item.started_at);
    return Number.isFinite(duration) ? total + Math.max(0, duration) : total;
  }, 0);
  return Math.floor(milliseconds / 60_000);
}

export function correctionTotalBreakMinutes(breaks: CorrectionBreak[]): number {
  return breakRowsMinutes(breaks, false);
}

export function correctionProposedBreakMinutes(events: CorrectionEvent[]): number {
  return Math.floor(correctionBreakMilliseconds(events, false) / 60_000);
}

export function correctionOriginalBreakMinutes(breaks: CorrectionBreak[]): number {
  return breakRowsMinutes(breaks, false);
}

export function calculateCorrectionClockOut(startedAt: string, workedMinutes: number, breakMinutes: number, timeZone: string) {
  const startInstant = Date.parse(startedAt);
  if (!Number.isFinite(startInstant) || !Number.isSafeInteger(workedMinutes) || workedMinutes < 0
    || !Number.isSafeInteger(breakMinutes) || breakMinutes < 0) return null;
  const local = localDateTimeParts(new Date(startInstant + (workedMinutes + breakMinutes) * 60_000).toISOString(), timeZone);
  return { ...local, candidates: localDateTimeCandidates(local.date, local.time, timeZone) };
}

function localPartsAt(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return { year: Number(values.year), month: Number(values.month), day: Number(values.day), hour: Number(values.hour), minute: Number(values.minute) };
}

function sameParts(left: ReturnType<typeof localPartsAt>, right: ReturnType<typeof localPartsAt>) {
  return left.year === right.year && left.month === right.month && left.day === right.day
    && left.hour === right.hour && left.minute === right.minute;
}

/** Converts wall-clock input from the labor timezone, never the browser timezone. */
export function localDateTimeCandidates(date: string, time: string, timeZone: string): LocalDateTimeCandidate[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const clock = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match || !clock) return [];
  const desired = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]), hour: Number(clock[1]), minute: Number(clock[2]) };
  const naive = Date.UTC(desired.year, desired.month - 1, desired.day, desired.hour, desired.minute);
  const checkDate = new Date(naive);
  if (checkDate.getUTCFullYear() !== desired.year || checkDate.getUTCMonth() + 1 !== desired.month
    || checkDate.getUTCDate() !== desired.day || desired.hour > 23 || desired.minute > 59) return [];

  // Sample offsets around the wall time. This discovers both sides of DST folds.
  const offsets = new Set<number>();
  for (let deltaHours = -48; deltaHours <= 48; deltaHours += 3) {
    const instant = naive + deltaHours * 60 * 60_000;
    const local = localPartsAt(instant, timeZone);
    const represented = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
    offsets.add(Math.round((represented - instant) / 60_000));
  }
  return [...offsets].map((offsetMinutes) => ({
    iso: new Date(naive - offsetMinutes * 60_000).toISOString(), offsetMinutes,
  })).filter((candidate) => sameParts(localPartsAt(Date.parse(candidate.iso), timeZone), desired))
    .sort((a, b) => a.iso.localeCompare(b.iso));
}

export function localDateTimeParts(instant: string, timeZone: string): LocalDateTimeParts {
  const parts = localPartsAt(Date.parse(instant), timeZone);
  return {
    date: `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`,
    time: `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`,
  };
}

export function localDateTimeAfterMinutes(date: string, time: string, minutes: number, timeZone: string) {
  const candidates = localDateTimeCandidates(date, time, timeZone);
  if (candidates.length !== 1 || !Number.isSafeInteger(minutes)) return null;
  return localDateTimeParts(new Date(Date.parse(candidates[0].iso) + minutes * 60_000).toISOString(), timeZone);
}

export function laborOffsetLabel(offsetMinutes: number) {
  const sign = offsetMinutes < 0 ? "-" : "+";
  const absolute = Math.abs(offsetMinutes);
  return `UTC${sign}${String(Math.floor(absolute / 60)).padStart(2, "0")}:${String(absolute % 60).padStart(2, "0")}`;
}
