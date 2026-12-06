# QR-025 — Cierre de seguridad del sistema de correcciones

**Registro de auditoría original:** revisión focalizada completada; no se confirmó una vía de aplicación unilateral. La política descrita originalmente fue modificada localmente por la enmienda QR-065.4, aprobada por el propietario solo para desarrollo. La revisión jurídica y la autorización comercial siguen pendientes. **Producción: NO-GO.**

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

## Enmienda local QR-065.4 — Acuerdos bilaterales

El propietario aprobó cambiar el contrato interno para permitir aplicar localmente correcciones no disputadas mediante aceptación expresa de ambas partes. Esta enmienda reemplaza la conclusión de diseño anterior que exigía una autoridad independiente para toda aplicación, pero **no** acredita una autoridad ni modifica el tratamiento de las disputas. La revisión jurídica/laboral previa a publicación comercial permanece pendiente.

### Regla y transición

- Una solicitud iniciada por el empleado registra su asentimiento inicial y solo se aplica cuando un Owner autorizado la acepta expresamente.
- Una propuesta iniciada por el Owner registra la iniciativa del Owner y solo se aplica cuando el empleado afectado la acepta expresamente.
- Cada asentimiento queda vinculado en servidor a `proposal_version` y `proposal_hash`. Una versión distinta requiere otra aceptación; una propuesta cuya base de resolución quedó obsoleta se rechaza.
- El rechazo exige motivo; no se puede aceptar después la versión rechazada. Se presenta una propuesta nueva.
- Silencio, lectura, expiración, revisión administrativa `approved` y notificaciones no son consentimiento ni aplicación.
- La disputa bloquea el mecanismo bilateral para la jornada completa. Continúa pendiente definir/acreditar a la autoridad independiente para esos casos; Owner, Supervisor, empleado o dos cuentas de empresa no la sustituyen.

### Persistencia y proyección

La migración local `20261206001000_attendance_correction_agreement_projection.sql` agrega `attendance_correction_responses` y `attendance_correction_resolutions`, ambas con RLS, ledger append-only y auditoría. La resolución guarda propuesta/hash exactos, aceptaciones de ambas identidades, versión laboral, impacto y enlace a la versión anterior. Una reversión crea otra propuesta bilateral y otra resolución, sin sobrescribir versiones.

`private.attendance_correction_feature_config.application_enabled` se inicializa en `false`; no existe permiso de aplicación directa para cuentas de aplicación, `anon` o `service_role`, y la función interna de proyección no tiene `EXECUTE` para esos roles. Para las pruebas, solo el runner E2E local desechable habilita la bandera dentro de esa base efímera. No se habilitó ningún ambiente remoto ni comercial.

`attendance_session_totals` consume la última resolución como proyección; APIs de asistencia e historial personal, resumen/indicadores y export snapshot exponen los valores efectivos junto con el identificador de resolución. El snapshot de exportación sigue siendo una sola llamada RLS-scoped y conserva por separado eventos/descansos originales. Los escáneres Owner/Supervisor/terminal consultan las mismas sesiones y no escriben proyecciones.

Los eventos, sesiones y descansos originales no se actualizan. Una corrección de salida faltante para una sesión `pending_review` puede proyectarse si la secuencia propuesta y evidencia son válidas. Un descanso omitido solo se proyecta cuando hay regla de descanso histórica verificable; sin esa evidencia, la aplicación se bloquea. QR-065.5 incorpora también jornadas declaradas sin sesión original, sin simular eventos QR.

### Cobertura local

`attendance_correction_agreements_test.sql` (38 pgTAP) verifica bandera apagada por defecto, grants/RLS, aplicación solo con aceptación bilateral, aceptación propia no suficiente, rechazo motivado, silencio, disputa que bloquea la jornada completa, versión falsa/obsoleta, reversión versionada, jornada pendiente de revisión, regla histórica para descanso omitido, aislamiento y conservación exacta de sesiones/eventos/descansos y de la instantánea de exportación.

La ejecución local desechable aprobó además las regresiones relacionadas de inmutabilidad y concurrencia: `attendance_integrity_test.sql` 45, `attendance_adjustment_safety_test.sql` 27, `schedule_integrity_test.sql` 63, `attendance_immutability_test.sql` 197, `attendance_disputes_test.sql` 62 y 8 aserciones de concurrencia. El E2E QR-065.4 (1/1) ejercitó envío del empleado, aceptación desde la interfaz Owner, dos reintentos simultáneos con una misma clave, historial personal, movimientos originales intactos, proyección visible y descarga PDF/XLSX. El E2E QR-022 correcciones/disputas (1/1) también pasó con fixtures de jornadas finalizadas. `npm run typecheck`, ESLint focalizado y `git diff --check` aprobaron.

### Estado, límites y reversión

QR-065.4 está **implementada y validada localmente**, no publicada. No se aplicó en Testing/Producción ni se modificaron migraciones históricas. La bandera queda deshabilitada por defecto; cambiarla manualmente mediante PostgreSQL privilegiado sigue siendo una operación de infraestructura y no se ofrece un endpoint de activación.

Casos disputados siguen sin resolver hasta que exista autoridad independiente acreditada, reglas de conflicto/recusación, proceso de impugnación y revisión jurídica. En sesiones con información histórica insuficiente no se inventan horario, descanso ni métricas; la función bloquea los motivos estructurales no interpretables. Operadores PostgreSQL privilegiados permanecen fuera del modelo de roles de aplicación.

## QR-065.5 — Jornada declarada sin sesión ni eventos originales

La migración local `20261206170139_attendance_correction_unrecorded_days.sql` extiende el flujo bilateral existente. Empleado y Owner pueden iniciar una propuesta bajo su identidad autenticada; empresa, alcance y actor se vuelven a comprobar en servidor. La fecha laboral, sucursal, zona horaria, motivo, secuencia propuesta y evidencia disponible quedan vinculados al expediente. La propuesta declara que no existía sesión, evento ni descanso original.

El expediente crea un ancla técnica identificada como `origin_kind=agreed_correction`, no como sesión QR. Triggers impiden añadirle eventos o descansos originales. Un expediente pendiente queda fuera de `attendance_session_totals`, historial, indicadores y exportaciones. Solo una resolución bilateral explícita, vinculada a versión/hash, puede entrar en la proyección compartida; las posteriores reutilizan el mismo caso y agregan resolución versionada. Una llegada de evidencia QR posterior invalida la propuesta obsoleta. La disputa bloquea aplicación y no se ofrece resolución independiente ficticia.

La proyección mantiene la fecha laboral declarada para turnos nocturnos. Los timestamps propuestos requieren zona explícita; si la asignación histórica de zona no se acredita, se informa que la zona actual no prueba el contexto histórico. El Owner puede proponer jornadas bajo el mismo mecanismo, y el empleado debe aceptar la versión exacta. Ninguna ruta fabrica entradas en `attendance_events` o `attendance_breaks`.

El formulario Owner habilita el editor para casos sin sesión y solicita sucursal antes de empleado; así evita borrar accidentalmente esa selección al cambiar de sucursal. La API de detalle administrativa ahora devuelve `sourceKind` de manera explícita además del contexto de sesión y proyección. El portal e historial distinguen “jornada incorporada por corrección acordada · sin evidencia original”; el panel Owner marca “evidencia original no disponible” y separa la declaración de los eventos originales. Historial, calendario, métricas y snapshot PDF/XLSX consumen `attendance_session_totals`/`attendance_export_snapshot` compartidos. La bandera de aplicación sigue apagada por defecto y solo se habilita en la base efímera de E2E.

### Validación local focalizada

`npm run test:attendance:adjustments:local` aprobó 465 pgTAP: integridad 45, seguridad de ajustes 27, horarios 63, inmutabilidad 197, disputas 62 y acuerdos/proyección 71; además 13 aserciones de concurrencia. La suite cubre creación de empleado y Owner, acceso entre empresas, secuencia/descansos, idempotencia, versiones, turno nocturno, llegada de evidencia QR, disputa, proyección y snapshot. Los dos E2E focalizados aprobaron (QR-065.5 y QR-065.4), incluyendo Employee→Owner, propuesta Owner→Employee, aceptación Owner, historial, regresión del acuerdo con sesión original y respuestas PDF/XLSX. `npm run typecheck`, ESLint focalizado, `node --check` y `git diff --check` se ejecutaron al cierre. El runner confirmó que limpió solamente su stack temporal y preservó recursos Docker previos.

QR-065.5 está implementada y validada únicamente en local; no se publicó ni ejecutó contra bases remotas. La zona horaria histórica no acreditable se comunica explícitamente. Revisión jurídica/laboral, habilitación comercial y autoridad independiente para disputas permanecen pendientes. Producción: **NO-GO**.

El rollback debe ser una migración forward: apagar primero `application_enabled`, retirar las rutas/UI de aceptación, cambiar vistas/API a la proyección original y conservar intactos ledgers, auditoría y datos históricos. No borrar resoluciones ni intentar revertir su historial mediante DML.
