# QR-026 — Horarios históricos y vigencias

**Misión:** 002-D.1
**Rama:** `feature/attendance-record-integrity`
**Estado:** Hecha para el alcance validado en local. **Producción: NO-GO.**

## Hallazgo y arquitectura reutilizada

El modelo ya conserva versiones de `schedule_templates` (`effective_from`, `effective_to`, `revision_of`), asignaciones por empleado con fechas inclusivas, días/descansos programados y snapshots de asistencia con fecha laboral, sucursal, zona horaria, inicio/fin planeados y tolerancias. Las plantillas/días/descansos existentes eran inmutables después de asignarse en UPDATE/DELETE, pero se podían añadir filas; las reglas de descanso referenciadas se podían editar. También se permitía DML directo sobre `schedule_assignments`, y `assign_employee_schedule` aceptaba fechas pasadas. El calendario sustituía una asignación ausente con la sucursal actual del empleado y no indicaba que faltara evidencia.

## Implementación mínima

La migración `20261128120000_protect_schedule_assignment_history.sql` revoca INSERT/UPDATE/DELETE de `authenticated` sobre asignaciones y conserva escritura mediante `assign_employee_schedule`, ahora `SECURITY DEFINER` con `search_path` vacío y revalidación de identidad, permiso `schedules.manage`, empresa y sucursales nueva/anterior. Rechaza inicios anteriores al día local de la sucursal y reemplazos de una asignación que ya cubre el día actual. Las versiones nuevas empiezan en fecha explícita; no hay backfill.

Los triggers existentes ahora bloquean INSERT/UPDATE/DELETE de días y descansos en plantillas ya asignadas. Un trigger congela los campos de `break_rules` referenciadas por asignaciones. La creación normal sigue creando la plantilla, sus días/descansos y reglas antes de asignarla.

`GET /api/schedules/calendar` ahora devuelve estado de evidencia: `available`, `verified_rest_day` o `insufficient_historical_information`; ya no usa la sucursal actual para completar el pasado y muestra los descansos programados y su contexto efectivo. La lista de sucursales activas para el selector conserva su contrato anterior.

## Validación

- `npm run test:attendance:adjustments:local` en Supabase local desechable: **344 pgTAP + 8 concurrencia**, aprobadas; runner verificó limpieza temporal y preservación de recursos Docker existentes.
- `npm run test:security:matrix:local`: **579 pgTAP + 8 concurrencia y matriz Auth/API**, aprobada después de proteger escrituras de asignaciones y validar fechas/calendario. Luego se amplió la protección SQL para inserciones en plantillas asignadas; la suite focalizada final volvió a pasar con los 344 pgTAP.
- `npm run typecheck`, `npm run lint`, `npm run build` (Next.js 16.4.6; 51 rutas), `node --check tests/qr004-auth-matrix.local.integration.mjs` y `git diff --check`: aprobados.
- Casos añadidos/verificados: DML directo denegado; fecha pasada y sustitución mismo día rechazadas; cambio futuro de sucursal con versiones anterior/nueva conservadas; días/descansos y reglas asignadas inmutables; horarios programados/descansos visibles; estado explícito sin evidencia; snapshot intacto; baja lógica conserva asignación.

## Límites

No se atribuyen horarios actuales a fechas anteriores a una asignación conservada. Los periodos previos sin evidencia quedan indeterminados y no se convierten en faltas. La resolución por fecha es diaria; una reasignación de una asignación vigente debe iniciar en fecha futura. Empleados inactivos conservan sus asignaciones, pero el calendario operativo solo enumera empleados activos; el historial de asignaciones se consulta mediante su endpoint autorizado. No incluye festivos, permisos, vacaciones, incapacidades ni faltas.

No se aplicaron cambios en Supabase remoto, no se modificaron eventos de asistencia y no se realizaron escrituras Git, PR, merge ni despliegues.
