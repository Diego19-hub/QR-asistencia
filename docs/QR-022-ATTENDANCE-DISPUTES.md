# QR-022 — Disputas seguras del trabajador

**Estado:** En curso; base de datos y API implementadas y validadas localmente. **Producción: NO-GO.**

## Implementación

La migración `20261128021500_attendance_disputes.sql` añade `attendance_disputes`, ligada de forma única a una solicitud de QR-020, y `attendance_dispute_statements` para la declaración inicial y aclaraciones posteriores. La base toma del registro original empresa, empleado, sucursal, solicitud y snapshot QR-020/021. Actor, estado `open` y timestamps son del servidor. La evidencia queda congelada y las declaraciones no se pueden editar ni borrar. Hay una sola disputa por solicitud e idempotencia por identificador de petición; se limita a 10 actuaciones por usuario cada 15 minutos y a 2,000 caracteres por declaración.

`GET /api/attendance/disputes?adjustmentId=...` permite consultar la vista previa autorizada de una solicitud y, después de disputar, su evidencia y declaraciones. `POST /api/attendance/disputes` abre la disputa; `POST /api/attendance/disputes/[id]/statements` añade una aclaración. Las RPC validan nuevamente la identidad. Las respuestas no revelan si existe una solicitud fuera del alcance. No se exponen tablas directamente; un proyector descarta propuestas con campos no reconocidos. Se auditan apertura y nuevas declaraciones con actor e identificadores, sin duplicar el texto personal de la declaración en `audit_log`.

## Permisos efectivos

| Actor | Consulta | Presenta/aclare | Modifica/cierra |
|---|---|---|---|
| Empleado activo vinculado | Solo su identidad laboral | Sí, solo sus solicitudes | No |
| Owner/Admin/Supervisor | Solo `attendance.read` en empresa/sucursal autorizada | No | No |
| `anon` | No | No | No |
| `service_role` de aplicación | Sin grants de tabla ni EXECUTE en estas RPC | No | No |

La declaración del empleado y la aprobación administrativa no constituyen consentimiento, resolución independiente ni aplicación. Todas las disputas permanecen abiertas; no hay RPC/endpoint de cierre ni aplicación laboral. Restricciones FK `RESTRICT` y baja lógica conservan los registros. Tras la baja, el acceso del exempleado se deniega; un mecanismo seguro de acceso posterior queda pendiente. Un superusuario u operador privilegiado de PostgreSQL puede alterar esquema, grants o triggers: queda fuera del límite de las cuentas de aplicación y requiere controles operativos.

## Validación ejecutada

- `npm run test:attendance:adjustments:local`: suite actualizada **318 pgTAP y 8/8 concurrencia**, incluyendo la suite de disputas (48 aserciones) y regresiones QR-020/021. La ejecución anterior de la matriz integral fue de 556 pgTAP antes de estas cuatro aserciones añadidas para el listado de trabajador.
- `npm run test:security:matrix:local`: **556 pgTAP, 8/8 concurrencia y matriz HTTP/Auth/PostgREST aprobadas**. Incluye disputa propia y consulta previa, aclaraciones idempotentes, duplicados/concurrencia, antifalsificación, alcance de empresa/sucursal, baja lógica y conservación de eventos, jornadas, descansos y auditoría. La pila desechable se limpió y los recursos Docker preexistentes se conservaron.
- `npm run lint`, `npm run build` (Next.js 16.4.6; 46 páginas) y `npm run typecheck`: aprobados, secuencialmente.
- No se consultó ni modificó Supabase remoto. No hubo cambios de Git remoto, commit, publicación ni despliegue.

La etapa no incluye interfaz, notificaciones, autoridad independiente, resolución, cierre, ni aplicación efectiva. La consulta administrativa expone solo la proyección autorizada; la gestión de retención y acceso posterior a la baja aún requiere diseño. No asumir que silencio, expiración o estado administrativo equivalen a consentimiento.

**Siguiente paso:** diseñar y revisar el mecanismo de resolución independiente y acceso posterior a la baja antes de habilitar una transición de cierre o aplicación. Mantener Producción en **NO-GO**.
