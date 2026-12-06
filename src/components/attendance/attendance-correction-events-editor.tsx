"use client";

import { Plus, Trash2 } from "lucide-react";

export type CorrectionEventType = "clock_in" | "break_start" | "break_end" | "clock_out";
export type CorrectionEvent = { event_type: CorrectionEventType; occurred_at: string };

const eventLabels: Record<CorrectionEventType, string> = {
  clock_in: "Entrada",
  break_start: "Inicio de descanso",
  break_end: "Fin de descanso",
  clock_out: "Salida",
};

export function AttendanceCorrectionEventsEditor({
  events, onChange, idPrefix, disabled = false, maxEvents = 512,
}: {
  events: CorrectionEvent[];
  onChange: (events: CorrectionEvent[]) => void;
  idPrefix: string;
  disabled?: boolean;
  maxEvents?: number;
}) {
  const update = (index: number, patch: Partial<CorrectionEvent>) => onChange(events.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));

  return <fieldset className="space-y-2" disabled={disabled}>
    <legend className="text-xs font-semibold text-slate-800">Movimientos propuestos</legend>
    <p className="text-xs leading-5 text-slate-600">Indica la fecha y hora recordada con zona horaria explícita. No se infiere desde el horario programado.</p>
    {events.map((event, index) => <div key={`${idPrefix}-${index}`} className="grid gap-2 sm:grid-cols-[minmax(10rem,0.7fr)_minmax(0,1.3fr)_auto] sm:items-end">
      <label className="text-xs font-medium text-slate-700">Movimiento<select aria-label={`Tipo de movimiento ${index + 1}`} value={event.event_type} onChange={(change) => update(index, { event_type: change.target.value as CorrectionEventType })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm">{Object.entries(eventLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="text-xs font-medium text-slate-700">Fecha y hora con zona horaria<input aria-label={`Fecha y hora del movimiento ${index + 1}`} type="text" inputMode="text" autoComplete="off" spellCheck={false} maxLength={40} value={event.occurred_at} onChange={(change) => update(index, { occurred_at: change.target.value })} placeholder="2026-12-05T17:30:00-06:00" className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2 font-mono text-xs" /></label>
      <button type="button" disabled={events.length <= 1} aria-label={`Quitar movimiento ${index + 1}`} onClick={() => onChange(events.filter((_, itemIndex) => itemIndex !== index))} className="inline-flex min-h-10 items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-700 disabled:opacity-40"><Trash2 size={14} />Quitar</button>
    </div>)}
    <button type="button" disabled={disabled || events.length >= maxEvents} onClick={() => onChange([...events, { event_type: "clock_out", occurred_at: "" }])} className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-blue-800 disabled:opacity-40"><Plus size={14} />Agregar movimiento</button>
  </fieldset>;
}
