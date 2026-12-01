import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import {
  AUTONOMOUS_TERMINAL_COOKIE,
  createAnonymousSupabaseClient,
  getAutonomousTerminalContext,
  noStoreJson,
  terminalContextError,
  type AutonomousTerminalContext,
} from "@/lib/scanner/autonomous-terminal";
import {
  offlineLeaseExpiry,
  offlineSigningKeyId,
  offlineSigningPublicKeyBase64,
  signOfflinePayload,
} from "@/lib/scanner/offline-capability";

export const runtime = "nodejs";

export async function GET() {
  const credential = (await cookies()).get(AUTONOMOUS_TERMINAL_COOKIE)?.value;
  if (!credential) return noStoreJson({ error: { code: "terminal_pairing_required" } }, 401);

  const contextResult = await getAutonomousTerminalContext(credential);
  const contextError = terminalContextError(contextResult.error, "No fue posible validar la terminal.");
  if (contextError) return noStoreJson({ error: contextError }, contextError.status);
  const context = contextResult.data as AutonomousTerminalContext | null;
  if (!context) return noStoreJson({ error: { code: "terminal_revoked" } }, 403);
  if (context.requireEmployeePin) {
    return noStoreJson({ error: { code: "offline_disabled_by_pin_policy" } }, 409);
  }

  const client = createAnonymousSupabaseClient();
  const { data, error } = await client.rpc("get_autonomous_terminal_offline_manifest", {
    p_terminal_credential: credential,
  });
  if (error) {
    if (error.code === "42501") return noStoreJson({ error: { code: "terminal_revoked" } }, 403);
    if (error.code === "55000") return noStoreJson({ error: { code: "offline_disabled_by_pin_policy" } }, 409);
    if (error.code === "54000") return noStoreJson({ error: { code: "offline_manifest_limit" } }, 413);
    if (["PGRST202", "42883"].includes(error.code ?? "")) {
      return noStoreJson({ error: { code: "offline_capability_schema_not_ready" } }, 503);
    }
    return noStoreJson({ error: { code: "offline_capability_unavailable" } }, 503);
  }

  try {
    const manifest = data as Record<string, unknown>;
    const employees = manifest.employees;
    if (!Array.isArray(employees) || employees.length > 1000) {
      return noStoreJson({ error: { code: "offline_manifest_invalid" } }, 503);
    }
    const issuedAt = Date.now();
    const expiresAt = offlineLeaseExpiry(issuedAt);
    const leaseId = randomUUID();
    const lease = signOfflinePayload({
      schemaVersion: 1, purpose: "autonomous-terminal-offline-lease", leaseId,
      terminalId: manifest.terminalId, companyId: manifest.companyId, branchId: manifest.branchId,
      issuedAt, expiresAt,
    });
    const signedManifest = signOfflinePayload({
      schemaVersion: 1, purpose: "autonomous-terminal-employee-manifest", leaseId,
      terminalId: manifest.terminalId, companyId: manifest.companyId, branchId: manifest.branchId,
      issuedAt, expiresAt, employees,
    });
    return noStoreJson({
      lease,
      manifest: signedManifest,
      verificationKey: { keyId: offlineSigningKeyId(), publicKeyBase64: offlineSigningPublicKeyBase64() },
    }, 200, { "Cache-Control": "no-store, no-cache, private" });
  } catch {
    return noStoreJson({ error: { code: "offline_signing_unavailable" } }, 503);
  }
}
