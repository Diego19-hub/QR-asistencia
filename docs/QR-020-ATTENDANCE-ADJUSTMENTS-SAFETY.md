# QR-020 — Solicitudes seguras de corrección de asistencia

**Estado:** En curso; implementación y validación local de la base de datos completadas. **Producción: NO-GO.**

## Alcance y controles

El alcance cubre `attendance_adjustments`, su auditoría y la RPC `review_attendance_adjustment`. No existe un endpoint HTTP de aplicación ni interfaz propia para correcciones; la superficie vigente es el INSERT REST de la tabla y la RPC PostgREST.

La migración `20261128012228_attendance_adjustment_request_snapshots.sql` añade empleado, IDs de eventos probatorios y una copia inmutable de sesión, eventos originales, descansos y totales. El trigger de inserción deriva empleado y solicitante de la sesión, establece fecha del servidor y estado `pending`, valida motivo, propuesta y permiso sobre la sucursal. FK compuesta retiene la relación empresa-empleado. El trigger de guarda rechaza borrado y cambios a evidencia, propuesta, motivo, solicitante o fecha; solo permite `pending → approved|rejected` a otro usuario autenticado con permiso y alcance de sucursal. La RPC directa conserva esas validaciones. Cada alta y transición pasa por el trigger existente de `audit_log`.

`approved` registra únicamente una revisión: esta etapa no clasifica la severidad de la propuesta ni aplica valores laborales. Ante impacto incierto, la propuesta debe tratarse como potencialmente perjudicial; una aprobación nunca es autorización para modificar la asistencia vigente.

## Evidencia

- `npm run test:attendance:adjustments:local`: Supabase local desechable y migraciones completas; `attendance_integrity_test.sql` 37/37, `attendance_adjustment_safety_test.sql` 18/18, `schedule_integrity_test.sql` 40/40 y `attendance_immutability_test.sql` 148/148; total 243 pgTAP y concurrencia 8/8. Verifica Owner solicitante de ausencia/reducción, solicitud de Admin, Employee sin permiso, autoaprobación denegada, aprobación por otra cuenta sin aplicar cambios, rechazo, solicitud entre sucursales, acceso entre empresas, DML directo, eventos/sesiones/descansos/auditoría y RPC de registro legítima. El runner verificó limpieza del proyecto temporal y conservación de recursos Docker previos.
- `npm run test:security:matrix:local`: suites SQL y matriz HTTP/Auth/RPC existentes en infraestructura local desechable; verificó inserción REST, rechazo por sucursal, lectura del supervisor fuera de alcance, revisión por Owner de otra sucursal, permisos específicos y RPC/auditoría. En ese run se aprobaron 483 aserciones SQL y 8 de concurrencia; después se añadieron dos aserciones SQL para Employee y ambas pasaron en el run enfocado actualizado (243 pgTAP en total). El runner limpió el stack temporal.
- `npm run lint`, `npm run typecheck` y `npm run build`: aprobados; build Next.js 16.4.6 generó 45 rutas.

## Archivos

- Migración nueva: `supabase/migrations/20261128012228_attendance_adjustment_request_snapshots.sql`.
- Pruebas SQL: `supabase/tests/attendance_adjustment_safety_test.sql` y ampliación de `supabase/tests/attendance_immutability_test.sql`.
- Regresión API: `tests/qr004-auth-matrix.local.integration.mjs` usa una identidad Admin sintética para crear la solicitud revisada por Owner; evita el fixture previo con `service_role`, que correctamente no tiene identidad Auth.
- `package.json` añade `test:attendance:adjustments:local`; `TASKS.md` registra QR-020.

## Riesgos y límites

El rol `service_role` hereda permiso `EXECUTE` de la función pública, pero la inserción y RPC se rechazan si `auth.uid()` no existe; pgTAP verificó esta conducta. Operadores privilegiados de PostgreSQL pueden eludir triggers/grants y permanecen dentro de la frontera de confianza de infraestructura. No hay clasificación automática de impacto, resolución independiente, endpoint/UI, disputas ni aplicación efectiva; son trabajo posterior. La migración solo fue aplicada a Supabase local desechable, no a remoto. No se realizaron operaciones Git remotas.

**Siguiente paso:** revisión técnica del diff y de la migración antes de iniciar QR-020.1; mantener Producción en NO-GO.
