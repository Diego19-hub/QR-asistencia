# QR-015 — Paginación del historial laboral

## Alcance

Implementa la consulta del historial de jornadas por cursor estable `(local_work_date, id)` en orden descendente. Si no se envía `from`, la API busca la fecha laboral más antigua de la empresa autorizada; `to` conserva el valor predeterminado compatible de hoy. El Centro usa el periodo Histórico de forma inicial. Diario, semanal, mensual, anual, histórico y personalizado se expresan mediante fechas de calendario `local_work_date`; las jornadas nocturnas conservan su fecha laboral. Los intervalos personalizados no tienen el límite anterior de 366 días. El límite es 50 filas por defecto y 100 como máximo por página. Los filtros de estado calculados (`incomplete`, `unscheduled`, `incidents`) se aplican después de paginar; por ello una página puede estar vacía y todavía ofrecer una página siguiente.

La compatibilidad conserva `items`, `summary`, fechas, `truncated` y las opciones de empleados de consumidores antiguos. Se agregan `pagination.pageSize`, `pagination.hasMore` y `pagination.nextCursor`; `summary` describe solo la página actual y `truncated` equivale a que hay otra página. El Centro omite la lista de opciones integrada en la consulta histórica y usa `/api/employees?picker=true` con búsqueda y páginas de 20; no carga el directorio completo. El selector ofrece empleados activos, inactivos y todos, además del filtro de estado actual del empleado. Estos valores describen el estado actual, separado del contexto y fecha laboral conservados en la jornada. El cursor incluye empresa, periodo/rango, estado actual del empleado, sucursal, empleado, estado de asistencia y tamaño; filtros incompatibles se rechazan y cambios de filtro reinician la navegación. Cada solicitud vuelve a resolver permisos y empresa autorizada.

## Concurrencia y límites

La paginación no mantiene una transacción/MVCC snapshot entre solicitudes. Una jornada insertada con clave anterior a la posición ya recorrida puede aparecer en una página posterior; una inserción más nueva que el cursor actual no aparece durante ese recorrido y se ve al iniciar de nuevo desde la primera página. La clave secundaria UUID hace estable y no duplicada la navegación sobre las filas existentes.

El conjunto de jornadas se obtiene en páginas acotadas de hasta 100 y las consultas dependientes se limitan a los IDs de esa página. Al filtrar por estado actual activo/inactivo, la API explora hasta 500 sesiones fuente por solicitud en bloques acotados para encontrar coincidencias; en conjuntos poco selectivos puede devolver menos filas que el tamaño solicitado y continuar en otra página. Sin filtro de estado explora solo el tamaño de página más una fila. El modo opcional `includeEmployees=false` evita cargar opciones en los consumidores que usan el selector remoto; las llamadas antiguas conservan opciones limitadas a 1000 para compatibilidad.

## Validación de filtros (Misión 002-B.1.2)

Se añadieron pruebas unitarias de periodos/cursor y al runner HTTP/Auth desechable. La ejecución `npm run test:attendance:history:local` verificó intervalos diario, semanal, mensual, anual e histórico; un rango de más de 366 días; fecha bisiesta y límites de mes; jornada nocturna; filtros combinados de empresa/sucursal/empleado/estado y estado activo/inactivo; invalidación de cursores; recorrido sin duplicados de 505 jornadas; inserción durante el recorrido; y búsqueda por número de empleado más allá de las primeras 1000 opciones. Las consultas de empleado y jornadas permanecen paginadas en servidor. El runner terminó y comprobó que sus recursos Docker se eliminaron y que los recursos preexistentes permanecieron intactos.

## Pruebas y estado

- `npm run test:attendance`: 5/5 aprobadas; cursor, cursor desfasado/malformado y clasificación de asistencia.
- `npm run test:security:matrix:local`: 436/436 aserciones pgTAP, regresiones HTTP/Auth y nueva integración que recorre 505 jornadas en 6 páginas de máximo 100; incluye empleado inactivo, empresas A/B, autorización renovada en cada página, ausencia de duplicados, inserción concurrente y reinicio para verla. El runner confirmó limpieza de su stack temporal y preservación de recursos Docker previos.
- `npm run lint`, `npm run typecheck`, `npm run build` y `git diff --check`: aprobados sobre la implementación final.

No se añaden migraciones SQL. El endpoint conserva la forma de respuesta para consumidores actuales; solo se encontró el panel de asistencias como consumidor interno y este ahora navega mediante cursores. No se cargan todas las jornadas en memoria ni en el navegador.

Sin cambios de migración SQL. Sin cambios en eventos originales. Producción permanece **NO-GO**.
