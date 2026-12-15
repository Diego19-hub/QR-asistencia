import "server-only";

export function logCompanyCreationFailure(phase: "rpc" | "registration_action" | "authenticated_action", code?: string) {
  const safeCode = code && /^[A-Z0-9_]{1,12}$/.test(code) ? code : "UNEXPECTED";
  console.error("company_creation_failed", { phase, code: safeCode });
}
