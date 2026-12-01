import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

export const OFFLINE_LEASE_MAX_MS = 8 * 60 * 60 * 1000;
const KEY_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export type SignedOfflinePayload<T> = {
  keyId: string;
  payload: T;
  signature: string;
};

function loadSigningKeys() {
  const keyId = process.env.QR_OFFLINE_SIGNING_KEY_ID;
  const privateEncoded = process.env.QR_OFFLINE_SIGNING_PRIVATE_KEY_BASE64;
  const publicEncoded = process.env.QR_OFFLINE_SIGNING_PUBLIC_KEY_BASE64;
  if (!keyId || !KEY_ID_PATTERN.test(keyId) || !privateEncoded || !publicEncoded) {
    throw new Error("Offline signing keys are not configured");
  }
  const privateKey = createPrivateKey(Buffer.from(privateEncoded, "base64"));
  const publicKey = createPublicKey(Buffer.from(publicEncoded, "base64"));
  if (privateKey.asymmetricKeyType !== "ed25519" || publicKey.asymmetricKeyType !== "ed25519") {
    throw new Error("Offline signing keys must use Ed25519");
  }
  const challenge = Buffer.from("qr-asistencia-offline-key-pair-v1");
  const proof = sign(null, challenge, privateKey);
  if (!verify(null, challenge, publicKey, proof)) throw new Error("Offline signing key pair does not match");
  return { keyId, privateKey, publicKey };
}

export function signOfflinePayload<T extends Record<string, unknown>>(payload: T): SignedOfflinePayload<T> {
  const keys = loadSigningKeys();
  const canonical = Buffer.from(JSON.stringify(payload), "utf8");
  return { keyId: keys.keyId, payload, signature: sign(null, canonical, keys.privateKey).toString("base64url") };
}

export function verifyOfflinePayload<T extends Record<string, unknown>>(
  signed: SignedOfflinePayload<T>, publicKeyBase64 = process.env.QR_OFFLINE_SIGNING_PUBLIC_KEY_BASE64,
): boolean {
  if (!signed || typeof signed !== "object" || !publicKeyBase64
    || typeof signed.keyId !== "string" || !KEY_ID_PATTERN.test(signed.keyId)
    || !signed.payload || typeof signed.payload !== "object" || Array.isArray(signed.payload)
    || typeof signed.signature !== "string") return false;
  try {
    const publicKey = createPublicKey(Buffer.from(publicKeyBase64, "base64"));
    return publicKey.asymmetricKeyType === "ed25519"
      && verify(null, Buffer.from(JSON.stringify(signed.payload), "utf8"), publicKey, Buffer.from(signed.signature, "base64url"));
  } catch { return false; }
}

export function verifyOfflineLease<T extends Record<string, unknown>>(
  signed: SignedOfflinePayload<T>, publicKeyBase64: string, expectedKeyId: string, now = Date.now(),
): boolean {
  if (!signed || typeof signed !== "object" || !signed.payload || typeof signed.payload !== "object") return false;
  const payload = signed.payload as Record<string, unknown>;
  if (signed.keyId !== expectedKeyId || payload.purpose !== "autonomous-terminal-offline-lease"
    || payload.schemaVersion !== 1 || typeof payload.issuedAt !== "number" || !Number.isSafeInteger(payload.issuedAt)
    || typeof payload.expiresAt !== "number" || !Number.isSafeInteger(payload.expiresAt)
    || typeof payload.leaseId !== "string" || !payload.leaseId
    || typeof payload.terminalId !== "string" || !payload.terminalId
    || typeof payload.companyId !== "string" || !payload.companyId
    || typeof payload.branchId !== "string" || !payload.branchId || !Number.isSafeInteger(now)) return false;
  const duration = payload.expiresAt - payload.issuedAt;
  return duration > 0 && duration <= OFFLINE_LEASE_MAX_MS && payload.issuedAt <= now
    && payload.expiresAt > now && verifyOfflinePayload(signed, publicKeyBase64);
}

export function offlineSigningPublicKeyBase64() {
  loadSigningKeys();
  return process.env.QR_OFFLINE_SIGNING_PUBLIC_KEY_BASE64!;
}

export function offlineSigningKeyId() {
  return loadSigningKeys().keyId;
}

export function offlineLeaseExpiry(issuedAt: number, requestedDurationMs = OFFLINE_LEASE_MAX_MS) {
  if (!Number.isFinite(issuedAt) || !Number.isFinite(requestedDurationMs) || requestedDurationMs <= 0) {
    throw new Error("Invalid offline lease duration");
  }
  return issuedAt + Math.min(requestedDurationMs, OFFLINE_LEASE_MAX_MS);
}
