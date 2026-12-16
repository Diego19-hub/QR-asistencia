export type ScannerContextIdentity = {
  companyId: string;
  branchId: string | null;
  authorized: boolean;
  authorizationKey?: string;
};

export type ScannerOperationSnapshot = {
  revision: number;
  scope: string;
};

export type ScannerOperationGuard = {
  revision: number;
  scope: string | null;
  authorized: boolean;
};

export function createScannerOperationGuard(): ScannerOperationGuard {
  return { revision: 0, scope: null, authorized: false };
}

export function updateScannerContext(
  identity: ScannerContextIdentity | null,
  guard: ScannerOperationGuard,
): boolean {
  const scope = identity ? JSON.stringify([identity.companyId, identity.branchId, identity.authorized, identity.authorizationKey ?? ""]) : null;
  if (scope === guard.scope) return false;

  guard.revision += 1;
  guard.scope = scope;
  guard.authorized = identity?.authorized === true;
  return true;
}

export function invalidateScannerContext(guard: ScannerOperationGuard): void {
  guard.revision += 1;
  guard.scope = null;
  guard.authorized = false;
}

export function captureScannerOperation(guard: ScannerOperationGuard): ScannerOperationSnapshot | null {
  if (!guard.authorized || !guard.scope) return null;
  return { revision: guard.revision, scope: guard.scope };
}

export function isCurrentScannerOperation(
  snapshot: ScannerOperationSnapshot | null,
  guard: ScannerOperationGuard,
): boolean {
  return Boolean(snapshot && guard.authorized && snapshot.revision === guard.revision && snapshot.scope === guard.scope);
}
