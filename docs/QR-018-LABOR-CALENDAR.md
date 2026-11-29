# QR-018 — Calendario laboral

**Misión:** 002-B.2.2 · **Rama:** `feature/attendance-record-integrity` · **Producción:** NO-GO

## Implementación

El Centro de historial incorpora vistas de día, semana, mes y año. Usa el Route Handler existente `/api/attendance/summary` y su RPC combinada `attendance_labor_history_summary` (que conserva las métricas de sesión de `attendance_history_summary`), aplicando los mismos filtros autenticados de empresa, sucursal, empleado, estado de empleado y estado de asistencia. No se creó endpoint ni se usan credenciales `service_role` en la lectura. Las obligaciones y sus límites se documentan en [QR-028](QR-028-ATTENDANCE-ABSENCE-CLASSIFICATION.md).

El calendario agrega por `local_work_date`; la vista anual agrupa por mes. La selección de una fecha aplica el periodo diario a los filtros existentes, reinicia el cursor y abre los registros paginados con el mismo alcance. Navegación y selección son controles de botón accesibles por teclado. Fechas futuras y sin registros se rotulan por separado; las fechas vacías no son faltas. El calendario no modifica eventos originales.

Las celdas superponen las series de sesiones y `labor_series` del endpoint, sin recalcular reglas: muestran jornadas programadas/exigibles, asistencias, posibles faltas no confirmadas, justificadas, autorizadas/parciales, incapacidades registradas, días no laborables, información insuficiente y contradicciones. El detalle accesible nombra expresamente las categorías y aclara que una fecha sin evidencia no equivale a falta. Las incapacidades no se convierten en autorizaciones. Errores y límites de cualquiera de las series no muestran datos parciales. Las solicitudes de calendario cancelan respuestas anteriores al cambiar filtros/vista y reutilizan el resumen principal si la clave de consulta coincide.

## Validación

- `npm run test:attendance` — PASS, 11/11, incluidos febrero bisiesto, límites de mes/año, semanas cruzadas y desplazamientos.
- `npm run test:e2e:local -- --e2e-grep "calendario laboral recorre filtros"` — PASS, recorrido autenticado real de frontend, Auth y Supabase local con un registro sintético limitado al proyecto desechable: filtros de sucursal/empleado/estado/periodo, navegación mes/semana/año, selección, paginación del día y detalle con retardo verificable. No se interceptaron las APIs.
- `npm run test:e2e:local -- --e2e-grep "Centro de historial conecta filtros"` — PASS, 1/1, regresión de límites/respuestas obsoletas/teclado/responsive con respuestas sintéticas.
- `npm run test:attendance:history:local` — PASS. El runner cubrió el nuevo `late_sessions` y denominador; el resumen de 5,006 jornadas y aislamiento multiempresa/sucursal pasaron. Medición observada: 757.1 ms HTTP; `EXPLAIN` 4.0 ms y 5,122 buffers compartidos (muestra local individual).
- `npm run test:attendance` — PASS, 11/11. `npm run lint`, `npm run typecheck`, `npm run build` (45 rutas) y `git diff --check` — PASS, secuenciales.

Capturas locales del Centro con datos sintéticos: [escritorio](/private/tmp/qr-017-historial-desktop.png) y [móvil](/private/tmp/qr-017-historial-movil.png).

No se usó Supabase remoto. Persisten las limitaciones del resumen/páginas con snapshots independientes y la falta de calendario de obligaciones laborales; no se infieren faltas, fines de semana laborables, festivos ni ausencias. QR-018 queda En curso hasta revisión/aceptación; Producción permanece NO-GO.
