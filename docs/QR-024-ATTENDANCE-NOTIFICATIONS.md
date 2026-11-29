# QR-024 — Notificaciones internas de correcciones y disputas

**Estado:** alcance implementado y validado localmente. **Producción: NO-GO.** No se ejecutaron operaciones remotas ni Git de publicación.

## Alcance

Se añadió una bandeja interna para trabajadores y usuarios administrativos autorizados. Las notificaciones se generan en la misma transacción que los eventos protegidos de `attendance_adjustments`, `attendance_disputes` y `attendance_dispute_statements`:

- Solicitud creada: trabajador activo afectado y miembros administrativos autorizados para revisar en la empresa/sucursal.
- Revisión administrativa: trabajador activo afectado y otros miembros autorizados para revisar.
- Disputa o aclaración: miembros con `attendance.read` dentro de la empresa y sucursal afectadas.

Se reutilizan las filas y RPC de QR-020/022 como fuente de detalle e historial. No se replica auditoría ni texto de declaraciones, motivos, propuestas o secretos en la bandeja. Cada aviso conserva referencia a la actuación que lo originó. La restricción única por destinatario, tabla, evento y referencia evita duplicados por reintentos.

## API

- `GET /api/attendance/notifications?filter=all|unread&page=1&pageSize=20`: lista paginada, contador no leído y enlaces al detalle. El máximo de página es 50.
- `PATCH /api/attendance/notifications/{id}`: marca como leída una notificación propia.
- `POST /api/attendance/notifications/read-all`: marca las notificaciones visibles y no leídas del usuario actual.

La API usa la sesión Supabase; no recibe identidad, empresa, destinatario ni permiso para decidir el acceso. El detalle se vuelve a autorizar mediante los endpoints/RPC de solicitudes y disputas ya existentes.

## Persistencia y autorización

La migración `20261128034454_attendance_notifications.sql` añade `attendance_notifications`, índices, RLS y triggers transaccionales. El destinatario se determina desde la identidad laboral activa o membresía activa, rol, permiso vigente y alcance de sucursal. Los avisos administrativos dejan de ser legibles al perder su permiso; los avisos del trabajador requieren vínculo/membresía activos. `authenticated` solo tiene `SELECT` y `UPDATE`; no puede crear ni eliminar. Un trigger de base solo acepta la transición de lectura `NULL → timestamp` por el destinatario autenticado y genera el tiempo en servidor.

Marcar como leído solo modifica la bandeja: no acepta propuestas, no cierra disputas y no altera eventos, sesiones, descansos ni resultados laborales. No se habilita acceso tras baja, resolución independiente o aplicación de correcciones.

## Interfaz y archivos

- `src/components/notifications/attendance-notification-center.tsx`: lista, contador, filtros, paginación, manejo de estados y acciones de lectura.
- `src/app/(admin)/admin/notificaciones/page.tsx`, `src/components/admin/admin-shell.tsx`: centro y acceso de navegación administrativa.
- `src/components/employee/employee-portal.tsx`: tab Notificaciones en el portal.
- `src/app/api/attendance/notifications/**`: API protegida.
- `tests/e2e/attendance-corrections-disputes-real.spec.ts`: extensión de recorrido E2E local autenticado.
- `supabase/tests/attendance_disputes_test.sql`: permisos, privacidad, destinatarios, aislamiento de empresa/sucursal, revocación, idempotencia y marcado propio; ahora 62 aserciones, incluyendo pruebas de QR-022.
- `TASKS.md`: evidencia y estado de QR-024.

## Validación

- `npm run test:attendance:adjustments:local`: 332 pgTAP (37 + 27 + 40 + 166 + 62) y 8 aserciones de concurrencia. Runner desechable; confirmó que preservó recursos Docker preexistentes.
- `npm run test:e2e -- --e2e-grep 'corrección y disputa recorren'`: 1/1 E2E autenticada con Auth, Supabase y Next locales; valida avisos de solicitud, revisión, disputa y aclaración, lectura individual/total y apertura de detalle.
- `npm run lint`: aprobado.
- `npm run typecheck`: aprobado.
- `npm run build`: aprobado con Next.js 16.4.6; 51 páginas/rutas.

## Riesgos y estado

No hay backfill inicial: la bandeja informa eventos posteriores a la instalación de esta migración. Tampoco hay correo, SMS, WhatsApp, notificaciones push, colas, WebSockets ni realtime. El sistema no promete entrega fuera de las transacciones de base de datos. Usuarios desactivados y empleados desvinculados no conservan acceso a la bandeja. Las notificaciones no son un registro legal autónomo; el historial autorizado continúa siendo la fuente de actuaciones.

No existe `PROJECT_STATE.md`; se usaron `TASKS.md` y los informes QR-020–023 como estado operativo. No se realizaron commit, push, PR, merge, despliegue ni cambios remotos. Producción continúa **NO-GO**.
