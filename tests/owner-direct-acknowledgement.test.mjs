import assert from "node:assert/strict";
import test from "node:test";

import { isOwnerDirectAcknowledgedVersion } from "../src/lib/attendance/owner-direct-acknowledgement.ts";

test("Owner direct acknowledgement matches only the exact session, version, and hash", () => {
  const ack = new Set(["session-1:2:hash-v2"]);
  assert.equal(isOwnerDirectAcknowledgedVersion({ sessionId: "session-1", recordVersion: 2, recordHash: "hash-v2" }, ack), true);
  assert.equal(isOwnerDirectAcknowledgedVersion({ sessionId: "session-1", recordVersion: 1, recordHash: "hash-v2" }, ack), false);
  assert.equal(isOwnerDirectAcknowledgedVersion({ sessionId: "session-1", recordVersion: 2, recordHash: "hash-stale" }, ack), false);
  assert.equal(isOwnerDirectAcknowledgedVersion({ sessionId: "another-session", recordVersion: 2, recordHash: "hash-v2" }, ack), false);
});
