# Medición de rendimiento

La fase 2 de QR-009 registró 100 muestras Chrome/Playwright en build/servidor de producción local y tres cardinalidades SQL sintéticas. Incluye login móvil y conteos de validez por métrica. La caché HTTP quedó deshabilitada por el guard de origen basado en `browserContext.route`; las muestras repetidas no son cache hits. El protocolo y las cifras se conservan en esta nota y el cierre se resume en [TASKS.md](../TASKS.md). Lighthouse no está instalado; no se agregó dependencia. No se justificó ni realizó optimización. No presentar mediciones locales/emuladas como métricas de Producción.

## Carga y experiencia de página

- Usa Lighthouse (modo y versión registrados) sobre rutas representativas: login, panel, listado/reportes, `/scanner` y `/mi-qr`.
- Registra LCP, INP, CLS, TTFB y tamaño de transferencia. Para Core Web Vitals reales, usa la fuente de RUM disponible; no se identificó una instrumentación en el repositorio.
- Repite en un perfil móvil representativo y en el mismo perfil de red/CPU. Separa primera visita de cargas con caché.

## Bundle y cliente

- Genera build de producción y usa el analizador de bundle aprobado por el proyecto si está instalado; confirma dependencias/herramientas antes de agregar otra.
- Registra chunks iniciales, JavaScript transferido y componentes cliente por ruta. Evalúa Server Components y carga diferida preservando interactividad, auth y estados privados.
- Revisa imágenes, fuentes, solicitudes y duplicación de datos en DevTools; conserva capturas o reporte reproducible.

## Escáner QR

- Mide tiempo desde apertura hasta cámara lista, latencia desde lectura hasta respuesta, tasa de error/reintento y comportamiento al perder conexión.
- Registra dispositivo, cámara, navegador, red y tamaño de muestra. No uses credenciales QR reales; evita grabar tokens, imágenes identificables o datos personales.
- Separa trabajo de cámara en cliente de latencia API/SQL para identificar el cuello de botella.

## Consultas PostgreSQL/Supabase

- Usa `EXPLAIN (ANALYZE, BUFFERS)` y datos sintéticos en una base local de tamaño documentado. Compara plan, filas estimadas/reales, buffers y tiempo.
- Revisa paginación, índices, filtros por empresa/sucursal y políticas RLS. Evita ejecutar `ANALYZE` de consultas con efectos secundarios o contra Producción.
- Registra conteo de consultas por acción y latencias p50/p95 cuando el entorno permita medirlas.

## Caché y privacidad

Antes de cambiar caché, documenta clave, usuario/empresa, invalidación y datos incluidos. No caches respuestas privadas de autenticación, permisos, QR, PIN o asistencia de forma compartida. Prueba cambios con dos empresas y estados de membresía diferentes.

## Registro de resultados

| Fecha/commit | Ruta/escenario | Entorno y dispositivo | Método | Línea base | Después | Observaciones |
|---|---|---|---|---|---|---|
| 2026-10-30 / `1a0b0a5` | `/login`, `/admin`, `/admin/reportes`, `/scanner`, `/mi-qr` | Build de producción aislado; inventario estático, no dispositivo | Chunks referenciados por el client-reference manifest, deduplicados por ruta | N/A | N/A | No representa bytes transferidos por navegador ni permite concluir LCP/TBT; el informe separado se retiró en QR-030 |
| 2026-10-30 / `1a0b0a5` | cinco rutas prioritarias | Playwright/Chrome local, viewport móvil 390×844, CPU 4×, perfil 4G, Supabase desechable | Probe exploratorio; se intentaron repeticiones frías y calientes | Sin serie válida | N/A | Dos intentos incompletos por tiempo; no usar como baseline cuantitativo. 22 E2E funcionales existentes sí pasaron en la primera ejecución |
| 2026-10-31 / `e95ff37` (corrida corregida en PR #25) | cinco rutas prioritarias | Next 16 production build/start, Chrome 156, Auth/Supabase local sintéticos; desktop/móvil | `benchmark:qr009:local`; 5 muestras por ruta/perfil/cache solicitada; Resource Timing + CDP | N/A | 100 muestras; tabla en informe runtime | Login incluye móvil. Playwright `context.route` desactiva cache HTTP; “repetida” no representa cache caliente. `/scanner` context 403 guard HTTPS, no latencia autorizada. No es RUM |
| 2026-10-31 / `e95ff37` (corrida corregida en PR #25) | lectura sintética `employees` | PostgreSQL local desechable, 500 filas, rol authenticated + RLS | `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`, 5 muestras/rango | N/A | p50/p95: 10 filas 0.913/1.040 ms; 100: 7.812/8.509 ms; 500: 34.144/35.631 ms | Sin filas de asistencia ni escrituras; no extrapolar a producción |

## QR-009 — Cierre técnico de evaluación (31-oct-2026; rama PR #25)

**La investigación de rendimiento se da por concluida en el alcance sintético local; no significa que exista optimización aprobada ni lanzamiento.** El cierre y las decisiones se resumen en [TASKS.md](../TASKS.md). Las cifras históricas de runtime de arriba permanecen válidas para sus corridas originales, pero no son evidencia de comportamiento actual.

| Evaluación | Original | Experimento | Resultado / decisión |
|---|---:|---:|---|
| Recharts, JS inicial de `/admin/reportes` | 256,671 B | 155,843 B | −39.3% transferido al entrar, pero penaliza primera gráfica. **No integrar**. |
| Recharts, clic→SVG visible (p50, n=5) | 13.5 ms | 388.3 ms | **+374.8 ms** al abrir. Mantener implementación original. |
| ZXing, JS inicial de `/scanner` | 271,905 B | 146,845 B | −46.0% al entrar; requiere validar cámara real. **No integrar todavía**. |
| ZXing, clic→cámara falsa activa (p50, n=3) | 81.1 ms | 147.8 ms | **+66.7 ms**; revocación durante import pasó. Mantener original para cierre. |
| Recharts, precarga por intención | 388.3 ms de lazy sin intención | **Sin medición numérica recibida** | Los tests Fase 6 fueron reportados PASS, pero no se puede afirmar mejora; no integrar. |

Las cifras de JS inicial corresponden a Fase 4 y las de clic→interacción a Fase 5, con instrumentos y condiciones diferentes. No sumar sus bytes ni inferir Core Web Vitals de usuarios reales. **No se alteró caché compartida, permisos, RLS, PIN ni asistencia**.

La integración del benchmark del PR #25 sigue **NO-GO** hasta aprobar CI obligatorio, revisiones y las dependencias de seguridad. El cierre de investigación no modifica el estado de despliegue.

## QR-034 — Escalabilidad de historial y exportaciones (2026-11-28)

Corrida local serial del runner existente `QR_G2_SCALE_BENCHMARK=1 npm run test:attendance:history:local`, con stack Supabase loopback desechable, el servidor Next `dev --webpack` del runner, Docker Desktop ARM64 (10 CPU, 7.748 GiB asignados) y jornadas cerradas sintéticas sin eventos, descansos ni horario histórico. Los datos se insertaron directamente por `generate_series`, en fechas laborales distintas desde 1600; cada cardinalidad fue exacta. Seis solicitudes secuenciales de resumen y página inicial por tamaño; cuatro páginas con cursor; p50 es mediana y p95 nearest-rank (el máximo con n=6). SQL medido con `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` sobre la vista agregada fuente, tras `ANALYZE attendance_sessions`.

| Jornadas | Carga sintética | Resumen HTTP completo | Página inicial 100 | Página con cursor 100 | SQL vista: ejecución / buffers | RSS Next / memoria DB desechable |
|---:|---:|---:|---:|---:|---:|---:|
| 5,000 | 211 ms | p50 954 ms / p95 1,002 ms; respuesta 10,805 B | 85 / 98 ms | 77 / 86 ms | 7 ms / 5,196; Seq Scan de sesiones | 837 MiB / DB 509 MiB |
| 25,000 | 1,651 ms | p50 4,427 ms / p95 4,641 ms; respuesta 45,133 B | 93 / 131 ms | 91 / 94 ms | 18 ms / 25,627; Seq Scan de sesiones | 367 MiB / DB 572 MiB |
| 100,000 | 3,419 ms | No completó: HTTP 503 `attendance_summary_resource_limit` a 8,126 ms; 170 B, sin métricas parciales | 89 / 331 ms | 77 / 93 ms | 73 ms / 102,262; Seq Scan de sesiones | 935 MiB / DB 656 MiB |

La corrida confirmó que el máximo de 100,000 del contrato no equivale a capacidad probada en este entorno: el resumen alcanza el límite de ejecución local a 100,000, aunque la paginación por cursor continúa respondiendo. A 100,001 se conserva rechazo HTTP 503 sin totales parciales. El límite es explícito y seguro, pero la capacidad efectiva local demostrada para resumen es 25,000.

**Perfil interno QR-034.** Con 25,000 jornadas, `attendance_history_summary` tardó 3,584 ms; la clasificación, 595 ms; el wrapper de estadísticas, 4,052 ms; y HTTP, 4,241 ms. Con 100,000, la consulta base tardó 14,041 ms, la clasificación 2,221 ms (incluye cálculo de asignaciones y verificación del límite), y el wrapper 16,466 ms. El endpoint devolvió 503 a 8,190 ms y 169 B, sin resultados parciales. En una repetición con un candidato que preagregaba autorizaciones de horas extra, el HTTP seguía devolviendo 503 a 8,263 ms; la consulta base cambió de 14,312 a 13,831 ms. La comparación A/B de empresa completa obtuvo el mismo resultado (100,000 jornadas, 48,000,000 minutos trabajados, 45 autorizados), con 15,156 ms / 2,003,256 buffers para la búsqueda correlacionada y 14,937 ms / 1,903,021 buffers para la preagregada: solo 1.4% menos tiempo y 5% menos buffers. Se retiró la migración experimental porque no mejoró materialmente el flujo completo. No se halló una justificación para cambiar índices o elevar límites.

La ruta de resumen convierte los errores PostgreSQL `57014` (cancelación) y `54000` (límite de recursos) en HTTP 503 `attendance_summary_resource_limit`. El SQL directo, con el límite local elevado explícitamente a 30 s para diagnóstico, completó en 13.8–16.5 s; el rol observado tenía `statement_timeout=0` antes de ese ajuste. La diferencia respecto de HTTP (~8.2 s) localiza el corte en el trayecto PostgREST/API o su límite efectivo de solicitud, antes de que concluya el trabajo SQL. El runner no conservó el SQLSTATE interno expuesto por la ruta; confirmar cuál de los dos códigos fue emitido en esa petición requiere instrumentación de diagnóstico de PostgREST. No es evidencia de conflicto de puerto ni de agotamiento de memoria.

La serie diaria sobre 25,000 fechas devuelve `resource_limit` y cero buckets (sin truncamiento silencioso). Un usuario de otra empresa obtuvo 403. La carrera de dos `clock_in` durante la carga de 100,000 concluyó en 18 ms; se conservaron una jornada y un evento, con las 8 aserciones idempotentes/de concurrencia aprobadas. El runner informó que eliminó su stack y datos temporales y preservó los contenedores preexistentes.

La medición nueva amplió el fixture con cuatro movimientos por jornada y un descanso. A 5,000 jornadas (19,997 movimientos y 4,999 descansos), el endpoint falló con HTTP 503 `export_snapshot_failed` a 9,496 ms, antes de generar PDF/XLSX; el RSS de Next observado fue 1,016.6 MiB inicial, 1,171.0 MiB máximo muestreado y 953.6 MiB al finalizar. No se recibió documento parcial. No se capturó el SQLSTATE interno de la RPC y no se atribuye este fallo a memoria.

A 2,500 jornadas (9,997 movimientos y 2,499 descansos), PDF terminó en 9,839 ms / 697,609 B, con RSS de Next de 1,055.5 MiB inicial, 1,286.6 MiB máximo observado incluyendo lectura final y 670.9 MiB tras 10 s sin solicitudes. XLSX terminó en 7,421 ms / 392,271 B, con 670.9 MiB inicial, 1,003.3 MiB máximo y 717.2 MiB tras 10 s. Dos solicitudes simultáneas fueron serializadas por el lease global: PDF 200 en 7,523 ms y XLSX 429 en 89 ms; el RSS máximo observado fue 1,033.1 MiB y tras 10 s fue 658.2 MiB. Se mide el árbol de procesos de Next (RSS), no la memoria total del host/Docker; la consulta fallida de 5,000 impidió medir el pico de generación en ese tamaño. Las exportaciones PDF/XLSX normales, aislamiento y lease pasaron 20/20 tras retirar la instrumentación temporal.

**Revalidación QR-034.** Se corrigió el fixture de asistencia en `tests/qr004-auth-matrix.local.integration.mjs:2902`: ahora deriva `local_work_date` de `America/Mexico_City`, la zona laboral del contexto, en vez de usar la fecha UTC. La aserción original quedó intacta y la matriz avanzó hasta el escenario de escala. El modo `QR034_SCALE_SUMMARY=1` confirmó exactamente 100,000 jornadas del alcance. Comparación A/B en la misma base Supabase local desechable: vista original 8,076 y 8,075 ms; vista con agregación set-based de descansos 8,090 y 8,087 ms. Las cuatro solicitudes devolvieron 503 `attendance_summary_resource_limit`, sin métricas parciales. La nueva vista no aporta mejora observable y la migración `20261128234753_optimize_attendance_summary_and_export_snapshot.sql` fue retirada. El runner normal previo de exportación aprobó 20/20; el SQL de producción no se cambió.

**Prototipo transaccional QR-034 (solo local).** Se creó en los runners existentes un rol temporal de login `NOINHERIT NOBYPASSRLS`, miembro únicamente de `authenticated`; la conexión aplicó `SET LOCAL ROLE authenticated`, JWT de Auth local y transacción `REPEATABLE READ READ ONLY`. Se verificó `current_user=authenticated`, `rolbypassrls=false`, visibilidad entre empresas denegada y RLS en consultas a sesiones/eventos/descansos. El rol, contraseña, stack y datos sintéticos se eliminaron al finalizar.

El resumen de 100,000 jornadas terminó por PostgreSQL directo en 29,233 ms, con `status=complete` y `total_sessions=100000`; una inserción concurrente después de iniciar el snapshot quedó excluida. RSS del runner antes/después: 119.0/74.8 MiB; no se midió el pico. La sesión temporal reportó `statement_timeout=0`, que el prototipo no modificó. El endpoint PostgREST sigue fallando cerca de 8.1 s.

La exportación capturó exactamente 5,000 jornadas, 20,000 movimientos y 5,000 descansos con 20 consultas segmentadas dentro de una transacción de snapshot común. Tiempo de captura: 7,587–7,821 ms. Los generadores existentes produjeron PDF de 1,491,271 bytes y XLSX de 881,572 bytes. RSS del proceso renderer en la corrida final: 164.8/1,730.9/1,730.9 MiB inicio/pico/final. La inserción concurrente no apareció en los segmentos. La revocación de membresía antes de la entrega impidió renovar el lease y se descartaron los bytes. La cancelación PostgreSQL devolvió `57014` en menos de 5 s, revirtió la transacción y permitió reutilizar la conexión. Runner escalado: 21/21; Docker preexistente preservado.

**Decisión de integración.** No activé esta vía en la aplicación. El prototipo demuestra RLS y consistencia, pero no establece viabilidad operativa segura: el resumen necesita ~29.2 s con `statement_timeout=0` (sin límite) y la generación alcanza ~1.7 GiB RSS. La aplicación no tiene una URL runtime ni credencial para un rol PostgreSQL restringido. Integrarlo ahora convertiría un límite explícito de PostgREST en consultas sin tope y podría exceder el límite de memoria/ejecución del host. Se requiere un rol de login mínimo gestionado fuera de migraciones, un límite operacional finito compatible con la latencia medida y reducir la memoria del renderizado antes de habilitar el flujo.

`npm run test:reports` terminó 17/17; `node --check`, ESLint focalizado y `git diff --check` pasaron. QR-034 sigue **En curso / bloqueada para integración** hasta demostrar una envolvente de tiempo y memoria acotada. No se cambiaron RLS, límites de negocio, lease ni registros originales; no hubo cambios remotos. Producción sigue **NO-GO**.

### QR-034 — Límites operativos validados y aplicados localmente (2026-11-28)

Se validaron los umbrales propuestos contra las rutas HTTP existentes y se añadieron límites aditivos en `20261129013942_qr034_operational_capacity_limits.sql`. Las pruebas usaron Auth real de Supabase local desechable, dos empresas sintéticas, fechas/sucursal/empleado acotados, stack Next de desarrollo y recursos Docker locales. Cada runner verificó que sus contenedores temporales se retiraran y el stack preexistente permaneciera intacto.

| Operación | Límite aplicado | Evidencia focal | Resultado |
|---|---:|---|---|
| Resumen laboral | 25,000 jornadas/días clasificados; series ≤5,000 grupos | HTTP real, 25,000 exactas: 4,652 ms antes de migrar y 4,762 ms después; RSS medido en el runner 159.1 y 107.4 MiB. 25,001: HTTP 503 a 4,258 ms, sin métricas parciales. | Borde y rechazo completo aprobados. No es p95; dos muestras al borde. |
| PDF | 1,250 jornadas, ≤5,000 movimientos y ≤1,250 descansos | HTTP real: 6,403 ms previo y 6,753 ms con migración; 372,615–372,728 B. | Completó archivo PDF válido. |
| XLSX | Mismos límites | HTTP real: 4,844 ms previo y 5,116 ms con migración; 254,885–254,972 B. | Completó archivo ZIP/XLSX válido. |
| Memoria export | Incluye Next completo y sus procesos descendientes | Pico RSS 1,393.0 MiB durante PDF/XLSX secuenciales y la carrera; runner independiente pico 112.9 MiB. | Bajo los 7.75 GiB asignados al entorno de Docker durante esta corrida; es consumo relevante del proceso Next, no una garantía de producción. |
| Concurrencia | Una exportación en curso por lease global | Dos solicitudes pesadas simultáneas: HTTP 200 y 429 en 4,889 ms; lease quedó liberado tras responder. | Aprobado; no se procesan dos renders simultáneamente. |
| Excesos de exportación | Jornadas ≤1,250; movimientos ≤5,000; descansos ≤1,250 | Se probó individualmente 1,251 jornadas; 5,001 movimientos con 1,250 jornadas; y 1,251 descansos con 1,250 jornadas/5,000 movimientos. | Cada alcance devolvió HTTP 413 `report_too_large`; no se generó ni entregó archivo parcial. |

Los runners locales focales `QR034_SCALE_SUMMARY=1 QR034_SUMMARY_TARGET=25000 npm run test:attendance:history:local`, `QR034_SCALE_SUMMARY=1 QR034_SUMMARY_TARGET=25001 QR034_EXPECT_SUMMARY_LIMIT=1 npm run test:attendance:history:local` y cuatro ejecuciones de `npm run test:reports:lease:local` con `QR034_SCALE_EXPORT=1` (casos exactos/sobrepasos) aplicaron todas las migraciones locales. La exportación exacta y cada variante de exceso terminaron 20/20; el runner comprobó Auth, empresa/sucursal, lease, PDF/XLSX, limpieza local y preservación de contenedores preexistentes. El runner de historial aprobó los mismos filtros, aislamiento, consulta por cursor y el límite/rechazo indicados. Se corrigió su fixture para incluir una jornada abierta; la primera expectativa había filtrado una fila cerrada, sin indicar defecto de producto.

**Límites persistentes de exportación.** Se mantienen 10,000 autorizaciones aprobadas y 10,000 excepciones; no hubo medición independiente para bajar esos límites. El resumen conserva ≤5,000 grupos temporales. El SQL/HTTP retorna error integral cuando se supera cualquier límite; no trunca ni presenta totales/documentos parciales. Se preservaron `SECURITY INVOKER`, grants/RLS, filtros de empresa/sucursal/empleado/estado, la captura de resumen y registros en una misma sentencia snapshot y el lease distribuido. No se integró el prototipo transaccional ni se alteraron timeouts.

**Acotación desde la interfaz.** En Reportes, el usuario puede seleccionar `Desde`/`Hasta`, sucursal y empleado. Para un historial superior al límite, elija rangos de fecha consecutivos, no superpuestos, y descargue cada archivo por separado; cada uno informa su propia cobertura y generación y no comparte una instantánea con otros archivos. En el Centro de historial, reduzca el periodo o use sucursal/empleado y cambie la agrupación diaria a semanal, mensual o anual si supera 5,000 grupos. Si el servidor devuelve 503/413, la consulta se debe acotar y repetir; no se omiten registros silenciosamente.

**Riesgos y alcance.** La exportación real consume hasta 1.39 GiB RSS en esta carga de desarrollo local, por lo que queda serializada y limitada al volumen probado. Las muestras son escenarios focales únicos por formato más una carrera, sin carga de concurrencia sostenida, variación de hardware, proxy/Caddy, instancia de producción o medición de RSS del contenedor completo; no autorizan extrapolaciones a producción. Resumen al límite tuvo dos muestras locales y no se presenta como p95. Los snapshots de solicitudes distintas son capturas independientes. Producción permanece **NO-GO**.

## QR-073.16.1 — Lote de detalles de corrección (2026-12-14)

**Estado de publicación QR-073.16.3:** el lote batch se aisló como segundo conjunto pendiente. El candidato de optimizaciones sin migración conserva temporalmente `get_attendance_dispute(uuid)` por elemento y no llama a `get_attendance_disputes(uuid[])`. La tabla y la descripción siguientes documentan la mejora propuesta del conjunto batch, todavía no activa en el candidato; su migración y pruebas esperan pgTAP local.

**Método y entorno.** Revisión estática del GET `/api/attendance/adjustments` y de la última definición efectiva de `get_attendance_dispute`, sin base de datos ni solicitudes remotas. El límite de página de la ruta es 50. El conteo mide solicitudes PostgREST inferidas directamente del código, no latencia.

| Lectura para una página no vacía | Antes | Después |
|---|---:|---:|
| Solicitudes para los detalles individuales | Hasta 50 RPC | 1 RPC batch |
| Solicitudes de lista/detalle totales, sin Auth | Hasta 56 | 7 |
| Cambio estructural | — | 49 solicitudes menos (87.5%) |

En el contexto del escáner supervisor, la selección de membresía hacía dos lecturas secuenciales de `company_memberships` para el mismo usuario: primero solo Owner/Supervisor y luego todas las membresías activas. Se unificaron en una lectura de membresías activas, y el filtrado de roles administrativos y la cardinalidad se derivan de esa respuesta. Esto reduce 2 solicitudes a 1; la selección de empresa y el rechazo de membresías no elegibles se conservan.

El conjunto diferido propone `get_attendance_disputes(uuid[])`: una consulta agrupada con el límite de 50 que reutiliza `private.can_read_adjustment_for_dispute` y `private.safe_attendance_dispute_proposal`. Las comprobaciones por ajuste preservarían la visibilidad; también mantiene la proyección de acuerdo QR-066.10, snapshot de evidencia, omisión de elementos no autorizados y permiso solo para `authenticated`. La página vacía retorna sin lecturas secundarias. La función y la migración permanecen aisladas, sin aplicarse.

**Verificación pendiente.** Las regresiones de contrato y pgTAP del conjunto batch se conservaron para validación independiente. No existe una medida válida de milisegundos ni de plan SQL antes/después; no se usa la baseline histórica QR-034 para inferir el impacto de la vista `attendance_session_totals` actual. La migración nueva no debe aplicarse a Testing/Producción sin que pgTAP y la revisión de compatibilidad local pasen.

## QR-073.28 — Carga diferida del generador QR en Employee (2026-12-14)

Se midió una build de producción con `npm run build` en el mismo árbol antes y después del cambio. El método suma los archivos JavaScript únicos enumerados por `clientModules` en `.next/server/app/(employee)/mi-qr/page_client-reference-manifest.js`; gzip se calcula con `node:zlib.gzipSync`. El método mide el inventario asociado a la ruta, no los bytes confirmados por Resource Timing ni un Web Vital.

| Medida de `/mi-qr` | Antes | Después | Cambio |
|---|---:|---:|---:|
| Chunks de ruta (raw) | 512,828 B | 489,291 B | −23,537 B (−4.6%) |
| Chunks de ruta (gzip calculado) | 145,000 B | 135,972 B | −9,028 B (−6.2%) |
| Chunk QRCode presente en carga inicial | 27,182 B / 10,411 B gzip | No referenciado en el manifiesto inicial | Diferido a la acción Credencial |
| Código QRCode diferido | — | 23,573 B / 8,889 B gzip | Se solicita al abrir/generar la credencial |

El nuevo `import("qrcode")` solo se ejecuta al mostrar o exportar una credencial activa. La primera acción de credencial incorpora la descarga dinámica de ese módulo; no se midió su latencia de interacción. La compilación posterior completó TypeScript, 69 páginas estáticas/prerenderizadas y trazas. Las pruebas focales de portal y credenciales se registran en `TASKS.md`.

Para un `next start` local explícitamente enlazado a loopback, los dos recursos JS hasheados (chunk de página y chunk QR diferido) respondieron `200`, `Cache-Control: public, max-age=31536000, immutable`, `Content-Encoding: gzip` y `Vary: Accept-Encoding`. El build no emitió archivos woff/woff2 para probar esa vía. Es evidencia del servidor Next local, no de CDN/proxy ni de Testing. Las respuestas API Employee y credencial siguen `no-store, private` (la credencial incluye `Vary: Cookie`); no se habilitó caché privada compartida. `next.config.ts` no declara configuración propia de headers/CDN. No se ejecutó SQL ni se midió latencia remota; QR-073.26/.27 permanecen intactas.

## QR-073.30 — Diagnóstico de CPU y estabilidad (2026-12-15)

**Método y alcance.** Diagnóstico de solo lectura en macOS/Docker Desktop: una lectura de procesos, tres muestras separadas aproximadamente 8 segundos de procesos/CPU y `docker stats --no-stream`, una consulta de memoria del host y un inventario de contenedores. No se inició el servidor Next, no había proceso Next activo, no se generó tráfico de aplicación ni se ejecutó una carga sintética; por ello esto no es una comparación antes/después ni un benchmark de QR-asistencia.

**Hallazgo demostrado del entorno, no de la aplicación.** En la muestra de procesos, `com.apple.Virtualization.VirtualMachine` alcanzó 100.2% CPU y aproximadamente 1.91 GiB RSS; `com.docker.backend` llegó a 14.2%. Docker reportó 51 contenedores activos. En una muestra, `supabase_analytics_codigo_QR` llegó a 10.92% CPU/513.9 MiB y los stacks `qr_pin_lockout` antiguo y 20261018 reportaron 9.58%/629.5 MiB y 2.65%/614.8 MiB; los valores variaron entre muestras. `memory_pressure` informó 42% libre en el host. El total aritmético de memoria informado individualmente por contenedores (5,765.5 MiB) puede contar páginas compartidas más de una vez y no equivale al consumo físico total de la VM. El proceso Node identificado fue OpenClaw, no Next.js. Estos datos vinculan el pico observado al runtime virtual/containerizado presente en la máquina, pero no identifican qué contenedor o tarea interna originó cada ciclo de CPU ni demuestran un defecto de QR-asistencia.

**Revisión de código existente.** `useVisibleRefresh` limita los refrescos de pantallas visibles a un intervalo de 30 s y aplica una guarda de 1 s a eventos de foco/visibilidad. La generación de exportaciones ya usa lease distribuido por empresa, heartbeat deduplicado, cuota de 10 solicitudes/5 minutos y límites de volumen; los antecedentes de carga de exportación están registrados en QR-034 arriba. No se encontró evidencia nueva que justifique cambiar polling, cálculos, consultas, autenticación, exports o configuración de Next. Reducir o alterar esos controles sin ejecutar el runtime de aplicación sería especulativo.

**Límites y siguiente validación.** El sandbox inicialmente rechazó `ps` y el socket de Docker; las muestras se obtuvieron después con permiso de solo lectura, sin modificar recursos. No fue posible atribuir CPU por proceso dentro de la VM, observar SQL/RPC de una app en ejecución ni hacer una carga autorizada de QR-asistencia porque no hay servidor local activo y no se habilitó una instancia desechable en esta sesión. Los contenedores son recursos preexistentes y no se detuvieron ni cambiaron. No se ejecutó build de carga ni prueba de estrés; latencia, tasa de errores y memoria bajo tráfico QR permanecen sin medir.

## QR-073.31 — Diagnóstico estructurado de Reportes (2026-12-15)

El propietario informa que el monitoreo de Testing no mostró saturación sostenida de CPU, RAM o disco y que XLSX respondió HTTP 200 en 2,945 ms. También reporta fallos intermitentes de clasificación laboral semanal que no aparecían en logs. Estas mediciones externas no se reprodujeron localmente ni se atribuyen a un componente específico.

**Causa confirmada de la falta de logs:** `/api/reports` convertía el error de `loadReportLaborWeeks` en `labor_week_report_unavailable` sin registrar detalles diagnósticos. `/api/reports/export` hacía un retorno 503 equivalente cuando el cargador devolvía error; solo los errores lanzados y el fallo de snapshot tenían logs. La causa de la falla SQL/RPC subyacente sigue sin confirmarse.

**Instrumentación local:** ambos Route Handlers emiten `X-Request-Id`. En peticiones fallidas, mayores o iguales a 1 s, concurrentes o con dependencia fallida se registra ruta fija, ID, estado y duración; fase, código seguro, RSS, número/duración/concurrencia de consultas semanales, tiempos de RPC y fases de captura, procesamiento, serialización y generación PDF/XLSX. Para consultas semanales se separa el tiempo de pared del trabajo acumulado de las queries concurrentes. Se incluye retraso p99/máximo del event loop muestreado a 100 ms (agregado desde el inicio del proceso), así como concurrencia activa y máximo del proceso. Las rutas rápidas no concurrentes se omiten para controlar volumen; respuestas y permisos no cambian. Los nombres de operaciones son constantes. No se registran URL/filtros, empresa, empleado, correos, mensajes SQL, cuerpos, tokens ni credenciales. Los códigos se aceptan solo como SQLSTATE/PostgREST o identificadores internos con formato acotado.

**Medición local de la instrumentación:** pruebas sintéticas verifican duración y código SQL de la consulta semanal, concurrencia acotada a 4, correlación de request ID, medición de requests concurrentes y omisión de códigos que parezcan secretos. No había runtime QR local ni una base desechable habilitada para carga autenticada; no se midió latencia/CPU/memoria/error antes/después. Por tanto esta entrega corrige observabilidad, no afirma reducir los 2,945 ms ni resolver la falla SQL. La próxima reproducción de Testing debe correlacionar `X-Request-Id` con `report_api_request` y `report_export_failure`, revisar `failurePhase`, `errorCode`, `attendance_labor_week_totals` y tiempos de las dependencias.
