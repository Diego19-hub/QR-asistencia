"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { calculateCorrectionClockOut, correctionBreakMinutes, correctionProposedBreakMinutes, correctionTotalBreakMinutes, laborOffsetLabel, localDateTimeCandidates, localDateTimeParts, orderCorrectionEvents, type LocalDateTimeCandidate } from "@/lib/attendance/correction-local-time";
import { prepareCorrectionScenarioEvents, type CorrectionEvent, type CorrectionEventType, type CorrectionScenario } from "@/lib/attendance/correction-scenarios";
import { correctionClockOutDateAfterTimeEdit, correctionEffectiveMinutes, correctionScheduleEvents, mergeCorrectionScheduleReference, switchCorrectionPreparationMode, type CorrectionPreparationMode, type CorrectionScheduleReference } from "@/lib/attendance/correction-preparation";
export type { CorrectionEvent, CorrectionEventType, CorrectionScenario } from "@/lib/attendance/correction-scenarios";

const scenarioLabels: Record<CorrectionScenario, string> = {
  forgot_clock_out: "Olvidó registrar su salida",
  forgot_clock_in: "Olvidó registrar su entrada",
  forgot_both_movements: "No registró entrada ni salida",
  correct_clock_in_out: "Corregir entrada y salida",
  no_recorded_day: "No registró su jornada",
};
const eventLabels: Record<CorrectionEventType, string> = { clock_in: "Entrada", break_start: "Inicio del descanso", break_end: "Fin del descanso", clock_out: "Salida" };
const field = "mt-1 h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900 shadow-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100";
const durationLabel = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
function CorrectionEventTimeFields({ event, index, timeZone, workDate, clockInAt, disabled, onChange, onCountsAsWork, onRemove }: {
  event: CorrectionEvent; index: number; timeZone: string; workDate: string; clockInAt?: string; disabled: boolean;
  onChange: (index: number, occurredAt: string) => void; onCountsAsWork: (index: number, countsAsWork: boolean) => void; onRemove: (index: number) => void;
}) {
  const initial = (() => {
    if (!event.occurred_at || Number.isNaN(Date.parse(event.occurred_at))) return { date: workDate, time: "" };
    try { return localDateTimeParts(event.occurred_at, timeZone); }
    catch { return { date: workDate, time: "" }; }
  })();
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [dateEdited, setDateEdited] = useState(false);
  const [dateAutoAdjusted, setDateAutoAdjusted] = useState(false);
  const [error, setError] = useState("");
  const [candidates, setCandidates] = useState<Array<{ iso: string; offsetMinutes: number }>>([]);
  const isBreak = event.event_type === "break_start" || event.event_type === "break_end";
  const suggestedClockOutDate = event.event_type === "clock_out" && clockInAt && event.occurred_at
    ? correctionClockOutDateAfterTimeEdit(clockInAt, event.occurred_at, time, timeZone)
    : null;
  const showClockOutDateWarning = dateAutoAdjusted || (!dateEdited && suggestedClockOutDate && suggestedClockOutDate !== date);

  function update(fieldName: "date" | "time", value: string) {
    const correctedDate = fieldName === "time" && !dateEdited && event.event_type === "clock_out" && clockInAt && event.occurred_at
      ? correctionClockOutDateAfterTimeEdit(clockInAt, event.occurred_at, value, timeZone)
      : null;
    const nextDate = fieldName === "date" ? value : correctedDate ?? date;
    const nextTime = fieldName === "time" ? value : time;
    if (fieldName === "date") { setDateEdited(true); setDateAutoAdjusted(false); }
    else if (correctedDate && correctedDate !== date) setDateAutoAdjusted(true);
    setDate(nextDate); setTime(nextTime); setError(""); setCandidates([]);
    if (!nextDate || !nextTime) { onChange(index, ""); return; }
    const possible = localDateTimeCandidates(nextDate, nextTime, timeZone);
    if (!possible.length) { setError("Esa hora local no existe en la zona laboral; revisa la fecha y la hora."); onChange(index, ""); return; }
    if (possible.length > 1) { setCandidates(possible); onChange(index, ""); return; }
    onChange(index, possible[0].iso);
  }

  return <div className="rounded-xl border border-slate-200 bg-white p-3">
    <div className="mb-2 flex items-center justify-between gap-2"><span className="text-sm font-bold text-slate-800">{eventLabels[event.event_type]}</span>{isBreak ? <button type="button" disabled={disabled} aria-label={`Quitar ${eventLabels[event.event_type]}`} onClick={() => onRemove(index)} className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-rose-700 disabled:opacity-50"><Trash2 size={14} />Quitar</button> : <span className="text-[11px] text-slate-500">Fecha y hora laboral</span>}</div>
    <div className="grid grid-cols-2 gap-2"><label className="text-xs font-medium text-slate-600">Fecha<input disabled={disabled} aria-label={`Fecha de ${eventLabels[event.event_type]}`} type="date" value={date} onChange={(change) => update("date", change.target.value)} className={field} /></label><label className="text-xs font-medium text-slate-600">Hora<input disabled={disabled} aria-label={`Hora de ${eventLabels[event.event_type]}`} type="time" step="60" value={time} onChange={(change) => update("time", change.target.value)} className={field} /></label></div>
    {event.event_type === "break_start" ? <label className="mt-3 flex min-h-10 items-center gap-2 text-xs font-medium text-slate-700"><input type="checkbox" checked={event.counts_as_work ?? false} disabled={disabled} onChange={(change) => onCountsAsWork(index, change.target.checked)} className="h-4 w-4 accent-blue-800" />Este descanso cuenta como tiempo trabajado</label> : null}
    {showClockOutDateWarning ? <p role="status" className="mt-2 text-xs leading-5 text-amber-900">La fecha anterior extiende la jornada a más de 24 horas. La fecha sugerida se calcula desde la entrada y la hora de salida; revísala. Puedes cambiarla si la jornada realmente continuó otro día.</p> : null}
    {error ? <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p> : null}
    {candidates.length > 1 ? <label className="mt-2 block text-xs font-medium text-amber-900">La hora se repite por el cambio horario<select aria-label={`Elegir ocurrencia de ${eventLabels[event.event_type]}`} value="" onChange={(change) => { const candidate = candidates.find((item) => item.iso === change.target.value); if (candidate) { setCandidates([]); onChange(index, candidate.iso); } }} className={field}><option value="">Elige la hora correspondiente</option>{candidates.map((candidate) => <option key={candidate.iso} value={candidate.iso}>{laborOffsetLabel(candidate.offsetMinutes)}</option>)}</select></label> : null}
  </div>;
}

type AttendanceCorrectionEventsEditorProps = {
  events: CorrectionEvent[];
  onChange: (events: CorrectionEvent[]) => void;
  idPrefix: string;
  timeZone: string;
  workDate: string;
  scenario: CorrectionScenario;
  onScenarioChange: (scenario: CorrectionScenario) => void;
  originalEvents?: Array<{ event_type: string; occurred_at: string }>;
  originalBreaks?: Array<{ started_at: string; ended_at: string | null; counts_as_work?: boolean; is_incomplete?: boolean }>;
  previousWorkMinutes?: number | null;
  previousPresenceMinutes?: number | null;
  previousUnconfirmed?: boolean;
  scheduledMinutes?: number | null;
  disabled?: boolean;
  allowNoRecord?: boolean;
  showScenario?: boolean;
  resetKey?: string;
  scheduleReferenceUrl?: string;
  scheduleReferenceData?: CorrectionScheduleReference | null;
  enablePreparationModes?: boolean;
};

export function AttendanceCorrectionEventsEditor(props: AttendanceCorrectionEventsEditorProps) {
  const editableEvents = props.events.length ? props.events : prepareCorrectionScenarioEvents([], props.scenario);
  return <CorrectionEventsEditorContent key={`${props.resetKey ?? ""}:${props.scenario}`} {...props} events={editableEvents} onChange={(events) => props.onChange(orderCorrectionEvents(events))} />;
}

function CorrectionEventsEditorContent({
  events, onChange, idPrefix, timeZone, workDate, scenario, onScenarioChange, originalEvents = [], originalBreaks = [],
  previousWorkMinutes = null, previousPresenceMinutes = null, previousUnconfirmed = false, scheduledMinutes = null, disabled = false,
  allowNoRecord = true, showScenario = true, resetKey = "", scheduleReferenceUrl = "", scheduleReferenceData, enablePreparationModes = false,
}: AttendanceCorrectionEventsEditorProps) {
  const [preparationMode, setPreparationMode] = useState<CorrectionPreparationMode>("custom");
  const [scheduleResult, setScheduleResult] = useState<{ url: string; reference: CorrectionScheduleReference | null; error: string }>({ url: "", reference: null, error: "" });
  const [workedHours, setWorkedHours] = useState("");
  const [workedMinutes, setWorkedMinutes] = useState("0");
  const [outDate, setOutDate] = useState("");
  const [outTime, setOutTime] = useState("");
  const [calculatedCandidates, setCalculatedCandidates] = useState<LocalDateTimeCandidate[]>([]);
  const [timeEditorRevision, setTimeEditorRevision] = useState(0);
  const [previewError, setPreviewError] = useState("");
  useEffect(() => {
    if (scheduleReferenceData !== undefined || !scheduleReferenceUrl) return;
    const controller = new AbortController();
    void fetch(scheduleReferenceUrl, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const body = await response.json() as { scheduleReference?: CorrectionScheduleReference | null; error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "No fue posible consultar el horario histórico.");
      if (!controller.signal.aborted) setScheduleResult({ url: scheduleReferenceUrl, reference: body.scheduleReference ?? null, error: "" });
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setScheduleResult({ url: scheduleReferenceUrl, reference: null, error: cause instanceof Error ? cause.message : "No fue posible consultar el horario histórico." });
    });
    return () => controller.abort();
  }, [scheduleReferenceData, scheduleReferenceUrl]);
  const scheduleReference = scheduleReferenceData !== undefined ? scheduleReferenceData : scheduleResult.url === scheduleReferenceUrl ? scheduleResult.reference : null;
  const scheduleError = scheduleReferenceData === undefined && scheduleResult.url === scheduleReferenceUrl ? scheduleResult.error : "";
  const scheduleLoading = scheduleReferenceData === undefined && Boolean(scheduleReferenceUrl) && scheduleResult.url !== scheduleReferenceUrl;
  const breakMinutesTotal = useMemo(() => correctionBreakMinutes(events), [events]);
  const proposedBreakDurationMinutes = useMemo(() => correctionProposedBreakMinutes(events), [events]);
  const clockInIndex = events.findIndex((event) => event.event_type === "clock_in");
  const clockOutIndex = events.findIndex((event) => event.event_type === "clock_out");
  const clockIn = clockInIndex >= 0 ? events[clockInIndex] : null;
  const clockOut = clockOutIndex >= 0 ? events[clockOutIndex] : null;
  const hasValidClockIn = Boolean(clockIn?.occurred_at && Number.isFinite(Date.parse(clockIn.occurred_at)));
  const hasValidClockOut = Boolean(clockOut?.occurred_at && Number.isFinite(Date.parse(clockOut.occurred_at)));
  const originalClockIn = originalEvents.find((event) => event.event_type === "clock_in");
  const originalClockOut = originalEvents.find((event) => event.event_type === "clock_out");
  const originalBreakMinutes = correctionTotalBreakMinutes(originalBreaks);
  const clockInInstant = clockIn?.occurred_at ? Date.parse(clockIn.occurred_at) : Number.NaN;
  const clockOutInstant = clockOut?.occurred_at ? Date.parse(clockOut.occurred_at) : Number.NaN;
  const clockPairTimed = Number.isFinite(clockInInstant) && Number.isFinite(clockOutInstant);
  const invalidOrder = clockPairTimed && clockOutInstant <= clockInInstant;
  const validClockPair = clockPairTimed && !invalidOrder;
  const proposedWorkMinutes = validClockPair ? correctionEffectiveMinutes(events) : null;
  const fullyTimed = events.length > 0 && events.every((event) => event.occurred_at && !Number.isNaN(Date.parse(event.occurred_at)));
  const chronologyInvalid = fullyTimed && events.some((event, index) => index > 0 && Date.parse(event.occurred_at) <= Date.parse(events[index - 1].occurred_at));
  const incompleteBreaks = events.filter((event) => event.event_type === "break_start").length !== events.filter((event) => event.event_type === "break_end").length;
  const longShift = proposedWorkMinutes !== null && proposedWorkMinutes > 16 * 60;
  const scheduleDifference = proposedWorkMinutes !== null && scheduledMinutes !== null ? proposedWorkMinutes - scheduledMinutes : null;
  const laborBreakMinutes = proposedBreakDurationMinutes - breakMinutesTotal;

  function changeScenario(next: CorrectionScenario) {
    onScenarioChange(next);
    onChange(prepareCorrectionScenarioEvents(events, next));
    setPreviewError("");
  }

  function useUsualSchedule() {
    if (!scheduleReference) return;
    const referenceEvents = correctionScheduleEvents(scheduleReference, workDate, timeZone);
    if (!referenceEvents) { setPreviewError("El horario asignado no puede convertirse a una hora única para esta fecha y zona laboral. Completa el horario manualmente."); return; }
    if (!window.confirm("Usar el horario histórico solo preparará esta propuesta. No crea asistencia ni registros originales. Se conservarán los movimientos válidos que ya recuerdas.")) return;
    onChange(mergeCorrectionScheduleReference(events, referenceEvents));
    setTimeEditorRevision((revision) => revision + 1);
    setCalculatedCandidates([]); setOutDate(""); setOutTime("");
    setPreviewError("");
  }

  const activePreparationMode = enablePreparationModes ? preparationMode : "custom";
  function updateEvents(nextEvents: CorrectionEvent[], hours = workedHours, minutes = workedMinutes) {
    const ordered = orderCorrectionEvents(nextEvents);
    onChange(ordered);
    if (activePreparationMode !== "worked_hours" || !hours || !Number.isFinite(Number(hours))) return;
    const entry = ordered.find((event) => event.event_type === "clock_in")?.occurred_at;
    if (!entry || !Number.isFinite(Date.parse(entry))) return;
    const breaks = ordered.filter((event) => event.event_type === "break_start" || event.event_type === "break_end");
    if (breaks.some((event) => !event.occurred_at || !Number.isFinite(Date.parse(event.occurred_at)))
      || ordered.filter((event) => event.event_type === "break_start").length !== ordered.filter((event) => event.event_type === "break_end").length) return;
    const durationHours = Number(hours); const durationMinutes = Number(minutes);
    if (!Number.isInteger(durationHours) || durationHours < 0 || !Number.isInteger(durationMinutes) || durationMinutes < 0 || durationMinutes > 59) return;
    const output = calculateCorrectionClockOut(entry, durationHours * 60 + durationMinutes, correctionBreakMinutes(ordered), timeZone);
    if (!output) { setPreviewError("Revisa la entrada y el tiempo trabajado."); return; }
    setOutDate(output.date); setOutTime(output.time);
    if (output.candidates.length !== 1) {
      setCalculatedCandidates(output.candidates);
      setPreviewError(output.candidates.length ? "La hora se repite por un cambio horario. Elige la ocurrencia correspondiente." : "La hora calculada no existe por un cambio horario; ajusta el tiempo trabajado.");
      return;
    }
    const candidate = output.candidates[0];
    setCalculatedCandidates([]); setPreviewError("");
    if (ordered.find((event) => event.event_type === "clock_out")?.occurred_at === candidate.iso) return;
    onChange(orderCorrectionEvents(ordered.map((event) => event.event_type === "clock_out" ? { ...event, occurred_at: candidate.iso } : event)));
    setTimeEditorRevision((revision) => revision + 1);
  }
  const visibleEvents = !enablePreparationModes || activePreparationMode === "custom" ? events : activePreparationMode === "worked_hours"
    ? events.filter((event) => (event.event_type === "clock_in" && !hasValidClockIn) || event.event_type === "break_start" || event.event_type === "break_end")
    : [];
  const modeOptions: Array<[CorrectionPreparationMode, string, string]> = [
    ["usual_schedule", "Jornada habitual", "Preparar con el horario asignado"],
    ["worked_hours", "Por horas trabajadas", "Calcular la hora de salida"],
    ["custom", "Horario personalizado", "Capturar fechas y horas"],
  ];

  const localLabel = (value?: string) => value ? new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(value)) : "Sin registro";
  return <fieldset className="space-y-4">
    <legend className="text-sm font-bold text-slate-900">Cuéntanos qué ocurrió</legend>
    {showScenario ? <label className="block text-sm font-semibold text-slate-800">Tipo de situación<select aria-label="Tipo de corrección" value={scenario} onChange={(event) => changeScenario(event.target.value as CorrectionScenario)} className={field}>{Object.entries(scenarioLabels).filter(([value]) => (allowNoRecord || value !== "no_recorded_day") && value !== "forgot_both_movements").map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label> : <p className="text-sm font-bold text-slate-800">{scenarioLabels[scenario]}</p>}
    <p className="text-xs leading-5 text-slate-600">Las fechas y horas se interpretan en la zona laboral de esta jornada ({timeZone}). No se utiliza la zona del teléfono ni se completa el horario programado automáticamente.</p>
    {scenario === "no_recorded_day" ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Esta jornada no tiene registros QR originales. La propuesta se identificará como declaración y requerirá acuerdo expreso de ambas partes; no fabricará evidencia.</p> : null}
    {!hasValidClockIn || !hasValidClockOut ? <p role="status" className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">Por completar: {[!hasValidClockIn ? "entrada" : "", !hasValidClockOut ? "salida" : ""].filter(Boolean).join(" y ")}.</p> : null}
    {enablePreparationModes ? <section aria-label="Modalidad para preparar la propuesta" className="space-y-2">
      <p className="text-sm font-bold text-slate-900">¿Cómo quieres preparar los horarios?</p>
      <div className="grid gap-2 sm:grid-cols-3">{modeOptions.map(([value, title, description]) => <button key={value} type="button" aria-pressed={preparationMode === value} onClick={() => { const next = switchCorrectionPreparationMode(events, value); setPreparationMode(next.mode); onChange(next.events); setPreviewError(""); setCalculatedCandidates([]); setOutDate(""); setOutTime(""); }} className={`min-h-16 rounded-xl border p-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${preparationMode === value ? "border-blue-800 bg-blue-50 ring-1 ring-blue-800" : "border-slate-200 bg-white hover:bg-slate-50"}`}><span className="block text-xs font-bold text-slate-900">{title}</span><span className="mt-1 block text-[11px] text-slate-600">{description}</span></button>)}</div>
    </section> : null}
    {enablePreparationModes && activePreparationMode === "usual_schedule" ? <section className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 sm:p-4">
      <h3 className="text-sm font-bold text-slate-900">Horario de referencia</h3>
      {scheduleLoading ? <p role="status" className="mt-2 text-xs text-slate-600">Consultando asignación histórica…</p> : null}
      {scheduleError ? <p role="alert" className="mt-2 text-xs text-rose-700">{scheduleError}</p> : null}
      {!scheduleLoading && !scheduleError && !scheduleReference ? <p className="mt-2 text-xs text-slate-700">No hay un horario histórico asignado para esta fecha. Puedes usar otra modalidad.</p> : null}
      {scheduleReference && !scheduleReference.workday ? <p className="mt-2 text-xs text-slate-700">{scheduleReference.label}: {scheduleReference.unavailableReason === "rest_day" ? "esta fecha es un día de descanso." : "la asignación no conserva horas fijas para esta fecha."} El horario no se puede usar para proponer movimientos.</p> : null}
      {scheduleReference?.workday ? <><p className="mt-2 text-xs text-slate-700">{scheduleReference.label} · {scheduleReference.start}–{scheduleReference.end} · {scheduleReference.scheduledMinutes ?? "—"} min programados</p>{scheduleReference.breaks.length ? <ul className="mt-2 space-y-1 text-xs text-slate-700">{scheduleReference.breaks.map((item, index) => <li key={`${item.name}-${index}`}>{item.name}: {item.start}–{item.end} · {item.countsAsWork ? "cuenta como tiempo trabajado" : "no laborado"}</li>)}</ul> : <p className="mt-2 text-xs text-slate-600">Sin descansos programados.</p>}<button type="button" disabled={disabled || scheduleLoading} onClick={useUsualSchedule} className="mt-3 min-h-11 rounded-xl bg-blue-900 px-4 text-sm font-semibold text-white disabled:opacity-50">Usar como referencia</button><p className="mt-2 text-[11px] leading-5 text-slate-600">Este horario es solo una referencia; no es evidencia de asistencia. Antes de cargarlo, pediremos tu confirmación y conservaremos los movimientos válidos ya capturados.</p></> : null}
    </section> : null}
    {enablePreparationModes && activePreparationMode === "usual_schedule" && previewError ? <p role="alert" className="text-xs text-rose-700">{previewError}</p> : null}
    {activePreparationMode === "worked_hours" || activePreparationMode === "custom" || !enablePreparationModes ? <div className="grid gap-3 sm:grid-cols-2">
      {visibleEvents.map((event) => { const index = events.indexOf(event); return <CorrectionEventTimeFields key={`${idPrefix}-${resetKey}-${timeEditorRevision}-${index}-${event.event_type}`} event={event} index={index} timeZone={timeZone} workDate={workDate} clockInAt={clockIn?.occurred_at} disabled={disabled} onChange={(changedIndex, occurred_at) => updateEvents(events.map((item, itemIndex) => itemIndex === changedIndex ? { ...item, occurred_at } : item))} onCountsAsWork={(changedIndex, countsAsWork) => updateEvents(events.map((item, itemIndex) => itemIndex === changedIndex || (item.event_type === "break_end" && itemIndex > changedIndex && events.slice(changedIndex + 1, itemIndex).every((between) => between.event_type !== "break_start")) ? { ...item, counts_as_work: countsAsWork } : item))} onRemove={(removedIndex) => updateEvents(events.filter((_, itemIndex) => itemIndex !== removedIndex))} />; })}
    </div> : null}
    {activePreparationMode === "worked_hours" || !enablePreparationModes ? <div className="rounded-xl border border-blue-100 bg-blue-50/40 p-3 sm:p-4">
      <h3 className="text-sm font-bold text-slate-900">Calcular por tiempo trabajado</h3><p className="mt-1 text-xs text-slate-600">Indica cuánto tiempo trabajaste. La salida se actualiza automáticamente y suma los descansos no laborados.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-3"><label className="text-xs font-semibold text-slate-700">Horas trabajadas<input disabled={disabled} aria-label="Horas trabajadas propuestas" type="number" min="0" value={workedHours} onChange={(event) => { setWorkedHours(event.target.value); updateEvents(events, event.target.value, workedMinutes); }} className={field} placeholder="10" /></label><label className="text-xs font-semibold text-slate-700">Minutos trabajados<input disabled={disabled} aria-label="Minutos trabajados propuestos" type="number" min="0" max="59" value={workedMinutes} onChange={(event) => { setWorkedMinutes(event.target.value); updateEvents(events, workedHours, event.target.value); }} className={field} /></label><p className="self-end rounded-xl border border-slate-200 bg-white px-3 py-3 text-xs text-slate-700">Descansos no laborados · <strong>{durationLabel(breakMinutesTotal)}</strong></p></div>
      {workedHours === "" ? <p role="status" className="mt-2 text-xs text-slate-600">{clockIn?.occurred_at ? "Indica las horas trabajadas para calcular la salida." : "Completa la entrada y el tiempo trabajado para calcular la salida."}</p> : null}{outDate && outTime ? <p className="mt-2 text-sm font-semibold text-slate-800">Salida calculada: {new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${outDate}T12:00:00Z`))} · {outTime}</p> : null}{calculatedCandidates.length > 1 ? <label className="mt-2 block text-xs font-semibold text-amber-950">Elige la ocurrencia de la hora<select aria-label="Elegir ocurrencia de la salida calculada" value="" onChange={(change) => { const candidate = calculatedCandidates.find((item) => item.iso === change.target.value); if (!candidate) return; onChange(clockOutIndex >= 0 ? events.map((item, index) => index === clockOutIndex ? { ...item, occurred_at: candidate.iso } : item) : orderCorrectionEvents([...events, { event_type: "clock_out", occurred_at: candidate.iso }])); setCalculatedCandidates([]); setTimeEditorRevision((revision) => revision + 1); }} className={field}><option value="">Selecciona zona de ocurrencia</option>{calculatedCandidates.map((candidate) => <option key={candidate.iso} value={candidate.iso}>{laborOffsetLabel(candidate.offsetMinutes)}</option>)}</select></label> : null}{previewError ? <p role="alert" className="mt-2 text-xs text-rose-700">{previewError}</p> : null}
    </div> : null}
    {!enablePreparationModes || activePreparationMode === "custom" || activePreparationMode === "worked_hours" ? <button type="button" disabled={disabled} onClick={() => updateEvents([...events, { event_type: "break_start", occurred_at: "", counts_as_work: false }, { event_type: "break_end", occurred_at: "", counts_as_work: false }])} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 disabled:opacity-50"><Plus size={16} />Agregar descanso</button> : null}
    <section aria-label="Vista previa de la propuesta" className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4">
      <h3 className="text-sm font-bold text-slate-900">Vista previa</h3>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
        <div><dt className="text-slate-500">Entrada original</dt><dd className="mt-1 font-semibold text-slate-700">{localLabel(originalClockIn?.occurred_at)}</dd></div><div><dt className="text-slate-500">Salida original</dt><dd className="mt-1 font-semibold text-slate-700">{originalClockOut ? localLabel(originalClockOut.occurred_at) : "Sin salida registrada"}</dd></div><div><dt className="text-slate-500">Descansos originales</dt><dd className="mt-1 font-semibold text-slate-700">{originalBreakMinutes ? durationLabel(originalBreakMinutes) : "Sin descansos registrados"}</dd></div>
        <div><dt className="text-slate-500">Entrada propuesta</dt><dd className="mt-1 font-semibold text-slate-900">{localLabel(clockIn?.occurred_at)}</dd></div><div><dt className="text-slate-500">Salida propuesta</dt><dd className="mt-1 font-semibold text-slate-900">{clockOut?.occurred_at ? localLabel(clockOut.occurred_at) : "Pendiente"}</dd></div><div><dt className="text-slate-500">Descansos propuestos</dt><dd className="mt-1 font-semibold text-slate-900">{durationLabel(proposedBreakDurationMinutes)}{breakMinutesTotal !== proposedBreakDurationMinutes ? ` · ${durationLabel(breakMinutesTotal)} no laborados` : ""}</dd></div>
        <div><dt className="text-slate-500">Descansos laborados / no laborados</dt><dd className="mt-1 font-semibold text-slate-900">{durationLabel(laborBreakMinutes)} / {durationLabel(breakMinutesTotal)}</dd></div><div><dt className="text-slate-500">Horas trabajadas resultantes</dt><dd className="mt-1 font-semibold text-slate-900">{validClockPair ? durationLabel(proposedWorkMinutes!) : "No disponible: revisa entrada y salida"}</dd></div><div><dt className="text-slate-500">Duración anterior</dt><dd className="mt-1 font-semibold text-slate-700">{previousWorkMinutes !== null ? `${durationLabel(previousWorkMinutes)}${previousUnconfirmed ? " · no confirmada" : ""}` : previousPresenceMinutes !== null ? `${durationLabel(previousPresenceMinutes)} de presencia · no confirmada` : "No disponible"}</dd></div><div><dt className="text-slate-500">Diferencia del horario asignado</dt><dd className="mt-1 font-semibold text-slate-700">{scheduleDifference === null ? "No disponible" : `${scheduleDifference >= 0 ? "+" : "−"}${durationLabel(Math.abs(scheduleDifference))}`}</dd></div>
      </dl>
      {longShift ? <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">La duración supera 16 horas. Revisa la fecha del día siguiente y la duración; no se rechaza automáticamente.</p> : null}
      {invalidOrder ? <p role="alert" className="mt-2 text-xs text-rose-700">La salida debe ocurrir después de la entrada. Para un turno nocturno, elige la fecha del día siguiente.</p> : null}
      {chronologyInvalid ? <p role="alert" className="mt-2 text-xs text-rose-700">El orden de fechas y horas de los movimientos no es válido. Revisa los descansos y el turno nocturno.</p> : null}
      {incompleteBreaks ? <p role="status" className="mt-2 text-xs text-amber-900">Hay un descanso sin inicio o fin emparejado; la duración de trabajo no se puede confirmar.</p> : null}
    </section>
    <details className="rounded-xl border border-slate-200 bg-white p-3"><summary className="cursor-pointer text-sm font-semibold text-slate-700">Ver evidencia original detallada</summary>{originalEvents.length || originalBreaks.length ? <><ol className="mt-3 space-y-2">{originalEvents.map((event, index) => <li key={`${event.event_type}-${event.occurred_at}-${index}`} className="text-xs text-slate-600">{eventLabels[event.event_type as CorrectionEventType] ?? "Movimiento"} · {localLabel(event.occurred_at)}</li>)}</ol>{originalBreaks.length ? <div className="mt-3 border-t border-slate-100 pt-3"><p className="text-xs font-semibold text-slate-700">Descansos originales</p><ol className="mt-2 space-y-2">{originalBreaks.map((item, index) => <li key={`${item.started_at}-${index}`} className="text-xs text-slate-600">{localLabel(item.started_at)}–{item.ended_at ? localLabel(item.ended_at) : "fin no registrado"}{item.is_incomplete ? " · incompleto" : ""}</li>)}</ol></div> : null}</> : <p className="mt-3 text-xs text-slate-500">No hay movimientos originales conservados. Esta evidencia no se modifica.</p>}</details>
  </fieldset>;
}
