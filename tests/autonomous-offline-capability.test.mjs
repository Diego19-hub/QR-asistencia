import assert from "node:assert/strict";
import { generateKeyPairSync, sign as nodeSign } from "node:crypto";
import test from "node:test";

const capability = await import("../src/lib/scanner/offline-capability.ts");
const client = await import("../src/lib/scanner/offline-capability-client.ts");
const queue = await import("../src/lib/scanner/offline-queue.ts");

test("offline capability signatures enforce key pairing, integrity, version and an eight-hour lease", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const otherPublicKey = generateKeyPairSync("ed25519").publicKey;
  const publicKeyBase64 = Buffer.from(publicKey.export({ type: "spki", format: "pem" })).toString("base64");
  const privateKeyBase64 = Buffer.from(privateKey.export({ type: "pkcs8", format: "pem" })).toString("base64");
  const otherPublicKeyBase64 = Buffer.from(otherPublicKey.export({ type: "spki", format: "pem" })).toString("base64");
  const previous = {
    keyId: process.env.QR_OFFLINE_SIGNING_KEY_ID,
    privateKey: process.env.QR_OFFLINE_SIGNING_PRIVATE_KEY_BASE64,
    publicKey: process.env.QR_OFFLINE_SIGNING_PUBLIC_KEY_BASE64,
  };
  process.env.QR_OFFLINE_SIGNING_KEY_ID = "qr046-test-v1";
  process.env.QR_OFFLINE_SIGNING_PRIVATE_KEY_BASE64 = privateKeyBase64;
  process.env.QR_OFFLINE_SIGNING_PUBLIC_KEY_BASE64 = publicKeyBase64;
  try {
    const now = Date.now();
    const lease = capability.signOfflinePayload({
      schemaVersion: 1, purpose: "autonomous-terminal-offline-lease", leaseId: "test-lease",
      terminalId: "terminal-a", companyId: "company-a", branchId: "branch-a",
      issuedAt: now, expiresAt: capability.offlineLeaseExpiry(now, 9 * 60 * 60 * 1000),
    });
    assert.equal(lease.payload.expiresAt - lease.payload.issuedAt, capability.OFFLINE_LEASE_MAX_MS);
    assert.equal(capability.verifyOfflineLease(lease, publicKeyBase64, "qr046-test-v1", now + 1), true);
    const manifest = capability.signOfflinePayload({
      schemaVersion: 1, purpose: "autonomous-terminal-employee-manifest", leaseId: lease.payload.leaseId,
      terminalId: lease.payload.terminalId, companyId: lease.payload.companyId, branchId: lease.payload.branchId,
      issuedAt: lease.payload.issuedAt, expiresAt: lease.payload.expiresAt, employees: [{ qrHash: "a".repeat(64) }],
    });
    assert.equal(capability.verifyOfflinePayload(manifest, publicKeyBase64), true, "manifest signature verifies independently");
    assert.equal(capability.verifyOfflinePayload({ ...manifest, payload: { ...manifest.payload, employees: [] } }, publicKeyBase64), false, "manifest changes invalidate its signature");
    assert.equal(capability.verifyOfflinePayload(lease, otherPublicKeyBase64), false, "wrong public key cannot verify the lease");
    assert.equal(capability.verifyOfflineLease({ ...lease, keyId: "old-key" }, publicKeyBase64, "qr046-test-v1", now + 1), false);
    assert.equal(capability.verifyOfflineLease({ ...lease, payload: { ...lease.payload, branchId: "branch-b" } }, publicKeyBase64, "qr046-test-v1", now + 1), false, "scope manipulation invalidates the signature");
    assert.equal(capability.verifyOfflineLease(lease, publicKeyBase64, "qr046-test-v1", lease.payload.expiresAt), false, "expired lease is rejected");
    const expired = capability.signOfflinePayload({ ...lease.payload, issuedAt: now - 2, expiresAt: now - 1 });
    assert.equal(capability.verifyOfflineLease(expired, publicKeyBase64, "qr046-test-v1", now), false);
    const tooLong = capability.signOfflinePayload({ ...lease.payload, expiresAt: now + capability.OFFLINE_LEASE_MAX_MS + 1 });
    assert.equal(capability.verifyOfflineLease(tooLong, publicKeyBase64, "qr046-test-v1", now), false, "overlong lease is rejected");
    const future = capability.signOfflinePayload({ ...lease.payload, issuedAt: now + 60_000, expiresAt: now + 120_000 });
    assert.equal(capability.verifyOfflineLease(future, publicKeyBase64, "qr046-test-v1", now), false, "future-issued lease is rejected");
    assert.throws(() => capability.offlineLeaseExpiry(now, -1), /Invalid offline lease duration/);
  } finally {
    for (const [key, value] of Object.entries({
      QR_OFFLINE_SIGNING_KEY_ID: previous.keyId,
      QR_OFFLINE_SIGNING_PRIVATE_KEY_BASE64: previous.privateKey,
      QR_OFFLINE_SIGNING_PUBLIC_KEY_BASE64: previous.publicKey,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("offline client verifies the signed lease and manifest scope, expiry and manifest hashes", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
  const publicKeyBase64 = Buffer.from(publicKeyPem).toString("base64");
  const now = Date.now();
  const issuedAt = Math.floor(now / 1000) * 1000;
  const expiresAt = issuedAt + capability.OFFLINE_LEASE_MAX_MS;
  const signPayload = (payload) => ({
    keyId: "qr047-test", payload,
    signature: signPayloadBytes(payload).toString("base64url"),
  });
  function signPayloadBytes(payload) {
    return nodeSign(null, Buffer.from(JSON.stringify(payload)), privateKey);
  }
  const common = { schemaVersion: 1, leaseId: "lease-a", terminalId: "terminal-a", companyId: "company-a", branchId: "branch-a", issuedAt, expiresAt };
  const lease = signPayload({ ...common, purpose: "autonomous-terminal-offline-lease" });
  const manifest = signPayload({ ...common, purpose: "autonomous-terminal-employee-manifest", employees: [{ qrHash: "a".repeat(64) }] });
  const bundle = { lease, manifest, verificationKey: { keyId: "qr047-test", publicKeyBase64 } };
  const verified = await client.verifyOfflineCapabilityBundle(bundle, new Date(issuedAt).toUTCString(), issuedAt + 1000);
  assert.equal(verified.qrHashes.has("a".repeat(64)), true);
  await client.verifyOfflineCapabilityBundle(bundle, new Date(issuedAt).toUTCString(), issuedAt + 1000, bundle.verificationKey);
  await assert.rejects(client.verifyOfflineCapabilityBundle(bundle, new Date(issuedAt).toUTCString(), issuedAt + 1000, { ...bundle.verificationKey, keyId: "rotated-key" }), /cambió|vinculación/i);
  await assert.rejects(client.verifyOfflineCapabilityBundle({ ...bundle, manifest: { ...manifest, payload: { ...manifest.payload, branchId: "branch-b" } } }, new Date(issuedAt).toUTCString(), issuedAt + 1000), /firma|alcance/i);
  const expiredLease = signPayload({ ...lease.payload, expiresAt: issuedAt - 1 });
  await assert.rejects(client.verifyOfflineCapabilityBundle({ ...bundle, lease: expiredLease }, new Date(issuedAt).toUTCString(), issuedAt + 1000), /venció|vigencia/i);
  await assert.rejects(client.verifyOfflineCapabilityBundle(bundle, new Date(issuedAt).toUTCString(), issuedAt + 3 * 60_000), /hora/i);
});

test("offline clock uncertainty and queue capacity fail closed at their limits", () => {
  assert.equal(client.offlineClockIsCertain({ localWallMs: 100_000, monotonicMs: 5_000, serverDateMs: 100_000, expiresAt: 500_000 }, 160_000, 65_000), true);
  assert.equal(client.offlineClockIsCertain({ localWallMs: 100_000, monotonicMs: 5_000, serverDateMs: 100_000, expiresAt: 500_000 }, 400_001, 65_000), false);
  assert.equal(client.offlineClockIsCertain({ localWallMs: 100_000, monotonicMs: 5_000, serverDateMs: 100_000, expiresAt: 150_000 }, 160_000, 65_000), false);
  assert.equal(queue.offlineQueueWouldBeFull(99, 0, 100), false);
  assert.equal(queue.offlineQueueWouldBeFull(100, 0, 0), true);
  assert.equal(queue.offlineQueueWouldBeFull(0, queue.OFFLINE_QUEUE_MAX_BYTES - 50, 51), true);
});
