import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";
import {
  extractSupabaseCollisionPort,
  collectDockerPublishedPorts,
  isSupabasePortCollision,
  MAX_SUPABASE_START_ATTEMPTS,
  startWithSupabasePortRetries,
} from "./supabase-port-retry.mjs";

async function listen(port) {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return server;
}

async function unusedLoopbackPort() {
  const server = await listen(0);
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

test("recovers from a controlled TCP EADDRINUSE by allocating a different candidate", async () => {
  const occupied = await listen(0);
  const collisionPort = occupied.address().port;
  const retryPort = await unusedLoopbackPort();
  assert.notEqual(retryPort, collisionPort);
  const allocated = [];
  const cleaned = [];
  let starts = 0;

  try {
    const result = await startWithSupabasePortRetries({
      allocatePortBlock: async (attempted) => {
        const candidate = allocated.length === 0 ? collisionPort : retryPort;
        assert.equal(attempted.has(candidate), false, "allocator must not return a previously attempted port block");
        allocated.push(candidate);
        return candidate;
      },
      start: async (port) => {
        starts += 1;
        const server = await listen(port);
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        return { port };
      },
      cleanupFailedAttempt: async ({ basePort }) => {
        cleaned.push(basePort);
        await new Promise((resolve, reject) => occupied.close((error) => error ? reject(error) : resolve()));
      },
    });
    assert.equal(result.port, retryPort);
    assert.equal(starts, 2);
    assert.deepEqual(cleaned, [collisionPort]);
    assert.equal(new Set(allocated).size, allocated.length);
  } finally {
    if (occupied.listening) await new Promise((resolve) => occupied.close(resolve));
  }
});

test("identifies and extracts an explicit Docker published-port collision", () => {
  const error = new Error("Error response from daemon: Bind for 0.0.0.0:56940 failed: port is already allocated");
  error.sanitizedDiagnostic = error.message;
  assert.equal(isSupabasePortCollision(error), true);
  assert.equal(extractSupabaseCollisionPort(error), 56940);
});

test("collects published ports independent of Docker host-IP notation", () => {
  const ports = collectDockerPublishedPorts([
    { portBindings: { "5432/tcp": [{ HostIp: "", HostPort: "56940" }] } },
    { portBindings: { "8000/tcp": [{ HostIp: "0.0.0.0", HostPort: "57000-57002" }] } },
    { portBindings: { "80/tcp": [{ HostIp: "::", HostPort: "80" }] } },
    { portBindings: {} },
  ]);
  assert.deepEqual([...ports].sort((left, right) => left - right), [80, 56_940, 57_000, 57_001, 57_002]);
});

test("does not retry a non-port Supabase startup error", async () => {
  let starts = 0;
  let cleanups = 0;
  await assert.rejects(startWithSupabasePortRetries({
    allocatePortBlock: async () => 56_000 + starts * 10,
    start: async () => { starts += 1; throw new Error("migration failed: schema validation"); },
    cleanupFailedAttempt: async () => { cleanups += 1; },
  }), /schema validation/);
  assert.equal(starts, 1);
  assert.equal(cleanups, 0);
});

test("caps collision retries and cleans only before another attempt", async () => {
  let starts = 0;
  let allocations = 0;
  let cleanups = 0;
  await assert.rejects(startWithSupabasePortRetries({
    allocatePortBlock: async (attempted) => {
      const candidate = 56_000 + allocations++ * 10;
      assert.equal(attempted.has(candidate), false);
      return candidate;
    },
    start: async () => {
      starts += 1;
      const error = new Error("ports are not available: listen EADDRINUSE");
      error.code = "EADDRINUSE";
      throw error;
    },
    cleanupFailedAttempt: async () => { cleanups += 1; },
  }), /EADDRINUSE/);
  assert.equal(starts, MAX_SUPABASE_START_ATTEMPTS);
  assert.equal(allocations, MAX_SUPABASE_START_ATTEMPTS);
  assert.equal(cleanups, MAX_SUPABASE_START_ATTEMPTS - 1);
});
