"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import QRCode from "qrcode";
import { CircleAlert, QrCode, RefreshCw, ShieldCheck, Smartphone, UserRound, X } from "lucide-react";
import { useAdminContext, type CompanyOption } from "@/components/admin/admin-context";

type Branch = { id: string; name: string };
type Supervisor = { membershipId: string; name: string; email: string; branches: string[] };
type Request = { id: string; supervisorName: string; email: string; branchId: string; branchName: string; label: string; status: string; requestedAt: string };
type Device = { id: string; supervisorName: string; branchName: string; label: string; active: boolean; createdAt: string };
type AutonomousTerminal = { id: string; branchId: string; branchName: string; label: string; active: boolean; createdAt: string; revokedAt: string | null };
type Provisioning = { label: string; branchName: string; qrCanvas: HTMLCanvasElement; expiresAt: number };

const card = "rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_rgba(24,39,75,.035)]";

export function SupervisorManagement({ compact = false }: { compact?: boolean }) {
  const { company } = useAdminContext();
  return <SupervisorManagementByCompany key={company.companyId} company={company} compact={compact} />;
}

function SupervisorManagementByCompany({ company, compact }: { company: CompanyOption; compact: boolean }) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [supervisors, setSupervisors] = useState<Supervisor[]>([]);
  const [requests, setRequests] = useState<Request[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [autonomousTerminals, setAutonomousTerminals] = useState<AutonomousTerminal[]>([]);
  const [terminalLabel, setTerminalLabel] = useState("");
  const [terminalBranchId, setTerminalBranchId] = useState("");
  const [provisioning, setProvisioning] = useState<Provisioning | null>(null);
  const companyIdRef = useRef(company.companyId);
  const provisioningSourceRef = useRef<HTMLCanvasElement | null>(null);
  const provisioningCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const clearProvisioning = useCallback(() => {
    const sourceCanvas = provisioningSourceRef.current;
    if (sourceCanvas) { sourceCanvas.width = 0; sourceCanvas.height = 0; provisioningSourceRef.current = null; }
    const visibleCanvas = provisioningCanvasRef.current;
    if (visibleCanvas) { visibleCanvas.width = 0; visibleCanvas.height = 0; }
    setProvisioning(null);
  }, []);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setError(""); setLoading(true);
    try {
      const [assignmentsResponse, devicesResponse] = await Promise.all([
        fetch(`/api/supervisors?companyId=${encodeURIComponent(company.companyId)}`, { cache: "no-store" }), fetch(`/api/supervisor-devices?companyId=${encodeURIComponent(company.companyId)}`, { cache: "no-store" }),
      ]);
      const [assignmentsBody, devicesBody] = await Promise.all([assignmentsResponse.json(), devicesResponse.json()]);
      if (!assignmentsResponse.ok) throw new Error(assignmentsBody.error?.message ?? "No fue posible cargar supervisores.");
      if (!devicesResponse.ok) throw new Error(devicesBody.error?.message ?? "No fue posible cargar dispositivos.");
      const assigned = assignmentsBody.data ?? {};
      setBranches(assigned.branches ?? []);
      setSupervisors(assigned.supervisors ?? []);
      setRequests(devicesBody.requests ?? []);
      setDevices(devicesBody.devices ?? []);
      setAutonomousTerminals(devicesBody.autonomousTerminals ?? []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No fue posible cargar la información.");
    } finally { setLoading(false); }
  }, [company.companyId]);

  useEffect(() => {
    companyIdRef.current = company.companyId;
    return () => {
      companyIdRef.current = "";
      const sourceCanvas = provisioningSourceRef.current;
      if (sourceCanvas) { sourceCanvas.width = 0; sourceCanvas.height = 0; provisioningSourceRef.current = null; }
    };
  }, [company.companyId]);

  useEffect(() => {
    if (!provisioning) return;
    const sourceCanvas = provisioning.qrCanvas;
    const visibleCanvas = provisioningCanvasRef.current;
    const timer = window.setTimeout(clearProvisioning, Math.max(0, provisioning.expiresAt - Date.now()));
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") clearProvisioning(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", closeOnEscape);
      sourceCanvas.width = 0;
      sourceCanvas.height = 0;
      if (visibleCanvas) { visibleCanvas.width = 0; visibleCanvas.height = 0; }
    };
  }, [provisioning, clearProvisioning]);

  useEffect(() => {
    if (!provisioning || !provisioningCanvasRef.current) return;
    const canvas = provisioningCanvasRef.current;
    canvas.width = provisioning.qrCanvas.width;
    canvas.height = provisioning.qrCanvas.height;
    canvas.getContext("2d")?.drawImage(provisioning.qrCanvas, 0, 0);
  }, [provisioning]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  async function update(url: string, method: string, body?: object, key = "operation") {
    setBusy(key); setError(""); setNotice("");
    try {
      const separator = url.includes("?") ? "&" : "?";
      const scopedUrl = `${url}${separator}companyId=${encodeURIComponent(company.companyId)}`;
      const response = await fetch(scopedUrl, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? "La operación no se completó.");
      setNotice("Los cambios se guardaron correctamente.");
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "La operación no se completó."); }
    finally { setBusy(""); }
  }

  async function authorizeTerminal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requestedCompanyId = company.companyId;
    setBusy("authorize-terminal"); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/supervisor-devices?companyId=${encodeURIComponent(requestedCompanyId)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceType: "autonomous_terminal", branchId: terminalBranchId, label: terminalLabel }),
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? "No fue posible autorizar la terminal.");
      if (companyIdRef.current !== requestedCompanyId) return;
      const terminal = result.terminal as { id?: string; label?: string; branchId?: string; credential?: string };
      if (!terminal.credential || !/^[A-Za-z0-9_-]{43}$/.test(terminal.credential) || !terminal.id) {
        throw new Error("La terminal fue autorizada, pero no se pudo preparar la vinculación segura. Revócala y vuelve a autorizarla.");
      }
      const qrCanvas = document.createElement("canvas");
      await QRCode.toCanvas(qrCanvas, terminal.credential, {
        errorCorrectionLevel: "H", width: 360, margin: 3,
        color: { dark: "#14264a", light: "#ffffff" },
      });
      if (companyIdRef.current !== requestedCompanyId) { qrCanvas.width = 0; qrCanvas.height = 0; return; }
      const branchName = branches.find((branch) => branch.id === terminal.branchId)?.name ?? "Sucursal autorizada";
      provisioningSourceRef.current = qrCanvas;
      setProvisioning({ label: terminal.label ?? terminalLabel.trim(), branchName, qrCanvas, expiresAt: Date.now() + 120_000 });
      setTerminalLabel(""); setTerminalBranchId("");
      setNotice("Terminal autorizada. La credencial se muestra una sola vez y se ocultará automáticamente en dos minutos.");
      void refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No fue posible autorizar la terminal.");
    } finally { setBusy(""); }
  }

  const activeProvisioning = provisioning;

  return <div className={compact ? "space-y-4" : "space-y-6"}>
    {!compact ? <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
      <div><p className="text-xs font-semibold uppercase tracking-[.14em] text-blue-700">Acceso a sucursales</p><h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-[30px]">Supervisores y dispositivos</h1><p className="mt-1 text-sm text-slate-500">Administra los dispositivos autorizados para registrar asistencia en {company.companyName}.</p></div>
      <button onClick={() => void refresh()} disabled={loading} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 disabled:opacity-50"><RefreshCw size={15} className={loading ? "animate-spin" : ""} />Actualizar</button>
    </header> : <div className="flex justify-end"><button onClick={() => void refresh()} disabled={loading} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50"><RefreshCw size={14} className={loading ? "animate-spin" : ""} />Actualizar</button></div>}
    {notice ? <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div> : null}
    {error ? <div role="alert" className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"><CircleAlert size={17} />{error}</div> : null}
    <div className="rounded-xl border border-blue-100 bg-blue-50/70 p-4 text-sm text-blue-950"><p className="font-semibold">Configura el acceso en tres pasos</p><ol className="mt-2 list-inside list-decimal space-y-1 text-xs leading-5 text-blue-900"><li>Invita a la persona con rol Supervisor en <a className="font-semibold underline" href="/admin/configuracion#avanzada">Usuarios y accesos</a>.</li><li>Asigna aquí al menos una sucursal activa. Esa asignación habilita automáticamente su navegador al abrir el escáner.</li><li>La persona debe iniciar sesión y permitir el uso de la cámara en el navegador o sistema operativo cuando se le solicite.</li></ol></div>
    <section className={`${card} p-5`}>
      <div className="flex items-center gap-3"><div className="grid size-10 place-items-center rounded-xl bg-blue-50 text-blue-700"><UserRound size={19} /></div><div><h2 className="font-semibold text-slate-900">Asignación a sucursales</h2><p className="mt-0.5 text-xs text-slate-500">Solo aparecen usuarios con membresía activa y rol supervisor.</p></div></div>
      {loading ? <p className="mt-5 text-sm text-slate-500">Cargando supervisores…</p> : !supervisors.length ? <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No hay supervisores activos. Invita a una persona desde Usuarios y accesos para comenzar.</p> : <div className="mt-5 space-y-3">{supervisors.map((supervisor) => <div key={supervisor.membershipId} className="rounded-xl border border-slate-100 p-4"><div className="font-semibold text-sm text-slate-900">{supervisor.name}</div><div className="mt-0.5 text-xs text-slate-500">{supervisor.email}</div><div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">{branches.map((branch) => <label key={branch.id} className="inline-flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={supervisor.branches.includes(branch.id)} disabled={busy.length > 0} onChange={(event) => void update("/api/supervisors", "PATCH", { membershipId: supervisor.membershipId, branchId: branch.id, assigned: event.target.checked }, `${supervisor.membershipId}:${branch.id}`)} className="size-4 rounded border-slate-300 text-blue-700 focus:ring-blue-500" />{branch.name}</label>)}{!branches.length ? <span className="text-xs text-slate-500">Crea una sucursal antes de asignar acceso.</span> : null}{branches.length > 0 && !supervisor.branches.length ? <span className="text-xs font-medium text-amber-700">Sin sucursales asignadas</span> : null}</div></div>)}</div>}
    </section>
    <section className={`${card} overflow-hidden`}>
      <div className="flex items-center gap-3 border-b border-slate-100 p-5"><div className="grid size-10 place-items-center rounded-xl bg-violet-50 text-violet-700"><ShieldCheck size={19} /></div><div><h2 className="font-semibold text-slate-900">Solicitudes de dispositivos</h2><p className="mt-0.5 text-xs text-slate-500">Aprueba la solicitud para habilitar el navegador del supervisor.</p></div></div>
      {loading ? <p className="p-5 text-sm text-slate-500">Cargando solicitudes…</p> : !requests.length ? <p className="p-5 text-sm text-slate-500">Todavía no hay solicitudes.</p> : <div className="divide-y divide-slate-100">{requests.map((request) => <div key={request.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"><div><div className="font-semibold text-sm text-slate-900">{request.label} <span className="font-normal text-slate-500">· {request.branchName}</span></div><p className="mt-1 text-xs text-slate-500">{request.supervisorName} · {request.email} · {new Date(request.requestedAt).toLocaleString("es-MX")}</p><p className="mt-1 text-[11px] font-medium text-slate-500">{request.status === "pending" ? "Pendiente de revisión" : request.status === "approved" ? "Aprobada" : request.status === "rejected" ? "Rechazada" : request.status}</p></div>{request.status === "pending" ? <div className="flex gap-2"><button disabled={Boolean(busy)} onClick={() => void update("/api/supervisor-devices", "PATCH", { requestId: request.id, approve: true }, request.id)} className="h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white disabled:opacity-50">Aprobar</button><button disabled={Boolean(busy)} onClick={() => void update("/api/supervisor-devices", "PATCH", { requestId: request.id, approve: false }, request.id)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 disabled:opacity-50">Rechazar</button></div> : null}</div>)}</div>}
    </section>
    <section className={`${card} overflow-hidden`}>
      <div className="flex items-center gap-3 border-b border-slate-100 p-5"><div className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><Smartphone size={19} /></div><div><h2 className="font-semibold text-slate-900">Dispositivos registrados</h2><p className="mt-0.5 text-xs text-slate-500">La revocación bloquea de inmediato el siguiente registro.</p></div></div>
      <h2 className="sr-only">Dispositivos de supervisión</h2>
      {loading ? <p className="p-5 text-sm text-slate-500">Cargando dispositivos…</p> : !devices.length ? <p className="p-5 text-sm text-slate-500">Todavía no hay dispositivos de supervisión autorizados.</p> : <div className="divide-y divide-slate-100">{devices.map((device) => <div key={device.id} className="flex items-center justify-between gap-3 p-5"><div><div className="font-semibold text-sm text-slate-900">{device.label} <span className="font-normal text-slate-500">· {device.branchName}</span></div><p className="mt-1 text-xs text-slate-500">{device.supervisorName} · {device.active ? "Autorizado" : "Revocado"}</p></div>{device.active ? <button aria-label={`Revocar ${device.label}`} disabled={Boolean(busy)} onClick={() => { if (window.confirm(`¿Revocar el dispositivo ${device.label}?`)) void update(`/api/supervisor-devices/${device.id}`, "DELETE", undefined, device.id); }} className="grid size-9 place-items-center rounded-lg border border-rose-100 text-rose-600 hover:bg-rose-50 disabled:opacity-50"><X size={16} /></button> : null}</div>)}</div>}
    </section>
    <section className={`${card} overflow-hidden`}>
      <div className="flex items-center gap-3 border-b border-slate-100 p-5"><div className="grid size-10 place-items-center rounded-xl bg-cyan-50 text-cyan-700"><QrCode size={19} /></div><div><h2 className="font-semibold text-slate-900">Terminales autónomas</h2><p className="mt-0.5 text-xs text-slate-500">Autoriza terminales y asigna a cada una una sucursal activa.</p></div></div>
      <form onSubmit={(event) => void authorizeTerminal(event)} className="grid min-w-0 grid-cols-1 gap-3 border-b border-slate-100 p-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <label className="grid min-w-0 gap-1.5 text-xs font-medium text-slate-700">Nombre de la terminal<input required maxLength={100} value={terminalLabel} onChange={(event) => setTerminalLabel(event.target.value)} placeholder="Recepción principal" className="h-10 w-full min-w-0 rounded-lg border border-slate-200 px-3 text-sm font-normal focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100" /></label>
        <label className="grid min-w-0 gap-1.5 text-xs font-medium text-slate-700">Sucursal<select required value={terminalBranchId} onChange={(event) => setTerminalBranchId(event.target.value)} className="h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"><option value="">Selecciona una sucursal</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
        <button type="submit" disabled={Boolean(busy) || loading || !branches.length} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#14264a] px-4 text-xs font-semibold text-white hover:bg-blue-900 disabled:opacity-50"><QrCode size={15} />Autorizar terminal</button>
      </form>
      {loading ? <p className="p-5 text-sm text-slate-500">Cargando terminales…</p> : !autonomousTerminals.length ? <p className="p-5 text-sm text-slate-500">No hay terminales autónomas registradas.</p> : <div className="divide-y divide-slate-100">{autonomousTerminals.map((terminal) => <div key={terminal.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"><div><div className="font-semibold text-sm text-slate-900">{terminal.label} <span className="font-normal text-slate-500">· {terminal.branchName}</span></div><p className="mt-1 text-xs text-slate-500">{terminal.active ? "Autorizada" : "Revocada"} · Alta {new Date(terminal.createdAt).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" })}{terminal.revokedAt ? ` · Revocada ${new Date(terminal.revokedAt).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" })}` : ""}</p></div>{terminal.active ? <button type="button" aria-label={`Revocar terminal ${terminal.label}`} disabled={Boolean(busy)} onClick={() => { if (window.confirm(`¿Revocar la terminal ${terminal.label}? Dejará de registrar asistencias inmediatamente.`)) void update(`/api/supervisor-devices/${terminal.id}?deviceType=autonomous_terminal`, "DELETE", undefined, terminal.id); }} className="inline-flex h-10 items-center justify-center gap-2 self-start rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 sm:self-auto"><X size={15} />Revocar</button> : null}</div>)}</div>}
    </section>
    {activeProvisioning ? <div role="dialog" aria-modal="true" aria-labelledby="terminal-provision-title" className="fixed inset-0 z-[90] grid place-items-center overflow-y-auto bg-slate-950/60 p-4"><section className="my-auto w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl sm:p-7"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-cyan-700">Credencial inicial · solo se muestra una vez</p><h2 id="terminal-provision-title" className="mt-1 text-lg font-bold text-slate-900">{activeProvisioning.label}</h2><p className="mt-1 text-sm text-slate-600">{activeProvisioning.branchName}</p></div><button type="button" autoFocus aria-label="Cerrar vinculación" onClick={clearProvisioning} className="grid size-10 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><X size={17} /></button></div><div className="mt-5 grid place-items-center rounded-xl border border-slate-200 bg-slate-50 p-4"><canvas ref={provisioningCanvasRef} aria-label="Código secreto para vincular esta terminal" className="h-auto w-full max-w-[260px]" /></div><p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-amber-950">Este código contiene una credencial secreta. Muéstralo únicamente al dispositivo administrado durante su vinculación inicial; no lo fotografíes ni compartas. Se eliminará de esta pantalla en dos minutos y no se guarda en el navegador. La credencial seguirá vigente hasta revocar la terminal.</p><button type="button" onClick={clearProvisioning} className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-[#14264a] px-4 text-sm font-semibold text-white hover:bg-blue-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">Cerrar y borrar código</button></section></div> : null}
  </div>;
}
