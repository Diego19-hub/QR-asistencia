import { correctionBreakMilliseconds, localDateTimeCandidates, localDateTimeParts, orderCorrectionEvents, type CorrectionEvent } from "./correction-local-time.ts";

export type CorrectionPreparationMode = "usual_schedule" | "worked_hours" | "custom";
export function switchCorrectionPreparationMode(events: CorrectionEvent[], mode: CorrectionPreparationMode) {
  return { mode, events };
}

/** Reanchors an edited clock-out time only when its current date leaves the shift over 24 hours. */
export function correctionClockOutDateAfterTimeEdit(clockIn: string, clockOut: string, editedTime: string, timezone: string): string | null {
  const start = Date.parse(clockIn);
  const end = Date.parse(clockOut);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start <= 24 * 60 * 60_000 || !/^\d{2}:\d{2}$/.test(editedTime)) return null;
  try {
    const entry = localDateTimeParts(clockIn, timezone);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date) || !localDateTimeCandidates(entry.date, editedTime, timezone).length) return null;
    return editedTime <= entry.time ? offsetDate(entry.date, 1) : entry.date;
  } catch {
    return null;
  }
}

export type CorrectionScheduleBreak = { start: string; end: string; minutes: number; name: string; countsAsWork: boolean; breakRuleId?: string };
export type CorrectionScheduleReference = {
  source: "historical_assignment";
  label: string;
  workday: boolean;
  unavailableReason?: "rest_day" | "no_fixed_times";
  start: string | null;
  end: string | null;
  scheduledMinutes: number | null;
  breaks: CorrectionScheduleBreak[];
};

function offsetDate(date: string, days: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const instant = new Date(`${date}T12:00:00.000Z`);
  if (Number.isNaN(instant.valueOf()) || instant.toISOString().slice(0, 10) !== date) return null;
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

function localInstant(date: string, time: string, timezone: string) {
  const candidate = localDateTimeCandidates(date, time.slice(0, 5), timezone);
  return candidate.length === 1 ? candidate[0].iso : null;
}

/** Converts a historical wall-clock assignment into proposal events; ambiguous or invalid local times fail closed. */
export function correctionScheduleEvents(reference: CorrectionScheduleReference, workDate: string, timezone: string): CorrectionEvent[] | null {
  if (!reference.workday || !reference.start || !reference.end) return null;
  const start = localInstant(workDate, reference.start, timezone);
  let endDate = workDate;
  if (reference.end.slice(0, 5) <= reference.start.slice(0, 5)) {
    const next = offsetDate(workDate, 1);
    if (!next) return null;
    endDate = next;
  }
  const end = localInstant(endDate, reference.end, timezone);
  if (!start || !end || Date.parse(end) <= Date.parse(start)) return null;
  const events: CorrectionEvent[] = [{ event_type: "clock_in", occurred_at: start }];
  const intervals: Array<{ start: string; end: string; countsAsWork: boolean }> = [];
  for (const item of reference.breaks) {
    const breakDate = item.start.slice(0, 5) < reference.start.slice(0, 5) ? offsetDate(workDate, 1) : workDate;
    if (!breakDate) return null;
    let breakEndDate = breakDate;
    if (item.end.slice(0, 5) <= item.start.slice(0, 5)) {
      const next = offsetDate(breakDate, 1);
      if (!next) return null;
      breakEndDate = next;
    }
    const breakStart = localInstant(breakDate, item.start, timezone);
    const breakEnd = localInstant(breakEndDate, item.end, timezone);
    if (!breakStart || !breakEnd || Date.parse(breakEnd) <= Date.parse(breakStart)) return null;
    intervals.push({ start: breakStart, end: breakEnd, countsAsWork: item.countsAsWork });
  }
  intervals.sort((left, right) => Date.parse(left.start) - Date.parse(right.start));
  let previousBreakEnd = Date.parse(start);
  for (const interval of intervals) {
    if (Date.parse(interval.start) < previousBreakEnd || Date.parse(interval.end) >= Date.parse(end)) return null;
    events.push({ event_type: "break_start", occurred_at: interval.start, counts_as_work: interval.countsAsWork });
    events.push({ event_type: "break_end", occurred_at: interval.end, counts_as_work: interval.countsAsWork });
    previousBreakEnd = Date.parse(interval.end);
  }
  events.push({ event_type: "clock_out", occurred_at: end });
  return orderCorrectionEvents(events);
}

/** Fills missing proposal movements from an expressly selected schedule while preserving valid times and break evidence. */
export function mergeCorrectionScheduleReference(existing: CorrectionEvent[], referenceEvents: CorrectionEvent[]): CorrectionEvent[] {
  const result = existing.map((event) => ({ ...event }));
  for (const type of ["clock_in", "clock_out"] as const) {
    const current = result.find((event) => event.event_type === type && Number.isFinite(Date.parse(event.occurred_at)));
    if (current) continue;
    const scheduled = referenceEvents.find((event) => event.event_type === type);
    if (!scheduled) continue;
    const blankIndex = result.findIndex((event) => event.event_type === type && !Number.isFinite(Date.parse(event.occurred_at)));
    if (blankIndex >= 0) result[blankIndex] = { ...scheduled };
    else result.push({ ...scheduled });
  }
  const hasValidExistingBreak = result.some((event) => (event.event_type === "break_start" || event.event_type === "break_end") && Number.isFinite(Date.parse(event.occurred_at)));
  if (!hasValidExistingBreak) {
    const withoutBreaks = result.filter((event) => event.event_type !== "break_start" && event.event_type !== "break_end");
    const scheduleBreaks = referenceEvents.filter((event) => event.event_type === "break_start" || event.event_type === "break_end");
    return orderCorrectionEvents([...withoutBreaks, ...scheduleBreaks]);
  }
  return orderCorrectionEvents(result);
}

export function correctionEffectiveMinutes(events: CorrectionEvent[]): number | null {
  const clockIn = events.find((event) => event.event_type === "clock_in");
  const clockOut = events.find((event) => event.event_type === "clock_out");
  if (!clockIn?.occurred_at || !clockOut?.occurred_at) return null;
  const elapsed = Date.parse(clockOut.occurred_at) - Date.parse(clockIn.occurred_at);
  if (!Number.isFinite(elapsed) || elapsed <= 0) return null;
  return Math.floor(Math.max(0, elapsed - correctionBreakMilliseconds(events)) / 60_000);
}
