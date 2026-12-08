export const MAX_SUPABASE_START_ATTEMPTS = 3;

const portCollisionPatterns = [
  /\bEADDRINUSE\b/i,
  /\baddress already in use\b/i,
  /\bport is already allocated\b/i,
  /\bports? (?:is|are) not available\b/i,
  /\bfailed to bind host port\b/i,
  /\bbind for [^\s]+ failed: port is already allocated\b/i,
];

export function isSupabasePortCollision(error) {
  if (error?.code === "EADDRINUSE") return true;
  const diagnostic = [error?.message, error?.sanitizedDiagnostic, error?.stderr, error?.stdout]
    .filter((value) => typeof value === "string")
    .join("\n");
  return portCollisionPatterns.some((pattern) => pattern.test(diagnostic));
}

export function extractSupabaseCollisionPort(error) {
  const diagnostic = [error?.message, error?.sanitizedDiagnostic]
    .filter((value) => typeof value === "string")
    .join("\n");
  const match = diagnostic.match(/(?:0\.0\.0\.0|127\.0\.0\.1|\[::\]|::):(\d{2,5})(?:\/|\b)/)
    ?? diagnostic.match(/\bport\s+(\d{2,5})\b/i);
  return match ? Number(match[1]) : null;
}

export function collectDockerPublishedPorts(containers) {
  const ports = new Set();
  for (const container of containers) {
    for (const bindings of Object.values(container.portBindings ?? {})) {
      for (const binding of bindings ?? []) {
        const match = String(binding.HostPort ?? "").match(/^(\d+)(?:-(\d+))?$/);
        if (!match) continue;
        const first = Number(match[1]);
        const last = Number(match[2] ?? match[1]);
        for (let port = first; port <= last; port += 1) ports.add(port);
      }
    }
  }
  return ports;
}

/**
 * Retries only an identified host-port bind collision. The caller owns the
 * candidate allocation and must clean up resources from the failed start
 * before this helper asks for another candidate.
 */
export async function startWithSupabasePortRetries({
  allocatePortBlock,
  start,
  cleanupFailedAttempt,
  onRetry = () => {},
  maxAttempts = MAX_SUPABASE_START_ATTEMPTS,
}) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > MAX_SUPABASE_START_ATTEMPTS) {
    throw new RangeError(`maxAttempts must be between 1 and ${MAX_SUPABASE_START_ATTEMPTS}`);
  }
  if (typeof allocatePortBlock !== "function" || typeof start !== "function" || typeof cleanupFailedAttempt !== "function") {
    throw new TypeError("port retry requires allocator, start, and failed-attempt cleanup functions");
  }

  const attemptedBlocks = new Set();
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const basePort = await allocatePortBlock(attemptedBlocks);
    if (!Number.isInteger(basePort) || basePort < 1 || basePort > 65_526 || attemptedBlocks.has(basePort)) {
      throw new Error("Supabase port allocator returned an invalid or previously attempted block");
    }
    attemptedBlocks.add(basePort);
    try {
      return await start(basePort, { attempt, maxAttempts });
    } catch (error) {
      if (!isSupabasePortCollision(error) || attempt === maxAttempts) throw error;
      await cleanupFailedAttempt({ basePort, attempt });
      await onRetry({ basePort, attempt, maxAttempts, collisionPort: extractSupabaseCollisionPort(error) });
    }
  }

  throw new Error("Supabase port retry loop ended without a result");
}
