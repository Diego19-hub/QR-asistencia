# QR-014 — Integridad de registros originales de asistencia

**Misión:** 002-A.3 — Consolidación de pruebas de inmutabilidad

**Estado:** En curso; se cerró la etapa de pruebas directas.

**Rama/base:** `feature/attendance-record-integrity` / `f5129c5`.

## Evidencia

Comando ejecutado en un Supabase local desechable:

```bash
node tests/qr004-auth-matrix.local.integration.mjs --attendance-immutability-only
```

Resultado: `attendance_integrity_test.sql` 37/37, `schedule_integrity_test.sql` 40/40 y `attendance_immutability_test.sql` 117/117 pgTAP. El runner también ejecutó ocho comprobaciones de concurrencia con dos sesiones PostgreSQL autenticadas. El evento y sesión originales quedaron únicos; el reintento devolvió el mismo ID y timestamp.

La nueva prueba incluye Owner, Admin, Supervisor, Employee y `anon`; compara el contenido de eventos, sesión, descansos y auditoría tras cada denegación; verifica el flujo autorizado completo `clock_in → break_start → break_end → clock_out`; prueba replay idempotente, baja lógica del empleado y bloqueo de cambios retroactivos sobre la asignación y el día de horario ya asignados. Los fixtures pgTAP terminan con `ROLLBACK`; los fixtures de concurrencia quedan solo en el stack temporal que elimina el runner, que verifica y conserva los recursos Docker preexistentes.

## CI

La suite pgTAP está añadida a `generalSuites` en `tests/qr004-auth-matrix.local.integration.mjs`. GitHub Actions ya ejecuta `npm run test:security:matrix:local`, por lo que CI ejecutará la suite y la comprobación concurrente dentro del stack temporal existente. La configuración está inspeccionada; esta rama todavía no tiene una ejecución de CI publicada.

## Hallazgos y límites

- No se confirmaron escrituras DML directas de usuarios de aplicación sobre `attendance_events`, `audit_log`, `attendance_sessions` o `attendance_breaks`. No se requieren migraciones SQL para lo evaluado.
- En el clock-in simultáneo con la misma clave, un solicitante puede recibir `23505` por la restricción única mientras el ganador confirma. Reintentar la misma clave recupera el evento original sin duplicar sesión, evento ni timestamp. La experiencia del primer intento fallido queda como riesgo de concurrencia de aplicación.
- La matriz cubre roles de aplicación (`authenticated`) y `anon`. `service_role`, propietarios de PostgreSQL y administradores privilegiados pueden eludir RLS o modificar datos según sus privilegios; no forman parte de la garantía de inmutabilidad frente a usuarios de aplicación y deben limitarse y auditarse operacionalmente.
- No se probaron modificaciones ejecutadas por `service_role`/DBA, flujos de corrección administrativa futuros ni aceptación física QR/PIN.

Producción continúa **NO-GO**.
