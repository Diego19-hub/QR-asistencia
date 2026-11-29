# Auditoría y limpieza segura

Este inventario inicial contiene candidatos a investigar, no eliminaciones autorizadas ni hallazgos de código muerto. Un resultado de búsqueda vacío no demuestra que no exista uso dinámico, uso por convención de Next.js, referencia desde SQL/configuración o entrada de script.

## Candidatos de revisión

| Candidato | Evidencia observada | Qué comprobar antes de decidir | Riesgo |
|---|---|---|---|
| Componentes con responsabilidades combinadas: `src/components/schedules/schedule-management.tsx` (424 líneas), `src/components/admin/user-access-management.tsx` (372), `src/components/employees/employee-credentials.tsx` (280) y `src/components/scanner/mobile-scanner.tsx` (311). | Conteos, estados/hooks y operaciones observadas en la auditoría QR-007; no son por sí solos defectos. | Responsabilidades, dependencias, interacciones y pruebas antes de plantear extracción; medir impacto cuando se alegue rendimiento. | Refactor puede alterar permisos, formularios, tokens o ciclo de cámara. |
| Dependencias declaradas en `package.json`. | Manifiesto y lockfile presentes. | Imports directos, carga dinámica, scripts, plugins Next/PostCSS y uso de build/servidor; calcular impacto de dependencias transitivas. | Eliminar paquetes puede romper build o módulos nativos. |
| Documentos operativos por etapas en la raíz. | Hay reportes históricos de backup, despliegue, seguridad y reconciliación; README enlaza solo parte. | Fecha, vigencia, enlaces entrantes, secretos/IDs, relación con runbooks actuales y valor como historial. | Borrar evidencia operativa o pasos aún vigentes. |
| Directorios con `.gitkeep` y scripts/tests de integración. | Placeholders visibles en `src/**`, Supabase y rutas API; scripts existen bajo `scripts/`/`tests/`. | Convenciones de generación, uso externo/documental, referencias CI y propósito del placeholder. | Eliminar estructura requerida por rutas futuras o tests especializados. |

No se comprobó ningún archivo como huérfano o dependencia sin uso en esta primera revisión; por eso no se propone borrar nada todavía.

## Evidencia QR-007 (2026-10-30)

La auditoría QR-007 se retiró durante la consolidación documental; su alcance y resultado se resumen en [TASKS.md](../TASKS.md). La búsqueda estática no confirmó archivos o componentes huérfanos. `argon2` quedó como candidato porque no tenía imports en `src`, pruebas, scripts ni workflows; se reevaluó en QR-030 con el contexto de despliegue e instalación.

Se registraron oportunidades de mantenibilidad para horarios, usuarios/accesos, credenciales y escáner. No se consideran errores por su tamaño. El escáner queda postergado hasta cerrar QR-006. Portal y reportes tienen oportunidades de rendimiento condicionales a mediciones; no hay baseline ni afirmación de cuello de botella.

El informe de seguridad local aún cataloga braces@3.0.3 como High; GitHub Advisory Database muestra que GHSA-vfj7-8cjw-p6xm fue retirado el 2026-10-23. npm audit no pudo consultar registry.npmjs.org por DNS en esta auditoría, así que sigue pendiente verificar el árbol completo y conciliar con el estado actual de advisories y el lockfile. Este dato no equivale a afirmar que no existan vulnerabilidades.

**Actualización 2026-11-06:** QR-008 quedó cerrada con inventario conservador e integrada por PR #23; en ese momento no se eliminó ningún candidato por falta de evidencia. QR-009 quedó integrada por PR #25 como investigación/benchmark, con decisión de no incorporar las variantes experimentales. El paquete acotado de QR-010 quedó cerrado tras extraer `AssignmentHistory`; otras extracciones no se realizaron. Sus resultados resumidos están en [TASKS.md](../TASKS.md).

## Inventario QR-008 (2026-10-30)

La revisión posterior al merge de QR-007 concluyó entonces que el uso operativo externo de `argon2@0.45.1` no podía descartarse. QR-030 volvió a evaluar el paquete privado de la aplicación: `npm explain` solo lo mostraba como dependencia directa; búsquedas en código, migraciones, scripts y workflows no encontraron cargas ni uso de su API; los PIN usan bcrypt en PostgreSQL; y el Dockerfile no ejecuta scripts de Argon2 ni lo requiere funcionalmente. Por ello se retiró del manifiesto y lockfile sin actualizar otras versiones. El comentario del Dockerfile que lo citaba como módulo nativo se corrigió.

La conclusión de QR-008 fue conservadora y válida para esa revisión; no certificó que el repositorio careciera de redundancia. La evidencia posterior de QR-030 permitió retirar Argon2 y consolidar pruebas duplicadas. Se conservan los controles esenciales de autenticación, RLS, aislamiento multiempresa, PIN, QR, asistencia, horarios, exportación y despliegue.

## Pruebas que deben protegerse

Mantener cobertura de aislamiento entre empresas, RLS/permisos, JWT, Auth/invitaciones, PIN y lockout, credenciales QR, dispositivos, integridad temporal de asistencia, concurrencia de exportaciones y preparación de despliegue. El inventario en `tests/` y `supabase/tests/` es evidencia de pruebas críticas que requieren análisis antes de consolidar.

## Procedimiento para cada candidato

1. Identifica símbolo/archivo y referencias en código, rutas, configuración, scripts, migraciones, templates y workflows.
2. Confirma el rol de la funcionalidad con historial/documentación y responsables de llamadas.
3. Mapea el comportamiento protegido y enumera consumidores directos e indirectos.
4. Comprueba cobertura equivalente; añade prueba si es necesaria antes de retirar implementación.
5. Expón riesgo, alcance, rollback y evidencia en una tarea/PR acotados.
6. Obtén aprobación del módulo y ejecuta pruebas aplicables antes de eliminar.
7. Actualiza este inventario y documenta qué se retiró y por qué.

La auditoría corresponde a QR-007; la eliminación de pruebas/archivos obsoletos, a QR-008.

## Cierre QR-030 — Limpieza final (2026-11-28)

`argon2` se eliminó de `package.json` y `package-lock.json`; `npm uninstall --offline --ignore-scripts argon2` retiró seis paquetes instalados y el lockfile quedó 2,492 bytes menor. `npm explain` solo lo listaba como dependencia raíz; el código, migraciones, scripts y workflows no lo importaban y la verificación de PIN usa bcrypt en PostgreSQL. No se retiraron otras dependencias porque tienen consumidores de código o build. `.dockerignore` ahora excluye pruebas, `.agents`, `.github`, scripts, documentación interna y `QA-BETA-TASKS.md`; `docs/MANUAL-USUARIO.md` permanece porque `/api/help/answer` lo carga en runtime, y `supabase/migrations` se conserva para el flujo de base de datos. Los archivos nuevos en ignore suman 277,946 bytes. La imagen de ejecución continúa usando `.next/standalone` y copia únicamente ese artefacto trazado y los estáticos.

La limpieza previa de documentación dejó 40 enlaces locales rotos y la prueba de despliegue todavía abría el runbook eliminado. Se actualizaron las referencias y esa prueba ahora verifica workflow GHCR, digest, Compose, proxy Caddy y el procedimiento vigente; el chequeo Markdown queda en 0 enlaces rotos y `test:deployment` pasó 8/8. El build standalone de Next 16.4.6 (54 rutas) y `docker build` pasaron. La imagen local midió 433,955,373 bytes; se eliminó la etiqueta temporal luego de confirmar server, manual y PDFKit presentes y pruebas/documentación interna/Argon2 ausentes. No hay imagen base del mismo código para atribuir una reducción de tamaño de imagen. Los contextos transferidos por BuildKit fueron 2.17 MB en la primera ejecución y 21.96 KB incrementales al reconstruir con cache; no se interpretan como comparación limpia del contexto completo. `npm ci` informó 7 vulnerabilidades moderadas del árbol de dependencias; quedan pendientes y no se actualizaron versiones.

Después de typecheck/build se eliminaron los artefactos regenerables `.next`, `scripts/__pycache__` y `tsconfig.tsbuildinfo`: 1,797,416,004 bytes lógicos, con aproximadamente 1.81 GB de bloques liberados por `.next`. No se borraron fuentes, migraciones ni recursos Docker ajenos.

**Cierre de referencias de pruebas:** se recuperaron desde una instantánea de objetos local ocho archivos indispensables, incluidos el runner QR-029 y las pruebas de exportación, sin sobrescribir contenido existente ni restaurar desde HEAD. El benchmark `reports-export-benchmark.mjs` permanece eliminado porque no tiene referencias en `package.json`, CI ni consumidores. Los 27 usos de rutas que apuntaban a archivos ausentes quedaron resueltos. `test:reports` aprobó 17/17, `test:server-action-cookie-sync` 3/3; `node --check`, los 19 flags de runner y las rutas npm aprobaron. La investigación QR-030 confirmó que el SQL omitía días de obligaciones históricas desconocidas al validar confiabilidad del porcentaje. Se corrigió el gate para devolver null ante evidencia insuficiente/contradictoria, y se agregó una regresión con un denominador parcial más una sesión sin asignación histórica. `test:attendance:classification:local` pasó 24+43+63 pgTAP; `test:security:matrix:local` pasó 616 pgTAP más HTTP/Auth, incluida la consulta de 5,006 sesiones; `test:reports:lease:local` pasó 20/20 en Supabase/Next local desechable e incluyó reportes multiempresa y rechazos anónimos JSON/XLSX/PDF. Los dos casos antes omitidos del test dedicado de reportes quedan cubiertos localmente por estos runners; no se consultó Testing remoto. Se comprobó que los recursos temporales se retiraron y los 40 contenedores existentes se preservaron. QR-030 cerrada; Producción NO-GO.
