import { correctionScheduleEvents, type CorrectionScheduleReference } from "./correction-preparation.ts";
import { localDateTimeCandidates, orderCorrectionEvents, type CorrectionEvent } from "./correction-local-time.ts";

export type OwnerDirectMovement = {
  eventType: CorrectionEvent["event_type"];
  occurredAt: string;
  breakRuleId?: string;
};

export type OwnerDirectSummary = {
  movements: OwnerDirectMovement[];
  entryAt: string;
  exitAt: string;
  presenceMinutes: number;
  breakMinutes: number;
  nonWorkingBreakMinutes: number;
  effectiveWorkMinutes: number;
};

export type OwnerDirectTemplatePreview =
  | { available: true; confirmationRequired: true; source: "historical_assignment_template"; summary: OwnerDirectSummary }
  | { available: false; confirmationRequired: true; source: "historical_assignment_template"; reason: "rest_day" | "missing_times" | "ambiguous_local_time" | "missing_break_rule" };

function nextDate(date: string) {
  const parsed = new Date(`${date}T12:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) return null;
  parsed.setUTCDate(parsed.getUTCDate() + 1);
  return parsed.toISOString().slice(0, 10);
}

/** Builds a non-evidentiary template preview; only the Owner's edited, confirmed movements are submitted. */
export function previewOwnerDirectTemplate(reference: CorrectionScheduleReference, workDate: string, timezone: string): OwnerDirectTemplatePreview {
  if (!reference.workday) return { available: false, confirmationRequired: true, source: "historical_assignment_template", reason: "rest_day" };
  if (!reference.start || !reference.end) return { available: false, confirmationRequired: true, source: "historical_assignment_template", reason: "missing_times" };
  if (reference.breaks.some((item) => !item.breakRuleId)) {
    return { available: false, confirmationRequired: true, source: "historical_assignment_template", reason: "missing_break_rule" };
  }
  const events = correctionScheduleEvents(reference, workDate, timezone);
  if (!events) return { available: false, confirmationRequired: true, source: "historical_assignment_template", reason: "ambiguous_local_time" };

  const breaksByStart = reference.breaks.map((item) => {
    const breakDate = item.start.slice(0, 5) < reference.start!.slice(0, 5) ? nextDate(workDate) : workDate;
    const start = breakDate ? localDateTimeCandidates(breakDate, item.start.slice(0, 5), timezone) : [];
    return start.length === 1 ? { at: start[0].iso, item } : null;
  });
  if (breaksByStart.some((item) => item === null)) {
    return { available: false, confirmationRequired: true, source: "historical_assignment_template", reason: "ambiguous_local_time" };
  }
  const orderedBreaks = (breaksByStart as Array<{ at: string; item: CorrectionScheduleReference["breaks"][number] }>)
    .sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
  const scheduledBreakStarts = events.filter((event) => event.event_type === "break_start");
  if (orderedBreaks.length !== scheduledBreakStarts.length) {
    return { available: false, confirmationRequired: true, source: "historical_assignment_template", reason: "ambiguous_local_time" };
  }
  const eventWithRules = events.map((event) => {
    if (event.event_type !== "break_start") return event;
    const index = scheduledBreakStarts.findIndex((item) => item.occurred_at === event.occurred_at);
    const planned = orderedBreaks[index]?.item;
    return planned ? { ...event, break_rule_id: planned.breakRuleId, counts_as_work: planned.countsAsWork } : event;
  });
  const summary = summarizeOwnerDirectMovements(eventWithRules.map((event) => ({
    eventType: event.event_type,
    occurredAt: event.occurred_at,
    ...(event.event_type === "break_start" && "break_rule_id" in event && event.break_rule_id ? { breakRuleId: event.break_rule_id } : {}),
  })), new Map(reference.breaks.map((item) => [item.breakRuleId!, item.countsAsWork])));
  if (!summary) return { available: false, confirmationRequired: true, source: "historical_assignment_template", reason: "ambiguous_local_time" };
  return { available: true, confirmationRequired: true, source: "historical_assignment_template", summary };
}

/** Calculates the live preview for manually entered movements in the labor timezone. */
export function summarizeOwnerDirectMovements(
  movements: OwnerDirectMovement[],
  breakRuleCountsAsWork: ReadonlyMap<string, boolean> = new Map(),
): OwnerDirectSummary | null {
  if (movements.length < 2 || movements.length > 40) return null;
  const events: CorrectionEvent[] = movements.map((item) => ({ event_type: item.eventType, occurred_at: item.occurredAt }));
  if (events.some((item) => !Number.isFinite(Date.parse(item.occurred_at)))) return null;
  const ordered = orderCorrectionEvents(events);
  if (ordered.some((item, index) => item !== events[index])) return null;
  let state: "before_entry" | "working" | "on_break" | "closed" = "before_entry";
  let previous = Number.NEGATIVE_INFINITY;
  let openBreak: { at: number; countsAsWork: boolean } | null = null;
  let breakMilliseconds = 0;
  let nonWorkingBreakMilliseconds = 0;
  for (let index = 0; index < movements.length; index += 1) {
    const item = movements[index]!;
    const instant = Date.parse(item.occurredAt);
    if (instant <= previous || !/(Z|[+-]\d{2}:\d{2})$/.test(item.occurredAt)) return null;
    previous = instant;
    if (index === 0 && item.eventType !== "clock_in") return null;
    if (index === movements.length - 1 && item.eventType !== "clock_out") return null;
    if ((item.eventType === "clock_in" || item.eventType === "clock_out") && item.breakRuleId) return null;
    if ((item.eventType === "break_start" || item.eventType === "break_end") && item.breakRuleId && !breakRuleCountsAsWork.has(item.breakRuleId)) return null;
    if (item.eventType === "clock_in" && state === "before_entry") state = "working";
    else if (item.eventType === "break_start" && state === "working") {
      const countsAsWork = item.breakRuleId ? breakRuleCountsAsWork.get(item.breakRuleId)! : false;
      openBreak = { at: instant, countsAsWork };
      state = "on_break";
    } else if (item.eventType === "break_end" && state === "on_break" && openBreak) {
      const duration = instant - openBreak.at;
      breakMilliseconds += duration;
      if (!openBreak.countsAsWork) nonWorkingBreakMilliseconds += duration;
      openBreak = null;
      state = "working";
    } else if (item.eventType === "clock_out" && state === "working") state = "closed";
    else return null;
  }
  if (state !== "closed" || openBreak) return null;
  const entryAt = movements[0]!.occurredAt;
  const exitAt = movements[movements.length - 1]!.occurredAt;
  const presenceMs = Date.parse(exitAt) - Date.parse(entryAt);
  if (presenceMs <= 0 || breakMilliseconds > presenceMs) return null;
  const presenceMinutes = Math.floor(presenceMs / 60_000);
  const breakMinutes = Math.floor(breakMilliseconds / 60_000);
  const nonWorkingBreakMinutes = Math.floor(nonWorkingBreakMilliseconds / 60_000);
  return { movements: movements.map((item) => ({ ...item })), entryAt, exitAt, presenceMinutes, breakMinutes, nonWorkingBreakMinutes, effectiveWorkMinutes: Math.floor((presenceMs - nonWorkingBreakMilliseconds) / 60_000) };
}

/** Prepara el elemento de API después de que la persona propietaria confirma los movimientos reales. */
export function confirmOwnerDirectBatchItem(input: {
  employeeId: string;
  workDate: string;
  movements: OwnerDirectMovement[];
  scheduleTemplateConfirmed: boolean;
  ownerConfirmed: boolean;
  breakRuleCountsAsWork?: ReadonlyMap<string, boolean>;
}) {
  if (!input.ownerConfirmed) return null;
  if (!summarizeOwnerDirectMovements(input.movements, input.breakRuleCountsAsWork)) return null;
  return {
    employeeId: input.employeeId,
    workDate: input.workDate,
    ownerConfirmed: true as const,
    scheduleTemplateConfirmed: input.scheduleTemplateConfirmed,
    events: input.movements.map(({ eventType, occurredAt, breakRuleId }) => ({ eventType, occurredAt, ...(breakRuleId ? { breakRuleId } : {}) })),
  };
}

/** Keeps a collective capture all-or-nothing before the API's transactional submit. */
export function buildConfirmedOwnerDirectBatch(items: Parameters<typeof confirmOwnerDirectBatchItem>[0][]) {
  if (!items.length || items.length > 100) return null;
  const keys = new Set<string>();
  const confirmed = [];
  for (const item of items) {
    const key = `${item.employeeId}:${item.workDate}`;
    if (keys.has(key)) return null;
    keys.add(key);
    const result = confirmOwnerDirectBatchItem(item);
    if (!result) return null;
    confirmed.push(result);
  }
  return confirmed;
}
