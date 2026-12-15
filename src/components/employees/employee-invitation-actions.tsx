"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CircleAlert, Copy, Mail, MessageCircle, RefreshCw, Send } from "lucide-react";

import { useAdminContext } from "@/components/admin/admin-context";
import { copyTextToClipboard, createWhatsAppShareUrl } from "@/lib/access/access-links";
import { createAccessInvitation, createAccessInvitationShareLink, resendAccessInvitation } from "@/lib/access/invitation-actions";

type EmployeeInviteTarget = { id: string; email: string | null; authUserId: string | null; active: boolean };
type Invitation = { id: string; email: string; role: string; employeeId: string | null; status: "pending" | "accepted" | "revoked" | "expired"; expiresAt: string; shareLinkCreated?: boolean };
type InvitationResponse = { invitations?: Invitation[]; error?: { message?: string } };

const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold disabled:cursor-wait disabled:opacity-50";

function employeeWhatsAppShareUrl(companyName: string, invitationUrl: string) {
  return createWhatsAppShareUrl(`Te invitaron a ${companyName} para unirte como empleado. Abre este enlace para iniciar sesión o crear tu cuenta y aceptar la invitación.`, invitationUrl);
}

export function EmployeeInvitationActions({ employee }: { employee: EmployeeInviteTarget }) {
  const { company } = useAdminContext();
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [shareUrl, setShareUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const busyRef = useRef(false);
  const requestKey = `${company.companyId}:${employee.id}`;

  const loadInvitation = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ companyId: company.companyId });
      const response = await fetch(`/api/admin/access?${query}`, { cache: "no-store" });
      const body = await response.json() as InvitationResponse;
      if (!response.ok) throw new Error(body.error?.message ?? "No fue posible consultar la invitación.");
      const matches = (body.invitations ?? []).filter((item) => item.employeeId === employee.id && item.role === "employee");
      matches.sort((left, right) => Number(right.status === "pending") - Number(left.status === "pending") || right.expiresAt.localeCompare(left.expiresAt));
      setInvitation(matches[0] ?? null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No fue posible consultar la invitación.");
      setInvitation(null);
    } finally { setLoading(false); }
  }, [company.companyId, employee.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadInvitation(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadInvitation, requestKey]);

  async function createInvitation(deliveryChannel: "email" | "share") {
    const email = employee.email;
    if (!email) throw new Error("Agrega un correo al expediente para invitar al empleado.");
    const body = await createAccessInvitation(company.companyId, { email, role: "employee", employeeId: employee.id }, deliveryChannel);
    if (!body.invitationId) throw new Error(body.message ?? "No fue posible crear la invitación.");
    if (deliveryChannel === "email" && body.delivery !== "sent") {
      await loadInvitation();
      throw new Error(body.message ?? "La invitación quedó pendiente, pero no se entregó el correo.");
    }
    return body.invitationId;
  }

  async function generateShareLink(invitationId: string) {
    const body = await createAccessInvitationShareLink(company.companyId, invitationId);
    if (!body.shareUrl) throw new Error("No fue posible preparar el enlace seguro.");
    setShareUrl(body.shareUrl);
    await loadInvitation();
    return body.shareUrl;
  }

  async function runEmailInvitation() {
    if (!employee.email) return;
    await runExclusive("email", async () => {
      if (invitation?.status === "pending") {
        const body = await resendAccessInvitation(company.companyId, invitation.id);
        setNotice(body.deliveryMode === "magic-link" ? "Reenviamos un enlace seguro al correo del empleado." : "Reenviamos la invitación al correo del empleado.");
      } else {
        const invitationId = await createInvitation("email");
        const body = await (await fetch(`/api/admin/access?companyId=${encodeURIComponent(company.companyId)}`, { cache: "no-store" })).json() as InvitationResponse;
        const current = body.invitations?.find((item) => item.id === invitationId);
        setInvitation(current ?? null);
        setNotice("Enviamos la invitación al correo del empleado.");
      }
    });
  }

  async function runShareInvitation(mode: "whatsapp" | "copy", popup?: Window | null) {
    if (!employee.email) { popup?.close(); return; }
    await runExclusive(mode, async () => {
      let invitationId = invitation?.status === "pending" ? invitation.id : "";
      if (invitationId && invitation?.shareLinkCreated && !window.confirm("Crear un enlace nuevo invalidará el enlace compartido anteriormente. ¿Continuar?")) {
        popup?.close();
        return;
      }
      if (!invitationId) invitationId = await createInvitation("share");
      const link = await generateShareLink(invitationId);
      if (mode === "whatsapp") {
        const destination = employeeWhatsAppShareUrl(company.companyName, link);
        if (popup && !popup.closed) {
          popup.location.href = destination;
          setNotice("Invitación lista para enviar por WhatsApp.");
        } else {
          setNotice("Enlace de invitación listo. Usa el botón de WhatsApp o copia el enlace.");
        }
      } else {
        const copied = await copyTextToClipboard(link, navigator.clipboard ?? null, document);
        setNotice(copied ? "Enlace de invitación copiado." : "El enlace está listo. Selecciónalo y cópialo manualmente.");
      }
    }, popup);
  }

  async function runExclusive(key: string, action: () => Promise<void>, popup?: Window | null) {
    if (busyRef.current) { popup?.close(); return; }
    busyRef.current = true;
    setBusy(key); setError(""); setNotice("");
    try { await action(); }
    catch (reason) {
      popup?.close();
      setError(reason instanceof Error ? reason.message : "No fue posible completar la invitación.");
    } finally {
      busyRef.current = false;
      setBusy("");
      await loadInvitation();
    }
  }

  const isLinked = Boolean(employee.authUserId);
  const accepted = invitation?.status === "accepted";
  const invitationEmailMismatch = invitation?.status === "pending"
    && invitation.email.trim().toLowerCase() !== employee.email?.trim().toLowerCase();
  const unavailable = loading || Boolean(busy) || Boolean(error);
  const statusLabel = invitation?.status === "pending"
    ? `Pendiente hasta ${new Date(invitation.expiresAt).toLocaleDateString("es-MX")}`
    : invitation?.status === "accepted" ? "Aceptada"
      : invitation?.status === "expired" ? "Vencida"
        : invitation?.status === "revoked" ? "Revocada" : "Sin invitación";

  return <section aria-labelledby="employee-invitation-title" className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
    <div className="flex items-start gap-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><Send size={16} /></span>
      <div className="min-w-0 flex-1">
        <h2 id="employee-invitation-title" className="text-sm font-bold text-slate-900">Acceso del empleado</h2>
        <p className="mt-1 text-xs leading-5 text-slate-500">La invitación se vincula a este expediente y a esta empresa cuando la persona la acepta.</p>
      </div>
      {loading ? <RefreshCw size={15} aria-label="Consultando invitación" className="animate-spin text-slate-400" /> : null}
    </div>

    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
      <span className={`rounded-full px-2.5 py-1 font-semibold ${invitation?.status === "pending" ? "bg-amber-50 text-amber-800" : invitation?.status === "accepted" || isLinked ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{isLinked ? "Cuenta vinculada" : statusLabel}</span>
      {invitation?.status === "pending" && invitation.email !== employee.email ? <span className="text-amber-800">El correo de la invitación difiere del expediente.</span> : null}
    </div>

    {notice ? <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-800">{notice}</p> : null}
    {error ? <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-rose-50 p-3 text-xs text-rose-800"><CircleAlert size={15} className="shrink-0" /><span className="flex-1">{error}</span><button type="button" disabled={loading} onClick={() => { setError(""); void loadInvitation(); }} className="min-h-9 rounded-lg border border-rose-200 px-2 font-semibold">Reintentar</button></div> : null}

    {isLinked || accepted ? <p className="mt-3 text-xs leading-5 text-slate-600">Este expediente ya tiene una cuenta vinculada o una invitación aceptada. No hace falta crear otra.</p>
      : !employee.active ? <p className="mt-3 text-xs text-slate-600">Reactiva el expediente antes de invitar al empleado.</p>
        : !employee.email ? <p className="mt-3 text-xs text-amber-800">Agrega un correo al expediente para invitar al empleado.</p>
          : invitationEmailMismatch ? <p className="mt-3 text-xs leading-5 text-amber-800">El correo de la invitación pendiente no coincide con este expediente. Revócala en Usuarios y accesos antes de crear otra.</p>
          : <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <button type="button" disabled={unavailable} onClick={() => {
              const popup = window.open("about:blank", "_blank");
              if (popup) popup.opener = null;
              void runShareInvitation("whatsapp", popup);
            }} className={`${buttonClass} border-emerald-200 text-emerald-800 hover:bg-emerald-50`}><MessageCircle size={15} />{invitation?.status === "pending" ? "Compartir de nuevo por WhatsApp" : "Invitar por WhatsApp"}</button>
            <button type="button" disabled={unavailable} onClick={() => void runEmailInvitation()} className={`${buttonClass} border-blue-200 text-blue-800 hover:bg-blue-50`}><Mail size={15} />{invitation?.status === "pending" ? "Reenviar por correo" : "Invitar por correo"}</button>
            <button type="button" disabled={unavailable} onClick={() => void runShareInvitation("copy")} className={`${buttonClass} border-slate-200 text-slate-700 hover:bg-slate-50`}><Copy size={15} />Copiar enlace de invitación</button>
          </div>}

    {shareUrl ? <div className="mt-3 space-y-2 rounded-xl bg-slate-50 p-3">
      <label className="block text-[11px] font-semibold text-slate-600">Enlace personal de invitación
        <input aria-label="Enlace personal de invitación" readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()} className="mt-1 h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2 text-xs font-normal" />
      </label>
      <a href={employeeWhatsAppShareUrl(company.companyName, shareUrl)} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white"><MessageCircle size={14} />Enviar por WhatsApp</a>
    </div> : null}
  </section>;
}
