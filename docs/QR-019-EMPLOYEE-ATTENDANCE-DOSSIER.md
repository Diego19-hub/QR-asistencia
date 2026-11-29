# QR-019 — Expediente individual de asistencia

## Alcance

El expediente se integra al Centro de historial laboral y puede abrirse desde el selector de empleados, el nombre en la tabla y la ficha administrativa del empleado. Sus secciones reutilizan el resumen SQL individual (`/api/attendance/summary`), la paginación existente, el calendario y el detalle de jornada que devuelve `attendance_events` ordenado por secuencia. QR-029 muestra las métricas de obligaciones del empleado usando los filtros autorizados y valores calculados por servidor, incluidas las posibles faltas como no confirmadas y las categorías de excepción/insuficiencia. El detalle conserva `local_work_date`, zona horaria y horario programado de la sesión; los eventos son exclusivamente de lectura.

Se agregó `GET /api/attendance/employees/[id]`. Resuelve de nuevo `AdminScope`, limita el empleado a la empresa autorizada, valida una sucursal solicitada y devuelve únicamente nombre, número, estado actual, sucursal actual, `hired_on` y límites de fechas laborales consultados en `attendance_sessions`. No devuelve email, RFC, NSS, credenciales ni fecha de creación. La posición no existe en el esquema actual y se informa como no disponible. No se infiere fecha de contratación desde `created_at`.

El Centro de historial y sus rutas actuales admiten propietarios y administradores. Supervisores reciben 403 y no se amplió el producto para ellos: falta una superficie con autorización y alcance multi-sucursal basado en `supervisor_branches`. No deben acceder a registros de otras sucursales mediante el identificador, URL o cursor. Las futuras pantallas de supervisión requieren un diseño separado y pruebas de alcance antes de habilitarse.

## Contexto histórico y limitaciones

El estado y sucursal del encabezado representan la situación actual; la fecha de ingreso viene de `hired_on`. Los extremos de cobertura son fechas de jornadas conservadas, restringidas a la sucursal seleccionada si se aplicó ese filtro. Los horarios originales disponibles provienen de la sesión. La tabla `branches` no conserva una copia histórica de su nombre, por lo que el nombre de sucursal mostrado por el detalle existente es su etiqueta vigente, no una reconstrucción del nombre anterior. Tampoco hay snapshot de puesto ni fuente persistida de contexto adicional por evento. No se inventan estos datos.

El resumen SQL, páginas y detalle se consultan por separado y no comparten snapshot transaccional. Los eventos originales no se editan ni eliminan desde esta interfaz. No se requirió migración.

## Validación

- `npm run test:e2e -- --e2e-grep "expediente|calendario laboral recorre filtros"` — PASS, 5/5 en Supabase desechable: perfil inactivo sintético, aislamiento multiempresa, rechazo de supervisor, teclado/viewport móvil y flujo autenticado de filtros, resumen, calendario, jornadas y detalle de eventos.
- `npm run test:attendance:history:local` — PASS; resumen completo de 5,006 jornadas, travesía de 505 sesiones, filtros activo/inactivo, cursor, aislamiento empresa/sucursal y búsqueda de empleados más allá de 1,000. Medición de esta ejecución: 833.2 ms HTTP y 3.9 ms `EXPLAIN` (muestra local individual). El runner retiró solo su stack temporal y preservó recursos preexistentes.
- `npm run test:attendance` — PASS, 11/11. `npm run lint`, `npm run typecheck` y `npm run build` — PASS; Next 16.4.6 generó 45 rutas. `git diff --check` se valida antes del cierre.

QR-019 permanece En curso hasta revisión. Producción continúa NO-GO.
