type AccessInvitationError = { error?: { message?: string } };

async function readResponse<T extends AccessInvitationError>(response: Response): Promise<T> {
  const body = await response.json() as T;
  if (!response.ok && !("invitationId" in body)) {
    throw new Error(body.error?.message ?? "No fue posible completar la invitación.");
  }
  return body;
}

function accessUrl(companyId: string, path = "/api/admin/access") {
  const query = new URLSearchParams({ companyId });
  return `${path}?${query}`;
}

export async function createAccessInvitation(
  companyId: string,
  input: { email: string; role: "employee" | "supervisor"; employeeId: string | null },
  deliveryChannel: "email" | "share" = "email",
) {
  const response = await fetch(accessUrl(companyId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, deliveryChannel }),
  });
  return readResponse<{
    invitationId?: string;
    delivery?: string;
    deliveryMode?: string;
    message?: string;
  } & AccessInvitationError>(response);
}

export async function resendAccessInvitation(companyId: string, invitationId: string) {
  const response = await fetch(accessUrl(companyId, `/api/admin/access/invitations/${invitationId}/resend`), { method: "POST" });
  return readResponse<{ deliveryMode?: string } & AccessInvitationError>(response);
}

export async function createAccessInvitationShareLink(companyId: string, invitationId: string) {
  const response = await fetch(accessUrl(companyId, `/api/admin/access/invitations/${invitationId}/share-link`), { method: "POST" });
  return readResponse<{ shareUrl?: string; expiresAt?: string } & AccessInvitationError>(response);
}
