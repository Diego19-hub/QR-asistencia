"use client";

import Link from "next/link";
import { Bell, CheckCheck, ChevronLeft, ChevronRight, LoaderCircle, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { markAttendanceNotificationRead } from "@/lib/attendance/notification-presentation";

type Notification = {
  id: string; company_id: string; adjustment_id: string | null; session_id?: string | null;
  event_type: "request_created" | "request_reviewed" | "dispute_opened" | "dispute_statement_added" | "agreement_accepted" | "agreement_rejected" | "correction_applied" | "proposal_superseded" | "owner_direct_recorded" | "owner_direct_acknowledged";
  created_at: string; read_at: string | null; href: string; title: string; status: string;
  detail?: string | null;
  actionRequired: boolean; responder: string; linkLabel: string;
};
type Payload = { items: Notification[]; page: number; pageSize: number; total: number; pages: number; unreadCount: number; error?: { message?: string } };

const date = (value: string) => new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

export function AttendanceNotificationCenter() {
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [page, setPage] = useState(1);
  const [payload, setPayload] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/attendance/notifications?filter=${filter}&page=${page}&pageSize=20`, { cache: "no-store", signal });
      const body = await response.json() as Payload;
      if (!response.ok) throw new Error(body.error?.message ?? "No fue posible consultar notificaciones.");
      if (!signal?.aborted) setPayload(body);
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      setError(reason instanceof Error ? reason.message : "No fue posible consultar notificaciones.");
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [filter, page]);

  useEffect(() => { const controller = new AbortController(); const timer = window.setTimeout(() => void load(controller.signal), 0); return () => { window.clearTimeout(timer); controller.abort(); }; }, [load]);

  async function markOne(id: string) {
    setUpdating(true); setError("");
    try {
      const response = await fetch(`/api/attendance/notifications/${encodeURIComponent(id)}`, { method: "PATCH" });
      const body = await response.json() as { item?: { id?: unknown; read_at?: unknown } } | null;
      const readAt = body?.item?.read_at;
      if (!response.ok || body?.item?.id !== id || typeof readAt !== "string" || !Number.isFinite(Date.parse(readAt))) {
        throw new Error("No fue posible actualizar el estado de lectura.");
      }
      setPayload((current) => current ? markAttendanceNotificationRead(current, id, readAt) : current);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "No fue posible actualizar la notificación."); }
    finally { setUpdating(false); }
  }

  async function markAll() {
    setUpdating(true); setError("");
    try {
      const response = await fetch("/api/attendance/notifications/read-all", { method: "POST" });
      const body = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "No fue posible marcar las notificaciones.");
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "No fue posible actualizar notificaciones."); }
    finally { setUpdating(false); }
  }

  return <section aria-labelledby="attendance-notifications-title" className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
    <header className="flex flex-col gap-4 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-start gap-3"><span className="grid size-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-900"><Bell size={19} aria-hidden="true" /></span><div><h1 id="attendance-notifications-title" className="text-xl font-bold tracking-tight text-slate-950">Notificaciones</h1><p className="mt-1 text-sm text-slate-600"><strong className="font-semibold text-slate-900">{payload?.unreadCount ?? 0} sin leer</strong> · Solicitudes y actuaciones de asistencia dentro de tu alcance.</p></div></div><div className="flex flex-wrap gap-2"><button type="button" onClick={() => void load()} disabled={loading || updating} aria-label="Actualizar notificaciones" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 disabled:opacity-50"><RefreshCw size={15} aria-hidden="true" />Actualizar</button><button type="button" onClick={() => void markAll()} disabled={updating || !payload?.unreadCount} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-blue-950 px-4 text-sm font-semibold text-white disabled:opacity-50"><CheckCheck size={15} aria-hidden="true" />Marcar todas como leídas</button></div></header>
    <div className="flex gap-2" role="group" aria-label="Filtrar notificaciones">{([ ["all", "Todas"], ["unread", "Sin leer"] ] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => { setFilter(value); setPage(1); }} className={`min-h-10 rounded-lg px-4 text-xs font-semibold ${filter === value ? "bg-blue-700 text-white" : "border border-slate-200 text-slate-700"}`}>{label}</button>)}</div>
    {error ? <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div> : null}
    {loading ? <p role="status" aria-busy="true" className="py-10 text-center text-sm text-slate-500"><LoaderCircle size={17} className="mr-2 inline animate-spin" />Cargando notificaciones…</p> : null}
    {!loading && !error && !payload?.items.length ? <div className="rounded-xl border border-dashed border-slate-300 p-9 text-center text-sm text-slate-500">No hay notificaciones {filter === "unread" ? "sin leer" : "disponibles"} en tu alcance autorizado.</div> : null}
    {!loading && !error && payload?.items.length ? <ol className="divide-y divide-slate-100 rounded-2xl border border-slate-200">{payload.items.map((item) => <li key={item.id} className={`flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5 ${item.read_at ? "bg-white" : "bg-blue-50/40"}`}>
      <div className="flex min-w-0 gap-3"><span aria-hidden="true" className={`mt-1.5 size-2.5 shrink-0 rounded-full ${item.read_at ? "bg-slate-300" : "bg-blue-800"}`} /><span className="sr-only">{item.read_at ? "Notificación leída" : "Notificación sin leer"}</span><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold leading-5 text-slate-950">{item.title}</p><span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${item.actionRequired ? "border-amber-300 bg-amber-50 text-amber-950" : "border-slate-200 bg-slate-100 text-slate-800"}`}>{item.actionRequired ? "Requiere acción" : "Informativa"}</span></div><p className="mt-1 text-sm font-medium text-slate-800">{item.status} · {item.responder}</p>{item.detail ? <p className="mt-1 text-sm text-slate-700">{item.detail}</p> : null}<time className="mt-1 block text-xs text-slate-600" dateTime={item.created_at}>{date(item.created_at)}</time></div></div>
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0"><Link href={item.href} onClick={() => { if (!item.read_at) void markOne(item.id); }} className={`inline-flex min-h-11 flex-1 items-center justify-center rounded-xl px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 sm:flex-none ${item.actionRequired ? "bg-blue-950 text-white hover:bg-blue-900" : "border border-slate-300 bg-white text-blue-950 hover:bg-blue-50"}`}>{item.linkLabel}</Link>{!item.read_at ? <button type="button" disabled={updating} onClick={() => void markOne(item.id)} className="min-h-11 rounded-xl px-3 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50">Marcar leída</button> : <span className="px-3 text-xs text-slate-600">Leída</span>}</div>
    </li>)}</ol> : null}
    {payload && payload.pages > 1 ? <nav aria-label="Paginación de notificaciones" className="flex items-center justify-between"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs disabled:opacity-40"><ChevronLeft size={14} />Anterior</button><span aria-live="polite" className="text-xs text-slate-500">Página {page} de {payload.pages} · {payload.total} notificaciones</span><button type="button" disabled={page >= payload.pages || loading} onClick={() => setPage((value) => value + 1)} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs disabled:opacity-40">Siguiente<ChevronRight size={14} /></button></nav> : null}
    <p className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-sm leading-5 text-blue-950">Marcar como leída solo actualiza tu bandeja. No expresa aceptación, consentimiento ni modifica asistencia o disputas.</p>
  </section>;
}

export function UnreadNotificationCount() {
  const [count, setCount] = useState(0);
  useEffect(() => { const controller = new AbortController(); void fetch("/api/attendance/notifications?pageSize=1", { cache: "no-store", signal: controller.signal }).then((response) => response.ok ? response.json() as Promise<Payload> : null).then((body) => { if (body && !controller.signal.aborted) setCount(body.unreadCount); }).catch(() => {}); return () => controller.abort(); }, []);
  return <>{count > 0 ? <span aria-label={`${count} notificaciones sin leer`} className="ml-auto rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-900">{count > 99 ? "99+" : count}</span> : null}</>;
}
