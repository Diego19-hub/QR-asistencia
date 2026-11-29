# QR-025 — Cierre de seguridad del sistema de correcciones

**Resultado:** revisión focalizada completada; no se confirmó una vía de aplicación unilateral ni se requirió cambio de código o migración. **Producción: NO-GO.**

`PROJECT_STATE.md` no existe. Se usaron las instrucciones del repositorio, `TASKS.md` y los informes QR-020–024 como estado operativo. Se preservaron los cambios locales QR-014–024 en `feature/attendance-record-integrity`.

## Superficie revisada

- `POST /api/attendance/adjustments`: solo inserta una solicitud. La base deriva actor, empleado, snapshot, clasificación y tiempos del servidor.
- `POST /api/attendance/adjustments/[id]/review`: verifica `attendance.review_adjustments` y delega a la RPC de revisión.
- RPC pública `review_attendance_adjustment` y función privada equivalente, incluidos grants heredados y revocación explícita de `service_role`.
- `GET /api/employee/adjustments`, `GET/POST /api/attendance/disputes` y `POST /api/attendance/disputes/[id]/statements`, con las RPC QR-022.
- Tabla/triggers de notificaciones y PATCH propio de lectura QR-024.

La búsqueda de referencias a `attendance_adjustments` en migraciones, handlers y librerías no encontró una operación que copie `proposed_events` a `attendance_events`, `attendance_sessions` o `attendance_breaks`. No hay endpoint/RPC de aplicación. Las otras escrituras de sesiones/eventos pertenecen al flujo normal de asistencia y no consumen propuestas de corrección.

## Controles observados

- INSERT establece `pending`; snapshot de originales y clasificación QR-021 se calculan en el servidor.
- UPDATE/DELETE directos de solicitudes están revocados a `authenticated`; además el trigger protege evidencia, propuesta, clasificación y transiciones. La revisión solo admite `pending → approved|rejected`, con actor autenticado distinto del solicitante y permiso en sucursal.
- `approved` es una revisión administrativa. Endpoint, proyecciones y UI devuelven/presentan `correctionApplied: false` y “no aplicada”.
- La prueba con una cuenta solicita un cambio perjudicial y otra cuenta empresarial lo aprueba: la clase sigue `perjudicial` y eventos, jornada, descansos y snapshots siguen intactos. Por lo tanto, dos cuentas empresariales tampoco aplican el cambio.
- Grants/RLS de eventos, sesiones y descansos niegan DML directo a cuentas de aplicación. El INSERT legítimo de asistencia sigue cubierto por las regresiones QR-014/020.
- Disputas y declaraciones no exponen DML a clientes; triggers rechazan UPDATE/DELETE y no existe endpoint/RPC de cierre. Owner, Admin y Supervisor no pueden cerrar la disputa, alterar declaraciones ni suplantar al trabajador.
- Notificación solo permite al destinatario activo marcar `read_at`; sus filas no contienen estado de consentimiento. Ningún flujo equipara lectura, aprobación, silencio o vencimiento con aceptación.

## Validación

Se ejecutó una vez `npm run test:attendance:adjustments:local`, en Supabase local desechable con las migraciones de la rama:

- `attendance_integrity_test.sql`: 37.
- `attendance_adjustment_safety_test.sql`: 27.
- `schedule_integrity_test.sql`: 40.
- `attendance_immutability_test.sql`: 166.
- `attendance_disputes_test.sql`: 62.
- Concurrencia: 8.

**Total: 332 pgTAP + 8 pruebas de concurrencia, aprobadas.** El runner confirmó la eliminación del stack temporal y la conservación de recursos Docker preexistentes. El E2E autenticado QR-024, 1/1, sigue aplicando porque no se modificó UI/API; no se repitió. Tampoco se repitieron matriz histórica, lint, typecheck ni build por ausencia de cambios de producción.

## Modelo futuro de resolución independiente

Las etapas deben ser registros y permisos distintos:

1. **Revisión administrativa:** `approved` o `rejected` deja constancia de la revisión empresarial; no cambia el resultado laboral.
2. **Declaración del trabajador:** afirmación inicial o aclaración append-only; no es aprobación ni prueba concluyente de consentimiento.
3. **Disputa:** expediente abierto e inmutable que vincula solicitud, snapshot original, clasificación y declaraciones.
4. **Resolución independiente:** decisión motivada de una persona u órgano externo a la empresa y al trabajador, asignado al caso, con facultad acreditada y conflicto de interés verificado. El silencio no constituye consentimiento ni renuncia.
5. **Aplicación efectiva:** paso separado, autorizado por una resolución válida, que materializa una versión derivada del resultado laboral. Nunca modifica ni elimina los eventos originales.

Antes de implementarla, el diseño deberá exigir evidencia verificable de identidad, nombramiento y acreditación de la autoridad (entidad emisora, alcance, vigencia y facultad aplicable); independencia comprobable de las partes; divulgación, detección y recusación documentada de conflictos; asignación de caso sin privilegio global; notificación a ambas partes, acceso a la evidencia pertinente y oportunidad de responder; decisión con motivos, alcance, timestamps y referencias/versiones exactas; y registro append-only de asignación, recusación, actuaciones, resultado, revisión/apelación y cualquier aplicación. La autoridad no debe convertirse en un rol con permisos absolutos ni poder editar la fuente histórica.

El resultado futuro se representaría mediante un ledger/capa derivada versionada con referencias a la evidencia y decisión, y reglas explícitas para recalcular vistas e informes. No se habilitará mientras la identidad/acreditación, independencia, conflictos, procedimiento y auditoría no sean verificables y aprobados.

## Dependencias y estado

- Acceso seguro posterior a la baja del empleado: pendiente. Actualmente las consultas del trabajador exigen vínculo/membresía activa.
- La RPC pública de revisión no concede `EXECUTE` a `service_role`; el endpoint usa la sesión autenticada. Esta auditoría no atribuye una denegación global a `service_role`, que es una identidad privilegiada de infraestructura y requiere gestión fuera de la frontera de roles de aplicación. Un operador privilegiado PostgreSQL puede modificar triggers, grants o datos.
- No se hicieron cambios de código, migraciones, escrituras Git, accesos remotos ni despliegues. `TASKS.md` registra QR-025 como cerrada para el alcance. No se inicia automáticamente 002-D.
