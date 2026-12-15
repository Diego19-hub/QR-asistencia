# Instrucciones para Codex

## Proyecto

QR-asistencia es una aplicación empresarial construida con Next.js App Router, React, TypeScript, Supabase Auth y PostgreSQL. Revisa [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) antes de cambios que crucen módulos y [TASKS.md](TASKS.md) para el alcance priorizado. La documentación operativa existente se conserva y se enlaza desde [README.md](README.md) y [docs/DEVELOPMENT-WORKFLOW.md](docs/DEVELOPMENT-WORKFLOW.md).

## Flujo de trabajo

1. Identifica una tarea de `TASKS.md`; aclara alcance y dependencias desde la evidencia disponible.
2. Lee la skill en `.agents/skills/` que corresponda al trabajo. Usa `qr-attendance-security-audit` para auditorías de seguridad, `qr-attendance-testing` para diseño o ejecución de pruebas, `qr-attendance-performance` para optimización de rendimiento y `qr-attendance-code-cleanup` para limpieza. Para funcionalidades aplica `qr-attendance-feature-delivery`.
3. Sigue el flujo de [docs/DEVELOPMENT-WORKFLOW.md](docs/DEVELOPMENT-WORKFLOW.md): investigar, establecer línea base cuando aplique, proponer un cambio acotado, implementar, verificar y documentar.
4. Ejecuta validaciones relevantes al alcance y registra los comandos y resultados reales. No afirmes que una validación pasó si no se ejecutó.
5. Actualiza documentación y el estado/evidencia de la tarea. Usa `.github/pull_request_template.md` para preparar PRs. No hagas merge ni despliegues sin aprobación.

## Convenciones

- Mantén TypeScript estricto, validación de entradas en límites de confianza y componentes con responsabilidades claras.
- Prefiere cambios pequeños, legibles y consistentes con las abstracciones existentes en `src/lib`, `src/components` y `src/app`.
- Reutiliza componentes y funciones cuando reduzca duplicación real; evita dependencias nuevas si la plataforma o una dependencia existente resuelve el caso.
- Documenta decisiones duraderas en español. Conserva nombres de APIs, tablas y términos propios en su forma técnica.
- No hagas refactorizaciones masivas sin necesidad demostrada ni cambies comportamientos fuera del alcance acordado.

## Idioma de la aplicación

- El español de México (`es-MX`) es el idioma obligatorio de todo contenido visible para las personas usuarias: interfaz, nombres accesibles, validaciones, errores, notificaciones, correos, mensajes de WhatsApp, reportes y exportaciones.
- Usa lenguaje claro y profesional. No muestres códigos internos, nombres de proveedores, trazas, mensajes crudos de infraestructura ni identificadores técnicos; conserva esos datos en contratos y registros internos cuando sean necesarios.
- Centraliza etiquetas y mensajes reutilizables en `src/lib/i18n/` o en el catálogo especializado ya existente. Conserva sin traducir nombres de rutas, campos, tablas, roles/códigos internos, permisos, eventos y contratos API.
- Para fechas, horas, números y moneda visibles usa `Intl` con locale `es-MX` y la zona horaria laboral/empresarial correspondiente; no sustituyas una fecha local por la zona horaria del dispositivo.
- Añade o actualiza pruebas que detecten textos visibles en inglés y exposición accidental de códigos técnicos en interfaces, correos y exportaciones. Revisa manualmente falsos positivos de términos técnicos que formen parte legítima de una API o marca.

## Seguridad y aislamiento multiempresa

- Trata cada empresa como un límite de seguridad. Deriva la empresa activa de la sesión/membresía autorizada en servidor; no confíes en `company_id`, rol, permisos, sucursal o identidad enviados por el cliente.
- Toda lectura/escritura debe aplicar autorización y alcance de empresa/sucursal. Revisa RLS, funciones SQL, grants y llamadas RPC como una sola frontera.
- Analiza con especial cuidado `SECURITY DEFINER`, `service_role`, cookies, redirects, callbacks, códigos QR, credenciales de dispositivo y PIN. No expongas secretos ni datos personales innecesarios.
- No pongas secretos de servidor bajo `NEXT_PUBLIC_*`. Las claves públicas compiladas deben apuntar al entorno previsto.
- Preserva auditoría, integridad transaccional, límites de intentos y procedimientos de revocación. No apliques migraciones ni ejecutes operaciones sobre bases remotas como parte de una tarea documental o de pruebas locales.

## Pruebas y rendimiento

- Consulta [docs/TESTING.md](docs/TESTING.md); las pruebas de base de datos solo se ejecutan contra una instancia local y desechable conforme a sus precondiciones.
- Conserva pruebas de seguridad, integración y regresión. Antes de borrar o sustituir una prueba, demuestra obsolescencia y cobertura equivalente.
- Para cambios de rendimiento, registra método, entorno y métricas antes/después según [docs/PERFORMANCE.md](docs/PERFORMANCE.md). No inventes resultados ni reduzcas seguridad o claridad por mejoras marginales.
- Evita consultas repetidas, cargas innecesarias al cliente y procesamiento duplicado, verificando el impacto funcional y de privacidad.

## Optimización y limpieza

- Prioriza soluciones simples y mantenibles; evita código duplicado y dependencias innecesarias.
- Elimina código muerto solo después de verificar referencias, rutas dinámicas, uso indirecto, scripts y cobertura.
- No realices refactorizaciones masivas sin justificación; mide antes y después cuando el cambio afecte rendimiento.
- No elimines código o pruebas críticas ni afectes funciones de producción.
- Documenta candidatos y evidencia en `docs/CODE-CLEANUP.md`; las eliminaciones requieren aprobación para el módulo correspondiente.

## Integración continua y prevalidación de publicación

- Mantén `.nvmrc`, `actions/setup-node` y la etapa Node del `Dockerfile` alineados. Antes de una publicación, usa Node 24.21.0: `nvm use 24.21.0`.
- Ejecuta desde la raíz, en un árbol de trabajo revisado: `npm ci && npm run ci:preflight`. El preflight replica todas las comprobaciones obligatorias de `.github/workflows/ci.yml` y corre sus grupos en serie para no competir por memoria, puertos o Docker local. Los grupos para diagnóstico son `npm run ci:preflight -- --group quality`, `npm run ci:preflight -- --group integrations` y `npm run ci:preflight -- --group e2e`; omitir `--group` ejecuta `all` y es la prevalidación de publicación.
- Las pruebas de integración/E2E deben usar los runners desechables existentes, conservar la comprobación de propiedad en cleanup y no detener recursos Docker previos. No paralelices esos grupos en la misma máquina.
- GitHub Actions separa calidad/build, integraciones desechables y E2E en runners independientes. Un fallo en cualquiera debe dejar fallido el workflow completo; no uses `continue-on-error`, omitas gates ni alteres aserciones obligatorias.
- GHCR Testing se activa mediante `workflow_run` de CI. Solo puede publicar cuando el workflow entero concluye `success`, corresponde a un `push` de `main` en el repositorio previsto y la configuración pública apunta al proyecto Testing. Verifica que todos los jobs obligatorios estén verdes; no uses ejecuciones de pull request como permiso para publicar.
- El preflight de integraciones incluye `npm run test:employee-credential-recovery:local` además de las pruebas unitarias de credenciales; conserva ambas capas de QR-054.
- Los artefactos de diagnóstico de fallo deben contener únicamente grupo/etapa, código de salida, duración y metadatos de plataforma/Node. No subas `.env`, logs crudos, trazas del navegador, respuestas HTTP, dumps de base de datos, tokens ni capturas que puedan contener credenciales o información personal.

## Skills del proyecto

Las skills viven en `.agents/skills/` y deben mantenerse enfocadas en su descripción, con frontmatter YAML válido. Al modificarlas, valida su estructura y consistencia con estas reglas. Las instrucciones del usuario y el alcance autorizado prevalecen sobre sugerencias de una skill.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
