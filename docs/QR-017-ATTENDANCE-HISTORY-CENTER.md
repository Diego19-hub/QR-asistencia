# QR-017 — Centro de historial laboral

**Misión:** 002-B.2.1 · **Rama:** `feature/attendance-record-integrity` · **Producción:** NO-GO

## Implementación local

La ruta de asistencias presenta el Centro de historial laboral con su resumen calculado por `/api/attendance/summary`, independiente de la página de tabla. En QR-029 las tarjetas integran las clasificaciones laborales QR-028 (días verificables y exigibles, justificadas, autorizadas/parciales, posibles no confirmadas, incapacidad registrada, no laborables, insuficiencia y contradicción). La asistencia porcentual muestra el valor del servidor, numerador, denominador y exclusiones; `null` y el denominador cero aparecen como no disponibles, mientras los ceros medidos se conservan. El mismo resumen filtrado alimenta el expediente individual.

Los filtros existentes permanecen en el Centro y los cambios actualizan resumen y página. Avanzar de página consulta solo el cursor de registros. Las peticiones anteriores se cancelan al cambiar clave. Errores de recursos no muestran cifras parciales: el resumen ofrece reducir periodo/reintentar y una serie sobre 5,000 grupos explica cómo ampliar agrupación. Se indica el límite de solo lectura de los registros originales y la ausencia de snapshot compartido entre resumen y páginas. El layout se ajustó para evitar desbordamiento horizontal de los tooltips en móviles.

## Evidencia

- `npm run test:e2e:local -- --e2e-grep "Centro de historial conecta filtros"` — PASS, 1/1 E2E con Auth y servidor local, respuestas sintéticas para UI; se recorrieron filtros, métricas cero/null, charts, paginación sin nueva consulta de resumen, respuesta obsoleta, límite de 100,000, acción accesible y anchos de 1,440, 768 y 390 px.
- `npm run test:attendance:history:local` — PASS; migraciones e HTTP/Auth en Supabase local desechable. Resumen con 5,006 jornadas: 14 grupos anuales, 896.7 ms HTTP; EXPLAIN 5.1 ms/5,122 buffers compartidos. El plan usó Seq Scan de sesiones e Index Scan de descansos mediante `attendance_breaks_company_session_idx`.
- `npm run test:attendance` — PASS, 9/9. `npm run lint`, `npm run typecheck`, `npm run build` (Next.js 16.4.6, 45 rutas) y `git diff --check` — PASS, ejecutados secuencialmente.
- Capturas E2E sintéticas: `/private/tmp/qr-017-historial-desktop.png` y `/private/tmp/qr-017-historial-movil.png`.

QR-029 añade validación de correspondencia entre payload SQL y métricas visibles: el porcentaje usa el valor y desglose del servidor; si es `null` o denominador cero se indica el motivo, y los valores cero permanecen cero. Posibles faltas se etiquetan como no confirmadas; incapacidad registrada se separa de una autorización. La cobertura no incluye aceptación operacional/legal: horas extra autorizadas respetan `overtime.manage` y el resumen y las páginas no comparten snapshot transaccional.

## QR-032 — Exportación histórica PDF y Excel

- **Alcance:** el Centro de historial ofrece PDF/Excel para los filtros aplicados (periodo, sucursal, empleado, situación actual activa/inactiva/todos y estado). El portal personal ofrece ambos formatos con identidad derivada de Auth y membresía activa; parámetros de empresa, empleado y sucursal no amplían su alcance.
- **Snapshot:** `attendance_export_snapshot` es `STABLE SECURITY INVOKER` y devuelve en una llamada las sesiones, eventos originales, descansos, horas extra aprobadas, excepciones visibles, métricas de `attendance_labor_history_summary` y hora/cobertura. Conserva RLS y grants del usuario. El rango Histórico deriva su primera fecha dentro de la misma llamada. No devuelve metadata de eventos con secretos ni snapshots de corrección; aclara que revisiones administrativas aprobadas no se aplican.
- **Documentos:** reutiliza PDFKit y ExcelJS. Excel divide jornadas y movimientos en hojas de 500 filas; PDF pagina jornadas, movimientos y excepciones. Texto potencialmente interpretado como fórmula se conserva como texto seguro. Posibles faltas siguen no confirmadas, nulos no se convierten a cero y el porcentaje muestra numerador, denominador y exclusiones. Se incluyen situación actual activa/inactiva, fecha de generación, cobertura, filtros y limitaciones. Los documentos no se declaran certificados o inviolables.
- **Límites y riesgos:** se rechaza el archivo completo (sin salida parcial) sobre 5,000 jornadas, 25,000 movimientos, 10,000 excepciones visibles o los límites del resumen; se solicita reducir periodo/filtros. El portal propio requiere membresía y perfil laboral activos; el acceso seguro tras baja continúa pendiente. No reutiliza una cuota corporativa para el trabajador; los topes por solicitud acotan recursos.
- **Validación:** `npm run test:reports` — 17/17. `npm run test:reports:lease:local` — 18/18 con Supabase/Auth/HTTP local real, exportaciones administrativas y personales PDF/XLSX, aislamiento multiempresa, permisos y limpieza de infraestructura.
- **Checks finales:** `npm run lint`, `npm run typecheck` y `npm run build` — PASS (Next.js 16.4.6, 54 rutas), secuenciales. QR-030 limpieza previa a publicación no se ejecutó. QR-032 queda hecha localmente; Producción permanece NO-GO.
