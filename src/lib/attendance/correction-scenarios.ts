export type CorrectionEventType = "clock_in" | "break_start" | "break_end" | "clock_out";
export type CorrectionScenario = "forgot_clock_out" | "forgot_clock_in" | "forgot_both_movements" | "correct_clock_in_out" | "no_recorded_day";
export type CorrectionEvent = { event_type: CorrectionEventType; occurred_at: string; counts_as_work?: boolean };

/** Prepares editable proposal events for a selected incident without changing original evidence. */
export function prepareCorrectionScenarioEvents(events: CorrectionEvent[], scenario: CorrectionScenario): CorrectionEvent[] {
  if (scenario === "no_recorded_day") return [{ event_type: "clock_in", occurred_at: "" }, { event_type: "clock_out", occurred_at: "" }];
  const result = events.map((event) => ({ ...event }));
  if (!result.some((event) => event.event_type === "clock_in")) result.unshift({ event_type: "clock_in", occurred_at: "" });
  if (!result.some((event) => event.event_type === "clock_out")) result.push({ event_type: "clock_out", occurred_at: "" });
  if (scenario === "forgot_clock_in") return result.map((event) => event.event_type === "clock_in" ? { ...event, occurred_at: "" } : event);
  if (scenario === "forgot_clock_out") return result.map((event) => event.event_type === "clock_out" ? { ...event, occurred_at: "" } : event);
  if (scenario === "forgot_both_movements") return result.map((event) => event.event_type === "clock_in" || event.event_type === "clock_out" ? { ...event, occurred_at: "" } : event);
  return result;
}

export function inferCorrectionScenario(events: CorrectionEvent[]): CorrectionScenario {
  const hasClockIn = events.some((event) => event.event_type === "clock_in");
  const hasClockOut = events.some((event) => event.event_type === "clock_out");
  if (!hasClockIn && !hasClockOut) return "forgot_both_movements";
  if (!hasClockIn) return "forgot_clock_in";
  if (!hasClockOut) return "forgot_clock_out";
  return "correct_clock_in_out";
}
