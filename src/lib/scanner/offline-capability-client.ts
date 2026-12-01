export type SignedOfflinePayload<T extends Record<string, unknown> = Record<string, unknown>> = {
  keyId: string;
  payload: T;
  signature: string;
};

export type OfflineCapabilityBundle = {
  lease: SignedOfflinePayload;
  manifest: SignedOfflinePayload;
  verificationKey: { keyId: string; publicKeyBase64: string };
};

export type VerifiedOfflineCapability = {
  bundle: OfflineCapabilityBundle;
  terminalId: string;
  companyId: string;
  branchId: string;
  leaseId: string;
  issuedAt: number;
  expiresAt: number;
  qrHashes: Set<string>;
  serverDateMs: number;
};

export const OFFLINE_LEASE_MAX_MS = 8 * 60 * 60 * 1000;
export const OFFLINE_CLOCK_DRIFT_LIMIT_MS = 2 * 60 * 1000;
const MAX_MANIFEST_CREDENTIALS = 1000;

function decodeBase64(value: string) {
  const decoded = atob(value);
  return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
}

function decodePemDer(value: string) {
  const pem = new TextDecoder().decode(decodeBase64(value));
  const body = pem.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, "");
  return decodeBase64(body);
}

function decodeSignature(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return decodeBase64(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
}

async function verifySignedPayload(signed: SignedOfflinePayload, key: CryptoKey) {
  try {
    if (!signed || typeof signed !== "object" || typeof signed.keyId !== "string"
      || !signed.payload || typeof signed.payload !== "object" || Array.isArray(signed.payload)
      || typeof signed.signature !== "string") return false;
    const data = new TextEncoder().encode(JSON.stringify(signed.payload));
    return crypto.subtle.verify({ name: "Ed25519" }, key, decodeSignature(signed.signature), data);
  } catch { return false; }
}

export async function verifyOfflineCapabilityBundle(
  input: unknown,
  serverDateHeader: string | null,
  localNow = Date.now(),
  trustedKey?: { keyId: string; publicKeyBase64: string },
): Promise<VerifiedOfflineCapability> {
  if (!input || typeof input !== "object") throw new Error("Autorización offline inválida.");
  const bundle = input as OfflineCapabilityBundle;
  const serverDateMs = serverDateHeader ? Date.parse(serverDateHeader) : Number.NaN;
  if (!Number.isSafeInteger(serverDateMs) || !Number.isSafeInteger(localNow)
    || Math.abs(localNow - serverDateMs) > OFFLINE_CLOCK_DRIFT_LIMIT_MS) {
    throw new Error("La hora del dispositivo no permite validar la autorización offline.");
  }
  if (!bundle.lease || !bundle.manifest || !bundle.verificationKey
    || typeof bundle.verificationKey.keyId !== "string" || typeof bundle.verificationKey.publicKeyBase64 !== "string"
    || bundle.lease.keyId !== bundle.verificationKey.keyId || bundle.manifest.keyId !== bundle.verificationKey.keyId) {
    throw new Error("La clave de autorización offline no coincide.");
  }
  if (trustedKey && (trustedKey.keyId !== bundle.verificationKey.keyId
    || trustedKey.publicKeyBase64 !== bundle.verificationKey.publicKeyBase64)) {
    throw new Error("La clave de autorización offline cambió; requiere una nueva vinculación online confiable.");
  }

  const publicKey = await crypto.subtle.importKey("spki", decodePemDer(bundle.verificationKey.publicKeyBase64), { name: "Ed25519" }, false, ["verify"]);
  if (!await verifySignedPayload(bundle.lease, publicKey) || !await verifySignedPayload(bundle.manifest, publicKey)) {
    throw new Error("La firma de la autorización offline no es válida.");
  }
  const lease = bundle.lease.payload;
  const manifest = bundle.manifest.payload;
  if (lease.purpose !== "autonomous-terminal-offline-lease" || manifest.purpose !== "autonomous-terminal-employee-manifest"
    || lease.schemaVersion !== 1 || manifest.schemaVersion !== 1
    || !Number.isSafeInteger(lease.issuedAt) || !Number.isSafeInteger(lease.expiresAt)
    || !Number.isSafeInteger(manifest.issuedAt) || !Number.isSafeInteger(manifest.expiresAt)) {
    throw new Error("La versión o vigencia de la autorización offline no es compatible.");
  }
  const issuedAt = lease.issuedAt as number;
  const expiresAt = lease.expiresAt as number;
  if (expiresAt <= issuedAt || expiresAt - issuedAt > OFFLINE_LEASE_MAX_MS || issuedAt > localNow
    || expiresAt <= localNow || Math.abs(issuedAt - serverDateMs) > OFFLINE_CLOCK_DRIFT_LIMIT_MS) {
    throw new Error("La autorización offline venció o tiene una vigencia inválida.");
  }
  for (const key of ["leaseId", "terminalId", "companyId", "branchId"] as const) {
    if (typeof lease[key] !== "string" || !lease[key] || manifest[key] !== lease[key]) {
      throw new Error("La autorización offline tiene un alcance incompatible.");
    }
  }
  if (manifest.issuedAt !== lease.issuedAt || manifest.expiresAt !== lease.expiresAt
    || !Array.isArray(manifest.employees) || manifest.employees.length > MAX_MANIFEST_CREDENTIALS) {
    throw new Error("El manifiesto offline no coincide con el lease.");
  }
  const qrHashes: string[] = [];
  for (const record of manifest.employees as unknown[]) {
    if (!record || typeof record !== "object" || typeof (record as { qrHash?: unknown }).qrHash !== "string"
      || !/^[a-f0-9]{64}$/.test((record as { qrHash: string }).qrHash)) {
      throw new Error("El manifiesto contiene credenciales inválidas.");
    }
    qrHashes.push((record as { qrHash: string }).qrHash);
  }
  if (new Set(qrHashes).size !== qrHashes.length) throw new Error("El manifiesto contiene credenciales duplicadas.");

  return {
    bundle, terminalId: lease.terminalId as string, companyId: lease.companyId as string,
    branchId: lease.branchId as string, leaseId: lease.leaseId as string, issuedAt, expiresAt,
    qrHashes: new Set(qrHashes), serverDateMs,
  };
}

export async function hashEmployeeQr(qrToken: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(qrToken));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function offlineClockIsCertain(
  anchor: { localWallMs: number; monotonicMs: number; serverDateMs: number; expiresAt: number },
  localWallNow = Date.now(),
  monotonicNow = performance.now(),
) {
  const elapsed = monotonicNow - anchor.monotonicMs;
  const wallElapsed = localWallNow - anchor.localWallMs;
  return Number.isFinite(elapsed) && elapsed >= 0 && wallElapsed >= 0
    && Math.abs(wallElapsed - elapsed) <= OFFLINE_CLOCK_DRIFT_LIMIT_MS
    && anchor.serverDateMs + elapsed < anchor.expiresAt;
}
