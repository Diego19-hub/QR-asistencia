# QR-016 — Motor de estadísticas históricas

**Misión:** 002-B.1.3 · **Rama:** `feature/attendance-record-integrity` · **Producción:** NO-GO

## Implementación

`GET /api/attendance/summary` valida el mismo alcance administrativo y filtros que el historial y ejecuta `public.attendance_history_summary` con el cliente autenticado. La función es `SECURITY INVOKER`; consulta la vista `attendance_session_totals` (`security_invoker`) y respeta grants/RLS. No usa `service_role` ni realiza lecturas/escrituras remotas. Empresa, intervalo `local_work_date`, sucursal, empleado, estado actual del empleado y estado de asistencia se aplican antes de agregar. La agrupación admite día, semana ISO, mes y año.

**Extensión QR-028:** el endpoint conserva esa agregación para métricas de sesiones, pero ahora la invoca dentro de `attendance_labor_history_summary`, que agrega los días de obligación conservados desde asignaciones, excepciones y snapshots. La fecha inicial por defecto se determina con `attendance_history_first_date` para incluir asignaciones anteriores al primer fichaje. Ver [QR-028](QR-028-ATTENDANCE-ABSENCE-CLASSIFICATION.md) para categorías, fórmula de asistencia y límites.

La respuesta incluye fecha de cálculo, cobertura real del subconjunto, filtros aplicados, métricas y series. No intenta compartir una instantánea con las páginas del historial. En la función base de sesiones, `absences` y `attendance_percentage` son `null`; QR-028 agrega `attendance_percentage` únicamente cuando la evidencia de obligaciones permite calcular un denominador confiable.

## Definiciones y permisos

- Asistencia registrada: sesión con `started_at`.
- Completa: sesión cerrada sin descanso incompleto. Incompleta: sesión abierta o con descanso marcado incompleto. Una sesión sin horario puede estar completa, aunque la clasificación de la tabla la identifique aparte.
- Trabajo: `effective_work_minutes`; descansos: `all_break_minutes`.
- Excedente detectado: minutos de la vista para jornadas cerradas. Horas extra autorizadas: suma de autorizaciones `approved`.
- Puntualidad: solo cuenta sesiones con `scheduled_start_at` y `late_tolerance_minutes` persistidos. Reporta denominador, exclusiones sin horario/tolerancia y porcentaje; no reinterpreta tolerancias actuales.
- `overtime_authorizations` conserva su RLS `overtime.manage`. Para usuarios sin ese permiso el total autorizado y la serie devuelven `null` con motivo; no se presenta como cero.

## Recursos, concurrencia e índices

La RPC acota el conjunto agregado a 100,000 filas: al excederlo devuelve `resource_limit`/HTTP 503, sin métricas parciales. Cada serie admite hasta 5,000 grupos; si los supera, los totales siguen completos y la serie devuelve estado `resource_limit` con lista vacía, nunca buckets parciales. Errores de cancelación/recursos también se exponen como estado explícito.

La lectura puede diferir entre el resumen y la tabla: cada HTTP request tiene su propio snapshot PostgreSQL. Una inserción/actualización concurrente puede aparecer solo en una de ellas; la paginación ya documenta su propia semántica de cursor. No se promete snapshot compartido.

El índice existente `attendance_sessions_company_date (company_id, local_work_date, employee_id)` se conserva. `EXPLAIN (ANALYZE, BUFFERS)` sobre el view usó scan secuencial de sesiones para el rango sintético amplio (alta selectividad), por lo que no se añadió otro índice de sesiones. El plan identificó búsqueda repetida de descansos; se añadió `attendance_breaks_company_session_idx (company_id, session_id)`.

Medición orientativa con 5,006 sesiones sintéticas: antes del índice, bitmap heap scan de descansos, 10,132 buffers compartidos y 6.0 ms de ejecución; después, index scan compuesto, 5,122 buffers y 3.9 ms. La llamada HTTP de resumen tardó 804.3 ms. Son muestras individuales locales, sin baseline controlada ni extrapolación a producción.

## Validación

`npm run test:attendance:history:local` — PASS en Supabase local desechable: 505 registros y 5,006, más de 5,000 días, fechas nocturnas, jornadas abiertas, descanso, horarios/tolerancias históricos, extras autorizadas/detectadas, empleado activo/inactivo, filtros de empresa/sucursal/estado, cuatro agrupaciones, límite de series sin cifras parciales, aislamiento, consistencia con `attendance_session_totals`, concurrencia resumen/paginación y RLS de horas extra. El runner limpió su proyecto y verificó que recursos Docker previos permanecieran.

`npm run test:attendance` — 8/8; lint, typecheck y build Next.js 16.4.6 — PASS, ejecutados secuencialmente.

## Limitaciones

- No se probó el límite de 100,000 sesiones ni la cancelación por timeout a escala.
- Sin denominador de jornadas exigibles no hay faltas ni porcentaje de asistencia.
- Usuarios sin `overtime.manage` no ven el total autorizado.
- Los agregados no conservan una instantánea común entre paginación y resumen.
- No hay benchmark sostenido sobre volúmenes de producción.
