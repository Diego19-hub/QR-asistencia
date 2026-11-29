# QR-021 — Clasificación del impacto de correcciones

**Estado:** En curso; clasificador implementado y validado localmente. **Producción: NO-GO.**

## Reglas

La migración `20261128015428_classify_attendance_adjustment_impact.sql` añade la clase, motivos, versión (`qr021-v1`), evidencia, instante de clasificación e instante servidor de captura a `attendance_adjustments`. El trigger ya existente genera el snapshot contemporáneo, calcula la clasificación en PostgreSQL y el trigger de auditoría incluye esos campos en `audit_log`. La guarda de QR-020 ahora impide modificar estos campos.

El formato interpretable de `proposed_events` es una secuencia completa de eventos con solo `event_type` y `occurred_at` ISO con offset explícito. También se reconoce exclusivamente el formato legado exacto `[{"effect":"remove_attendance","outcome":"absence"}]`: con una entrada original comprobada se clasifica perjudicial. Secuencias incompletas, otros tipos/campos desconocidos, descansos sin regla histórica, exceso de eventos o indicadores requeridos ausentes se clasifican `indeterminada`. La eliminación de todos los eventos originales se clasifica `perjudicial`. Las horas trabajadas, descansos, asistencia, puntualidad verificable, salida temprana, jornadas completas/incompletas y horas extra detectadas se comparan con el snapshot. La autorización de horas extra se congela como evidencia y no se cambia con una propuesta de eventos.

Si se acredita un efecto adverso, la clase es `perjudicial` aunque haya otro efecto favorable. Solo se usa `favorable` cuando no se detecta perjuicio ni incertidumbre; sin cambios verificables, `neutral`. Los campos de clase y evidencia del cliente se ignoran en INSERT. No hay endpoint/UI de corrección ni código que aplique la propuesta. `approved` sigue siendo revisión administrativa solamente; no representa resolución independiente ni aplicación.

Las filas existentes al migrar reciben clase `indeterminada` y `evidence_captured_at = NULL`: la copia retrospectiva de QR-020 no demuestra cuándo se capturó. Una solicitud nueva toma ambos tiempos del servidor. La migración revoca EXECUTE directo de `service_role` en la RPC y pgTAP confirma el permiso efectivo; no cambia grants globales de roles.

## Validación local

- `npm run test:attendance:adjustments:local`: stack Supabase desechable, migraciones completas, 37 + 27 + 40 + 166 = **270 pgTAP** y **8/8 concurrencia**. Incluye neutralidad, aumento/reducción de trabajo, reducción de descanso, eliminación de asistencia, conversión explícita a ausencia, retardo, extras detectadas/autorizadas, efectos mixtos, propuestas inválidas, timestamp ausente, falsificación de clase, y aprobación por segunda cuenta que conserva clasificación perjudicial, snapshots, evidencia y registros originales.
- `npm run test:security:matrix:local`: repetida sobre la migración final; **512 pgTAP** (incluye 166 de inmutabilidad) y **8/8 concurrencia**, matriz HTTP/Auth/PostgREST aprobada. REST no pudo falsificar clase/razones/versión/fecha; el token `service_role` recibió denegación al invocar revisión; la aprobación no cambió la clase. El runner confirmó limpieza de lo temporal y conservación de recursos Docker previos.
- `npm run lint`, `npm run build` y `npm run typecheck`: aprobados en secuencia; Next.js 16.4.6 compiló y generó 45 rutas.

## Límites

El motor interpreta solo secuencias de eventos con estructura conocida y el modelo de cálculo histórico disponible. Cambios de autorización, reglas no incluidas en el snapshot, esquemas antiguos o impactos no representables devuelven `indeterminada`. Una clase favorable no autoriza aplicación. La etapa no incorpora disputas, autoridad independiente, interfaz ni aplicación; no se modificó Supabase remoto ni se aplicó la migración fuera del stack local desechable.

**Siguiente paso:** diseñar la resolución independiente y el procedimiento de aplicación bajo autorización futura; conservar Producción en NO-GO.
