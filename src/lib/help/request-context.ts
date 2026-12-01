import "server-only";

import { createHash } from "node:crypto";
import { cookies } from "next/headers";

import type { HelpAccess, HelpRole } from "@/lib/help/manual-assistant";
import { createClient } from "@/lib/supabase/server";

type Membership = { id: string; company_id: string; role: string };
export type HelpRequestContext = { access: HelpAccess; scopeToken: string; authenticated: boolean };
export type HelpDiagnosticContext = HelpRequestContext & {
  supabase?: Awaited<ReturnType<typeof createClient>>;
  userId?: string;
  companyId?: string;
  membershipId?: string;
  role?: HelpRole;
  supervisorBranchIds?: string[];
};

const permissionRoutes: Array<[string, string]> = [
  ["company.read", "/admin"],
  ["company.manage", "/admin/configuracion"],
  ["employees.read", "/admin/empleados"],
  ["schedules.manage", "/admin/horarios"],
  ["attendance.read", "/admin/asistencias"],
  ["reports.read", "/admin/reportes"],
  ["overtime.manage", "/admin/horas-extra"],
  ["devices.manage", "/admin/supervisores"],
  ["attendance.scan", "/scanner"],
];

function scopeToken(value: string) {
  return createHash("sha256").update(`help-context-v1:${value}`).digest("hex");
}

function publicContext(identity = "public", authenticated = false): HelpDiagnosticContext {
  return {
    access: { role: "public", allowedRoutes: ["/login", "/seleccionar-empresa", "/terminal"] },
    scopeToken: scopeToken(identity),
    authenticated,
  };
}

/** Resolves only the active, authenticated membership; a missing or ambiguous scope fails closed. */
async function resolveHelpRequestContextInternal(): Promise<HelpDiagnosticContext> {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return publicContext();

  const { data, error } = await supabase.from("company_memberships")
    .select("id,company_id,role").eq("user_id", auth.user.id).eq("active", true);
  if (error) return publicContext("context-unavailable", true);
  const memberships = (data ?? []) as Membership[];
  if (!memberships.length) return publicContext(`authenticated:${auth.user.id}`, true);

  const selectedId = (await cookies()).get("qr_active_membership_id")?.value;
  const selected = selectedId ? memberships.find((item) => item.id === selectedId) : null;
  const membership = selected ?? (memberships.length === 1 ? memberships[0] : null);
  if (!membership) return publicContext(`unselected:${auth.user.id}`, true);

  const role = membership.role as HelpRole;
  if (!["owner", "admin", "supervisor", "employee"].includes(role)) {
    return publicContext(`invalid-role:${auth.user.id}:${membership.id}`, true);
  }

  const allowedRoutes: string[] = [];
  let supervisorBranchIds: string[] = [];
  if (role === "owner" || role === "admin") {
    const checks = await Promise.all(permissionRoutes.map(async ([permission, route]) => {
      const result = await supabase.rpc("current_user_has_company_permission", {
        p_company_id: membership.company_id,
        p_permission: permission,
      });
      return { route, allowed: !result.error && result.data === true, failed: Boolean(result.error) };
    }));
    if (checks.some((item) => item.failed)) return publicContext(`permission-unavailable:${auth.user.id}:${membership.id}`, true);
    allowedRoutes.push(...checks.filter((item) => item.allowed && item.route !== "/scanner").map((item) => item.route));
    if (allowedRoutes.includes("/admin/configuracion")) {
      allowedRoutes.push("/admin/configuracion#asistencia", "/admin/configuracion#avanzada");
    }
  } else if (role === "supervisor") {
    const permission = await supabase.rpc("current_user_has_company_permission", {
      p_company_id: membership.company_id,
      p_permission: "attendance.scan",
    });
    if (permission.error) return publicContext(`permission-unavailable:${auth.user.id}:${membership.id}`, true);
    if (permission.data === true) {
      const store = await cookies();
      const deviceToken = store.get(`qr_device_${membership.company_id}`)?.value ?? null;
      const scanner = await supabase.rpc("get_supervisor_scanner_context", {
        p_company_id: membership.company_id,
        p_device_token: deviceToken,
      });
      const scannerContext = scanner.data as { authorized?: unknown; branches?: unknown } | null;
      if (!scanner.error && scannerContext?.authorized === true && Array.isArray(scannerContext.branches) && scannerContext.branches.length > 0) {
        allowedRoutes.push("/scanner");
        supervisorBranchIds = scannerContext.branches.flatMap((branch) =>
          branch && typeof branch === "object" && typeof (branch as { id?: unknown }).id === "string"
            ? [(branch as { id: string }).id]
            : [],
        );
      }
    }
  } else if (role === "employee") {
    // The active employee membership is enough to show generic self-service
    // instructions. The destination route independently validates the linked
    // employee profile and never exposes another person's record.
    allowedRoutes.push("/mi-qr");
  }

  const identity = `${auth.user.id}:${membership.id}:${membership.company_id}:${role}:${allowedRoutes.slice().sort().join(",")}`;
  return {
    access: { role, allowedRoutes }, scopeToken: scopeToken(identity), authenticated: true,
    supabase, userId: auth.user.id, companyId: membership.company_id, membershipId: membership.id,
    role, supervisorBranchIds,
  };
}

/** Identity/permission lookup failures must never grant private help content. */
export async function resolveHelpRequestContext(): Promise<HelpRequestContext> {
  try {
    const context = await resolveHelpRequestContextInternal();
    return { access: context.access, scopeToken: context.scopeToken, authenticated: context.authenticated };
  } catch {
    return publicContext("context-unavailable", true);
  }
}

/** Private server scope for read-only diagnostics; never serialize this object. */
export async function resolveHelpDiagnosticContext(): Promise<HelpDiagnosticContext> {
  try {
    return await resolveHelpRequestContextInternal();
  } catch {
    return publicContext("context-unavailable", true);
  }
}

