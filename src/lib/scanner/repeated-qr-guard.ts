export type RepeatedQrGuard = {
  lastRegisteredToken: string | null;
  manualRearmAuthorized: boolean;
};

export function createRepeatedQrGuard(): RepeatedQrGuard {
  return { lastRegisteredToken: null, manualRearmAuthorized: false };
}

export function shouldIgnoreQrToken(token: string, guard: RepeatedQrGuard): boolean {
  return token === guard.lastRegisteredToken && !guard.manualRearmAuthorized;
}

export function consumeQrScan(_token: string, guard: RepeatedQrGuard): void {
  guard.manualRearmAuthorized = false;
}

export function recordQrMovement(token: string, guard: RepeatedQrGuard): void {
  guard.lastRegisteredToken = token;
  guard.manualRearmAuthorized = false;
}

export function authorizeManualQrRearm(guard: RepeatedQrGuard): void {
  guard.manualRearmAuthorized = true;
}
