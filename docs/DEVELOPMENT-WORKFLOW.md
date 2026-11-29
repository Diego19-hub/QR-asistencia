# Flujo de desarrollo

## Antes de editar

1. Revisa `AGENTS.md`, `TASKS.md`, estado de Git y documentación del módulo.
2. Carga la skill aplicable en `.agents/skills/`.
3. Sigue las referencias existentes en `README.md`, `supabase/README.md` y los documentos operativos. Evita duplicar instrucciones canónicas.
4. Identifica usuarios, rutas, API, consultas, funciones SQL, políticas y pruebas afectadas.
5. Registra comportamiento/métricas iniciales cuando la tarea trate rendimiento o una regresión.

## Implementación y entrega

1. Propón un cambio pequeño que cumpla criterios de aceptación de la tarea.
2. Verifica autorización y aislamiento multiempresa en servidor y base de datos.
3. Añade o ajusta pruebas para el comportamiento afectado; ejecuta las verificaciones aplicables.
4. Compara resultado con la línea base y actualiza documentación/evidencia de `TASKS.md`.
5. Prepara una rama/PR de alcance acotado con `.github/pull_request_template.md`.
6. Espera aprobación antes de merge, migraciones remotas o despliegue.

## Entornos

- **Local:** `.env.local` no versionado. Copia el esquema desde `.env.example`; no incluyas secretos en commits.
- **Testing:** workflow de GHCR usa `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` como variables públicas y valida que la URL corresponda a Testing. Las claves públicas se compilan en la imagen.
- **Imagen para Testing:** el workflow registra la etiqueta SHA y el digest inmutable; el host necesita `read:packages` si el paquete GHCR es privado. La visibilidad del paquete es configuración externa y no se verifica desde este repositorio. `compose.testing.yml` enlaza la aplicación a `127.0.0.1:3000` para que Caddy sea su proxy público. Confirma la visibilidad y el digest al operar el entorno.
- **Producción:** no se encontró workflow de publicación/despliegue de Producción en los archivos CI revisados. Usa el runbook de despliegue vigente y confirma destino, secretos, migraciones, reversión y aprobación antes de actuar.
- **Base local:** los tests SQL y de integración usan instancias locales desechables; los comandos y precondiciones están en `supabase/README.md` y `docs/TESTING.md`. Los flujos de invitación se validan mediante las pruebas locales referenciadas en `TASKS.md`.

No copies claves entre entornos. No uses credenciales de Producción para pruebas locales o Testing.
