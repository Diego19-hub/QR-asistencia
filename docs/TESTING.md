# Estrategia de pruebas

## Comandos comprobados en `package.json`

- `npm run lint`, `npm run typecheck`, `npm run build`.
- `npm run test` ejecuta las suites Node definidas para asistencia, reportes, escáner, PIN, credenciales, portal, accesos, correo y despliegue.
- Hay scripts separados para integraciones de reportes y JWT; algunos necesitan credenciales/servicios locales.
- CI instala dependencias de forma limpia en tres jobs independientes (quality/build, integraciones desechables y E2E), todos con Node indicado en `.nvmrc`. Cada job invoca el mismo `npm run ci:preflight -- --group <grupo>` usado localmente. Para publicar, ejecutar en serie `npm ci && npm run ci:preflight` desde la raíz; `all` incluye lint, typecheck, `npm test`, backup/restore local, lease de reportes, matrices de seguridad, recuperación persistente de credenciales QR-054, E2E y build. No ejecutes los grupos Docker en paralelo en la misma máquina.

Consulta los scripts actuales en `package.json`; esta lista puede cambiar. No ejecutes pruebas que necesiten base de datos hasta confirmar que la instancia es local, aislada y desechable.

## Dependencia de extracción PDF

Las pruebas de exportación usan `pdftotext` de Poppler para verificar el texto de los PDF generados. Instálalo antes de `npm test`, `npm run test:reports`, `npm run test:reports:integration` o `npm run test:reports:lease:local`; valida la herramienta con `npm run verify:pdf-tools`.

- Ubuntu/Debian: `sudo apt-get install poppler-utils`.
- macOS con Homebrew: `brew install poppler`.

## Base de datos

Las pruebas pgTAP están en `supabase/tests/`. El README de Supabase documenta `npx supabase start` y `npx supabase test db --local`; el script `test:pin-lockout:db` además exige un workdir marcado como desechable y una URL local configurada. No apuntes pruebas a Testing ni Producción. Las migraciones no deben aplicarse durante una tarea de documentación.

QR-003 documenta la reproducción legacy y los resultados de pgTAP/integración en [PIN-LOCKOUT-FIX.md](PIN-LOCKOUT-FIX.md). `tests/security-jwt-matrix.integration.mjs` apunta a Testing y requiere credenciales reales de ese entorno; no lo ejecutes como prueba local.

## Prácticas por tipo

- **Unitarias:** reglas de dominio y presentación; comprobar límites y errores.
- **Integración HTTP/Auth:** sesión, permisos, entradas inválidas, errores y aislamiento entre empresas.
- **SQL/pgTAP:** RLS, funciones, integridad transaccional, concurrencia y acceso bajo roles reales de prueba.
- **E2E local (QR-005):** `npm run test:e2e` levanta una copia Supabase/Next desechable, usa Playwright Chromium y limpia únicamente el proyecto temporal; no requiere ni carga `.env.local`.
- **Regresión:** ejecutar pruebas del dominio afectado y suites de seguridad relevantes.

## Reglas

1. Registra el comando exacto, ambiente y resultado observado.
2. Usa identidades y datos sintéticos; no copies datos personales de Producción.
3. No cambies una prueba de seguridad para acomodar una implementación insegura.
4. Mantén las pruebas de bloqueo de PIN, credenciales, RLS, tenant, auth y exportación concurrente salvo evidencia comprobada y cobertura equivalente.
5. Si no se pudo validar un servicio externo, indica el bloqueo y no declares la prueba pasada.

## Inventario observado

`tests/` incluye pruebas `.test.mjs`, integraciones Node, scripts de restauración Auth local y pruebas de navegador en `tests/e2e/`. `supabase/tests/` contiene pgTAP para asistencia, RLS, credenciales, portal, permisos, schedules y exportación. CI está en `.github/workflows/ci.yml`.

## Niveles de validación en CI

El workflow `CI` clasifica automáticamente el diff entre la base y el commit probado mediante `scripts/classify-ci-risk.mjs`. No existe input manual para elegir un nivel. La clasificación falla de forma conservadora: rango ausente, diff vacío, cambio mixto no permitido o cualquier ruta no incluida explícitamente requiere el nivel integral.

1. **Rápida:** solo documentación (`docs/**/*.md`, `README.md`, `TASKS.md`). Corre quality: lint, TypeScript, pruebas unitarias/contractuales y build. No ejecuta integraciones ni E2E, y no puede servir como evidencia para Producción.
2. **Focalizada:** solo CSS visual (`src/app/globals.css`, `*.module.css`), imágenes raster (`png`, `jpg`, `jpeg`, `webp`, `avif`) o fuentes (`woff`, `woff2`) bajo `public/`, y opcionalmente documentación. Corre quality y `npm run test:e2e:responsive:local` sobre Supabase desechable; integraciones y E2E integral permanecen requeridas para cualquier otro código. SVG, HTML, JS y el resto de `public/` requieren CI integral.
3. **Integral:** cualquier cambio no incluido literalmente en las dos listas anteriores, incluidos componentes React, rutas, lógica compartida, configuración, scripts, dependencias, Auth, autorización, permisos, RLS/RPC, SQL/migraciones y workflows. Corre quality, todas las integraciones de seguridad/autorización y todas las E2E autenticadas. Un push al `main` del repositorio previsto solo habilita la publicación GHCR de Testing después de que los jobs aplicables del workflow `CI` terminen correctamente y la configuración de Testing sea válida.

La publicación a Testing acepta los niveles rápida/focalizada únicamente porque sus listas se limitan a documentación, estilos y recursos estáticos declarados; ningún cambio de lógica de aplicación puede entrar por esas rutas. El workflow GHCR conserva el control de repositorio, evento `push` a `main`, éxito de `CI`, proyecto Supabase Testing y tag por SHA. Los cambios críticos y toda liberación a Producción requieren el nivel integral. Actualmente no hay workflow de publicación a Producción; no uses la publicación GHCR Testing como autorización de release. En local, ejecuta `npm run ci:preflight -- --group quality` para rápida, el E2E responsive focalizado indicado arriba cuando aplique, y `npm run ci:preflight` para integral. Los grupos Docker se ejecutan en serie.

El workflow manual `QR-067.5 focused E2E diagnostics` sigue disponible para diagnosticar una suite concreta. Su resultado no es una señal de publicación ni reemplaza el nivel integral.

## QR-005 — Playwright E2E

La configuración está en `playwright.config.ts`. Ejecuta `npm run test:e2e` (alias: `npm run test:e2e:local`) o `npm run test:e2e:ui`; cada comando lanza el runner local con `--e2e-only`, que crea un proyecto Supabase con ID aleatorio, aplica las migraciones únicamente en PostgreSQL desechable, prepara identidades sintéticas y arranca Next.js en loopback. Antes de iniciar, el runner inventaría IDs y etiquetas de contenedores, volúmenes y redes. El cleanup elimina únicamente IDs ausentes del inventario inicial con las dos etiquetas de proyecto coincidentes; para contenedores también exige el workdir temporal exacto. Si no puede demostrar propiedad, no elimina el recurso y falla la comprobación. No utiliza `supabase stop`, `--all` ni limpieza global. Al terminar compara las identidades Docker previas con las actuales y elimina el directorio temporal.

Antes de Docker, las variantes `npm run test:e2e:list:base:local` y `npm run test:e2e:list:notification-mechanisms:local` usan Playwright `--list` para mostrar la selección efectiva y salen antes del inventario Docker; no inician navegador ni conectan con los URLs placeholder loopback.

Playwright bloquea toda solicitud del navegador fuera del origen Next local y la API Supabase loopback. Las pruebas usan los formularios reales y Server Actions de Next.js; no fabrican el protocolo de Server Actions. Capturas, video y trazas están desactivados; resultados temporales quedan dentro del directorio que el runner elimina. CI usa el Chrome aislado del job, un worker y un reintento; localmente no hay reintentos. QR-005 conserva explícitamente fuera de cobertura los flujos de PIN y registro de asistencia mientras QR-003 permanezca pospuesta.

La suite E2E cubre navegación anónima protegida, inicio/cierre de sesión de Owner, rechazo de contraseña, roles Supervisor/Empleado, cuentas y membresías inactivas, expediente no vinculado, selección y cambio entre empresas, rechazo de selección de membresía ajena, dashboard y reintento, sucursal faltante, ciclo de solicitud/aprobación/revocación de dispositivo y revocación de membresía. La cámara se prueba con Chromium y dispositivo multimedia simulado; ausencia de cámara y permiso denegado se simulan en `getUserMedia`, no son una prueba física de hardware. Se comprueba que el escáner no llame a `/api/attendance/scan`.

La cobertura QR-006 añade cámara ocupada (`NotReadableError`) y restricciones incompatibles (`OverconstrainedError`), carreras controladas de respuestas de contexto, mensajes HTTP de autorización/servicio sin filtrar detalles y comprobaciones de overflow en 320, 390, 430 y 768 px. Los permisos de backend continúan probándose con Auth/PostgreSQL locales reales; solo fallos de cámara/respuestas HTTP puntuales se simulan.

**Bloqueado por QR-003:** no se valida PIN, no se envía ningún PIN, no se lee una credencial QR, no se llama a `private.verify_employee_pin`, no se confirma movimiento y no se prueba el lockout. Entrada/salida/descanso quedan fuera de la aceptación E2E de esta fase.
