import { z } from "zod";

import { apiError, resolveAdminScope, scopeError } from "@/lib/admin/scope";

const idSchema = z.string().uuid();

/** Returns only the non-sensitive, current employee facts needed by the attendance dossier. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const result = await resolveAdminScope(request);
  if (!result.ok) return scopeError(result);
  const { scope } = result;
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return apiError("invalid_employee_id", "El identificador de empleado no es válido.", 400);

  const branchId = new URL(request.url).searchParams.get("branchId");
  if (branchId && !idSchema.safeParse(branchId).success) return apiError("invalid_branch", "La sucursal seleccionada no es válida.", 400);
  if (branchId) {
    const { data: branch, error } = await scope.supabase.from("branches").select("id").eq("company_id", scope.company.companyId).eq("id", branchId).maybeSingle();
    if (error) return apiError("attendance_dossier_lookup_failed", "No fue posible validar el alcance de la sucursal.", 503);
    if (!branch) return apiError("attendance_branch_forbidden", "La sucursal no pertenece a esta empresa.", 403);
  }

  const { data: employee, error } = await scope.supabase.from("employees")
    .select("id,employee_number,first_name,last_name,active,branch_id,hired_on")
    .eq("company_id", scope.company.companyId).eq("id", id).maybeSingle();
  if (error) return apiError("attendance_dossier_lookup_failed", "No fue posible cargar el expediente laboral.", 503);
  if (!employee) return apiError("employee_not_found", "No se encontró el empleado.", 404);

  const [branchResult, firstResult, lastResult] = await Promise.all([
    employee.branch_id
      ? scope.supabase.from("branches").select("id,name,active").eq("company_id", scope.company.companyId).eq("id", employee.branch_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    (() => {
      let query = scope.supabase.from("attendance_session_totals").select("local_work_date").eq("company_id", scope.company.companyId).eq("employee_id", id);
      if (branchId) query = query.eq("branch_id", branchId);
      return query.order("local_work_date", { ascending: true }).order("session_id", { ascending: true }).limit(1).maybeSingle();
    })(),
    (() => {
      let query = scope.supabase.from("attendance_session_totals").select("local_work_date").eq("company_id", scope.company.companyId).eq("employee_id", id);
      if (branchId) query = query.eq("branch_id", branchId);
      return query.order("local_work_date", { ascending: false }).order("session_id", { ascending: false }).limit(1).maybeSingle();
    })(),
  ]);
  if (branchResult.error || firstResult.error || lastResult.error) return apiError("attendance_dossier_lookup_failed", "No fue posible consultar la cobertura laboral.", 503);

  return Response.json({
    item: {
      id: employee.id,
      employeeNumber: employee.employee_number,
      name: `${employee.first_name} ${employee.last_name}`,
      active: employee.active,
      currentBranch: branchResult.data ? { id: branchResult.data.id, name: branchResult.data.name, active: branchResult.data.active } : null,
      hiredOn: employee.hired_on,
      position: null,
      coverage: { firstWorkDate: firstResult.data?.local_work_date ?? null, lastWorkDate: lastResult.data?.local_work_date ?? null },
    },
  }, { headers: { "Cache-Control": "no-store, private" } });
}
