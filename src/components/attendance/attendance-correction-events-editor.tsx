"use client";

import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { calculateCorrectionClockOut, correctionBreakMinutes, correctionProposedBreakMinutes, correctionTotalBreakMinutes, laborOffsetLabel, localDateTimeCandidates, localDateTimeParts, orderCorrectionEvents } from "@/lib/attendance/correction-local-time";

export type CorrectionEventType = "clock_in" | "break_start" | "break_end" | "clock_out";
export type CorrectionEvent = { event_type: CorrectionEventType; occurred_at: string; counts_as_work?: boolean };
export type CorrectionScenario = "forgot_clock_out" | "forgot_clock_in" | "correct_clock_in_out" | "no_recorded_day";

const scenarioLabels: Record<CorrectionScenario, string> = {
  forgot_clock_out: "Olvidó registrar su salida",
  forgot_clock_in: "Olvidó registrar su entrada",
  correct_clock_in_out: "Corregir entrada y salida",
  no_recorded_day: "No registró su jornada",
};
const eventLabels: Record<CorrectionEventType, string> = { clock_in: "Entrada", break_start: "Inicio del descanso", break_end: "Fin del descanso", clock_out: "Salida" };
const field = "mt-1 h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900 shadow-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100";
const durationLabel = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
function ensureScenarioEvents(events: CorrectionEvent[], scenario: CorrectionScenario): CorrectionEvent[] {
  if (scenario === "no_recorded_day") return [{ event_type: "clock_in", occurred_at: "" }, { event_type: "clock_out", occurred_at: "" }];
  const result = [...events];
  if (!result.some((event) => event.event_type === "clock_in")) result.unshift({ event_type: "clock_in", occurred_at: "" });
  if (!result.some((event) => event.event_type === "clock_out")) result.push({ event_type: "clock_out", occurred_at: "" });
  if (scenario === "forgot_clock_in") return result.map((event) => event.event_type === "clock_in" ? { ...event, occurred_at: "" } : event);
  if (scenario === "forgot_clock_out") return result.map((event) => event.event_type === "clock_out" ? { ...event, occurred_at: "" } : event);
  return result;
}

function CorrectionEventTimeFields({ event, index, timeZone, workDate, disabled, onChange, onRemove }: {
  event: CorrectionEvent; index: number; timeZone: string; workDate: string; disabled: boolean;
  onChange: (index: number, occurredAt: string) => void; onRemove: (index: number) => void;
}) {
  const initial = (() => {
    if (!event.occurred_at || Number.isNaN(Date.parse(event.occurred_at))) return { date: workDate, time: "" };
    try { return localDateTimeParts(event.occurred_at, timeZone); }
    catch { return { date: workDate, time: "" }; }
  })();
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [error, setError] = useState("");
  const [candidates, setCandidates] = useState<Array<{ iso: string; offsetMinutes: number }>>([]);
  const isBreak = event.event_type === "break_start" || event.event_type === "break_end";

  function update(fieldName: "date" | "time", value: string) {
    const nextDate = fieldName === "date" ? value : date;
    const nextTime = fieldName === "time" ? value : time;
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
};

export function AttendanceCorrectionEventsEditor(props: AttendanceCorrectionEventsEditorProps) {
  return <CorrectionEventsEditorContent key={`${props.resetKey ?? ""}:${props.scenario}`} {...props} onChange={(events) => props.onChange(orderCorrectionEvents(events))} />;
}

function CorrectionEventsEditorContent({
  events, onChange, idPrefix, timeZone, workDate, scenario, onScenarioChange, originalEvents = [], originalBreaks = [],
  previousWorkMinutes = null, previousPresenceMinutes = null, previousUnconfirmed = false, scheduledMinutes = null, disabled = false,
  allowNoRecord = true, showScenario = true, resetKey = "",
}: AttendanceCorrectionEventsEditorProps) {
  const [workedHours, setWorkedHours] = useState("");
  const [workedMinutes, setWorkedMinutes] = useState("0");
  const [outDate, setOutDate] = useState("");
  const [outTime, setOutTime] = useState("");
  const [timeEditorRevision, setTimeEditorRevision] = useState(0);
  const [previewError, setPreviewError] = useState("");
  const breakMinutesTotal = useMemo(() => correctionBreakMinutes(events), [events]);
  const proposedBreakDurationMinutes = useMemo(() => correctionProposedBreakMinutes(events), [events]);
  const clockInIndex = events.findIndex((event) => event.event_type === "clock_in");
  const clockOutIndex = events.findIndex((event) => event.event_type === "clock_out");
  const clockIn = clockInIndex >= 0 ? events[clockInIndex] : null;
  const clockOut = clockOutIndex >= 0 ? events[clockOutIndex] : null;
  const originalClockIn = originalEvents.find((event) => event.event_type === "clock_in");
  const originalClockOut = originalEvents.find((event) => event.event_type === "clock_out");
  const originalBreakMinutes = correctionTotalBreakMinutes(originalBreaks);
  const invalidOrder = Boolean(clockIn?.occurred_at && clockOut?.occurred_at && Date.parse(clockOut.occurred_at) <= Date.parse(clockIn.occurred_at));
  const validClockPair = Boolean(clockIn?.occurred_at && clockOut?.occurred_at && !invalidOrder);
  const proposedWorkMinutes = validClockPair ? Math.max(0, Math.round((Date.parse(clockOut!.occurred_at) - Date.parse(clockIn!.occurred_at)) / 60_000) - breakMinutesTotal) : null;
  const fullyTimed = events.length > 0 && events.every((event) => event.occurred_at && !Number.isNaN(Date.parse(event.occurred_at)));
  const chronologyInvalid = fullyTimed && events.some((event, index) => index > 0 && Date.parse(event.occurred_at) <= Date.parse(events[index - 1].occurred_at));
  const incompleteBreaks = events.filter((event) => event.event_type === "break_start").length !== events.filter((event) => event.event_type === "break_end").length;
  const longShift = proposedWorkMinutes !== null && proposedWorkMinutes > 16 * 60;
  const scheduleDifference = proposedWorkMinutes !== null && scheduledMinutes !== null ? proposedWorkMinutes - scheduledMinutes : null;

  function changeScenario(next: CorrectionScenario) {
    onScenarioChange(next);
    onChange(ensureScenarioEvents(events, next));
    setPreviewError("");
  }

  function calculateClockOut() {
    setPreviewError("");
    if (!clockIn?.occurred_at) { setPreviewError("Completa la entrada propuesta antes de calcular la salida."); return; }
    const hours = Number(workedHours); const minutes = Number(workedMinutes);
    if (!Number.isInteger(hours) || hours < 0 || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) {
      setPreviewError("Completa una duración válida para calcular la salida."); return;
    }
    const output = calculateCorrectionClockOut(clockIn.occurred_at, hours * 60 + minutes, breakMinutesTotal, timeZone);
    if (!output) { setPreviewError("La entrada o la duración no se pueden interpretar en la zona laboral."); return; }
    setOutDate(output.date); setOutTime(output.time);
    const candidates = output.candidates;
    if (candidates.length === 1 && clockOutIndex >= 0) {
      onChange(events.map((item, index) => index === clockOutIndex ? { ...item, occurred_at: candidates[0].iso } : item));
      setTimeEditorRevision((revision) => revision + 1);
    }
    else if (candidates.length > 1) setPreviewError("La salida coincide con un cambio de horario. Elige la ocurrencia en el campo de salida.");
    else setPreviewError("La salida calculada cae en una hora local inexistente; ajusta la duración o edítala manualmente.");
  }

  const localLabel = (value?: string) => value ? new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(value)) : "Sin registro";
  return <fieldset className="space-y-4">
    <legend className="text-sm font-bold text-slate-900">Cuéntanos qué ocurrió</legend>
    {showScenario ? <label className="block text-sm font-semibold text-slate-800">Tipo de situación<select aria-label="Tipo de corrección" value={scenario} onChange={(event) => changeScenario(event.target.value as CorrectionScenario)} className={field}>{Object.entries(scenarioLabels).filter(([value]) => allowNoRecord || value !== "no_recorded_day").map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label> : <p className="text-sm font-bold text-slate-800">{scenarioLabels[scenario]}</p>}
    <p className="text-xs leading-5 text-slate-600">Las fechas y horas se interpretan en la zona laboral de esta jornada ({timeZone}). No se utiliza la zona del teléfono ni se completa el horario programado automáticamente.</p>
    {scenario === "no_recorded_day" ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">Esta jornada no tiene registros QR originales. La propuesta se identificará como declaración y requerirá acuerdo expreso de ambas partes; no fabricará evidencia.</p> : null}
    <div className="grid gap-3 sm:grid-cols-2">
      {events.map((event, index) => <CorrectionEventTimeFields key={`${idPrefix}-${resetKey}-${timeEditorRevision}-${index}-${event.event_type}`} event={event} index={index} timeZone={timeZone} workDate={workDate} disabled={disabled} onChange={(changedIndex, occurred_at) => onChange(events.map((item, itemIndex) => itemIndex === changedIndex ? { ...item, occurred_at } : item))} onRemove={(removedIndex) => onChange(events.filter((_, itemIndex) => itemIndex !== removedIndex))} />)}
    </div>
    <div className="rounded-xl border border-blue-100 bg-blue-50/40 p-3 sm:p-4">
      <h3 className="text-sm font-bold text-slate-900">Calcular salida por horas trabajadas</h3><p className="mt-1 text-xs text-slate-600">Es una ayuda para preparar la propuesta. No confirma ni crea un registro original. También puedes escribir la fecha y hora de salida directamente.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-3"><label className="text-xs font-semibold text-slate-700">Horas trabajadas<input disabled={disabled} aria-label="Horas trabajadas propuestas" type="number" min="0" value={workedHours} onChange={(event) => setWorkedHours(event.target.value)} className={field} placeholder="10" /></label><label className="text-xs font-semibold text-slate-700">Minutos trabajados<input disabled={disabled} aria-label="Minutos trabajados propuestos" type="number" min="0" max="59" value={workedMinutes} onChange={(event) => setWorkedMinutes(event.target.value)} className={field} /></label><p className="self-end rounded-xl border border-slate-200 bg-white px-3 py-3 text-xs text-slate-700">Descanso propuesto · <strong>{durationLabel(proposedBreakDurationMinutes)}</strong><span className="mt-1 block text-[11px] font-normal text-slate-500">La salida suma solo los descansos no laborados ({durationLabel(breakMinutesTotal)}); los intervalos originales se conservan una sola vez.</span></p></div>
    <button type="button" disabled={disabled} onClick={calculateClockOut} className="mt-3 min-h-11 rounded-xl border border-blue-200 bg-white px-4 text-sm font-semibold text-blue-900 disabled:opacity-50">Calcular hora de salida</button>
      {outDate && outTime ? <p className="mt-2 text-sm font-semibold text-slate-800">Salida propuesta: {new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${outDate}T12:00:00Z`))} · {outTime}</p> : null}
      {previewError ? <p role="alert" className="mt-2 text-xs text-rose-700">{previewError}</p> : null}
    </div>
    <button type="button" disabled={disabled} onClick={() => onChange([...events, { event_type: "break_start", occurred_at: "" }, { event_type: "break_end", occurred_at: "" }])} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 disabled:opacity-50"><Plus size={16} />Agregar descanso</button>
    <section aria-label="Vista previa de la propuesta" className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4">
      <h3 className="text-sm font-bold text-slate-900">Vista previa</h3>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
        <div><dt className="text-slate-500">Entrada original</dt><dd className="mt-1 font-semibold text-slate-700">{localLabel(originalClockIn?.occurred_at)}</dd></div><div><dt className="text-slate-500">Salida original</dt><dd className="mt-1 font-semibold text-slate-700">{originalClockOut ? localLabel(originalClockOut.occurred_at) : "Sin salida registrada"}</dd></div><div><dt className="text-slate-500">Descansos originales</dt><dd className="mt-1 font-semibold text-slate-700">{originalBreakMinutes ? durationLabel(originalBreakMinutes) : "Sin descansos registrados"}</dd></div>
        <div><dt className="text-slate-500">Entrada propuesta</dt><dd className="mt-1 font-semibold text-slate-900">{localLabel(clockIn?.occurred_at)}</dd></div><div><dt className="text-slate-500">Salida propuesta</dt><dd className="mt-1 font-semibold text-slate-900">{clockOut?.occurred_at ? localLabel(clockOut.occurred_at) : "Pendiente"}</dd></div><div><dt className="text-slate-500">Descansos propuestos</dt><dd className="mt-1 font-semibold text-slate-900">{durationLabel(proposedBreakDurationMinutes)}{breakMinutesTotal !== proposedBreakDurationMinutes ? ` · ${durationLabel(breakMinutesTotal)} no laborados` : ""}</dd></div>
        <div><dt className="text-slate-500">Horas trabajadas resultantes</dt><dd className="mt-1 font-semibold text-slate-900">{validClockPair ? durationLabel(proposedWorkMinutes!) : "No disponible: revisa entrada y salida"}</dd></div><div><dt className="text-slate-500">Duración anterior</dt><dd className="mt-1 font-semibold text-slate-700">{previousWorkMinutes !== null ? `${durationLabel(previousWorkMinutes)}${previousUnconfirmed ? " · no confirmada" : ""}` : previousPresenceMinutes !== null ? `${durationLabel(previousPresenceMinutes)} de presencia · no confirmada` : "No disponible"}</dd></div><div><dt className="text-slate-500">Diferencia del horario asignado</dt><dd className="mt-1 font-semibold text-slate-700">{scheduleDifference === null ? "No disponible" : `${scheduleDifference >= 0 ? "+" : "−"}${durationLabel(Math.abs(scheduleDifference))}`}</dd></div>
      </dl>
      {longShift ? <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">La duración supera 16 horas. Revisa la fecha del día siguiente y la duración; no se rechaza automáticamente.</p> : null}
      {invalidOrder ? <p role="alert" className="mt-2 text-xs text-rose-700">La salida debe ocurrir después de la entrada. Para un turno nocturno, elige la fecha del día siguiente.</p> : null}
      {chronologyInvalid ? <p role="alert" className="mt-2 text-xs text-rose-700">El orden de fechas y horas de los movimientos no es válido. Revisa los descansos y el turno nocturno.</p> : null}
      {incompleteBreaks ? <p role="status" className="mt-2 text-xs text-amber-900">Hay un descanso sin inicio o fin emparejado; la duración de trabajo no se puede confirmar.</p> : null}
    </section>
    <details className="rounded-xl border border-slate-200 bg-white p-3"><summary className="cursor-pointer text-sm font-semibold text-slate-700">Ver evidencia original detallada</summary>{originalEvents.length || originalBreaks.length ? <><ol className="mt-3 space-y-2">{originalEvents.map((event, index) => <li key={`${event.event_type}-${event.occurred_at}-${index}`} className="text-xs text-slate-600">{eventLabels[event.event_type as CorrectionEventType] ?? "Movimiento"} · {localLabel(event.occurred_at)}</li>)}</ol>{originalBreaks.length ? <div className="mt-3 border-t border-slate-100 pt-3"><p className="text-xs font-semibold text-slate-700">Descansos originales</p><ol className="mt-2 space-y-2">{originalBreaks.map((item, index) => <li key={`${item.started_at}-${index}`} className="text-xs text-slate-600">{localLabel(item.started_at)}–{item.ended_at ? localLabel(item.ended_at) : "fin no registrado"}{item.is_incomplete ? " · incompleto" : ""}</li>)}</ol></div> : null}</> : <p className="mt-3 text-xs text-slate-500">No hay movimientos originales conservados. Esta evidencia no se modifica.</p>}</details>
  </fieldset>;
}
