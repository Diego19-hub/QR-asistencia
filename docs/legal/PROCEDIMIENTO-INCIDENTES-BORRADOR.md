# Procedimiento de respuesta a incidentes de seguridad y datos personales — borrador

> **PROPUESTA OPERATIVA — NO ES UN PROCEDIMIENTO ACTIVO NI UNA GARANTÍA DE RESPUESTA.** No hay responsable de guardia, canales de incidente, repositorio de casos ni recuperación de Producción acreditados. Completar y aprobar antes de tratarlo como operativo. **Producción: NO-GO.**

**Identificador:** PRIV-007.  
**Fuente factual:** [inventario central de privacidad](../PRIVACY-DATA-INVENTORY.md).  
**Relacionado:** [procedimiento ARCO PRIV-005](PROCEDIMIENTO-ARCO-BORRADOR.md), [acuerdo de tratamiento PRIV-004](ACUERDO-TRATAMIENTO-DATOS-BORRADOR.md), herramienta de respaldo scripts/qr_testing_backup.py y estado QR-047 en TASKS.md.

## 1. Propósito y alcance

Este borrador propone una respuesta manual y proporcional ante sospecha o confirmación de acceso, divulgación, alteración, pérdida, indisponibilidad o destrucción no autorizada de sistemas o datos de QR asistencia. Incluye cuentas, membresías, registros laborales, credenciales QR/PIN/dispositivos, terminales, logs, respaldos, proveedores, reportes de soporte y datos locales de terminal. No crea herramientas ni reemplaza planes específicos de cada empresa cliente o proveedor.

Una alerta es un reporte para evaluar, no una declaración automática de brecha, culpabilidad o afectación legal. La gravedad operativa ayuda a priorizar; no sustituye la evaluación jurídica para cada titular, cliente, dato y flujo.

## 2. Base legal y notificación

La LFPDPPP vigente establece que el responsable debe mantener medidas de seguridad administrativas, técnicas y físicas (art. 18). Las vulneraciones ocurridas en cualquier fase del tratamiento que afecten significativamente los derechos patrimoniales o morales de las personas titulares deben serles informadas de forma inmediata por el responsable para que puedan defender sus derechos (art. 19). Ese artículo no fija un número de horas o días ni un formato de aviso. Este procedimiento no inventa un plazo, no presume que toda alerta alcance el umbral y no afirma que una notificación a autoridad sea exigida por esa disposición. Asesoría jurídica debe evaluar otras normas, contratos, órdenes, sectores, transferencias y obligaciones aplicables al caso. [LFPDPPP vigente, Cámara de Diputados, arts. 18–20](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf).

La asignación entre QR asistencia y cada empresa cliente no está confirmada para todos los tratamientos. Como propuesta de coordinación, quien detecte comunica el hecho a la otra parte sin demora operacional; el responsable legalmente aplicable decide si se notifica a titulares y qué contenido entregar. El DPA actual deja pendiente el plazo contractual encargado→responsable. La coordinación técnica no debe retrasar una notificación que el responsable determine legalmente inmediata.

## 3. Clasificación operativa propuesta

La escala ayuda a escalar y no es una categoría legal. Ante incertidumbre, usar provisionalmente el nivel más alto razonable hasta acotar el alcance.

| Nivel | Criterios indicativos | Respuesta propuesta |
|---|---|---|
| **P1 — Crítico** | Acceso o divulgación entre empresas; credencial privilegiada o de producción comprometida; alteración/eliminación de evidencia laboral; exfiltración amplia; destrucción o actividad activa sin contención. | Escalar inmediatamente a coordinación técnica, privacidad/dirección y cliente(s) posiblemente afectados. Contener sin destruir evidencia; evaluación legal prioritaria. |
| **P2 — Alto** | Datos personales expuestos/alterados en una empresa o sucursal; pérdida de terminal con bearer o capturas locales; sesión/QR/PIN comprometidos; proveedor confirma incidente con posible afectación; alcance incierto pero verosímil. | Contención prioritaria, determinar alcance por empresa/categoría y consultar a responsable/asesoría. |
| **P3 — Moderado** | Sospecha limitada o contenida, sin evidencia conocida de extracción/cambio; anomalía de log o indisponibilidad acotada con impacto aún desconocido. | Preservar evidencia, validar autenticidad, duración y acceso; elevar si surge evidencia de impacto. |
| **P4 — Bajo / consulta** | Falso positivo comprobado, prueba autorizada aislada o interrupción breve sin datos expuestos/alterados ni impacto laboral confirmado. | Registrar fundamento y evidencia mínima. No cerrar como falso positivo solo porque no hay logs. |

Severidad y deber de notificación no son equivalentes: toda alerta con datos personales requiere valoración documentada; el umbral específico del artículo 19 es afectación significativa a derechos patrimoniales o morales.

## 4. Responsables y canales pendientes

Los siguientes son roles propuestos. No hay nombres, teléfonos, correo de incidentes ni cobertura 24/7 confirmados.

| Rol propuesto | Responsabilidad | Estado |
|---|---|---|
| Coordinación de incidente QR asistencia | Recibir escalamiento, asignar folio, activar nivel, coordinar acciones y cronología. | **Pendiente:** titular/suplente, horario y autoridad. |
| Responsable técnico/operador | Aislar cuentas/sistemas, preservar evidencia, revisar logs y coordinar recuperación. | **Pendiente:** personal y accesos por entorno/proveedor. |
| Responsable de privacidad/jurídico | Evaluar datos/titulares, roles, umbral legal, contenido/canal de notificación y seguimiento. | **Pendiente:** designación legal y contacto verificable. |
| Contacto del cliente responsable | Confirmar empresa, sucursal, personal y contexto; decidir bajo su control. | **Pendiente por cliente:** contactos primario/alterno y horario. |
| Contactos de proveedores | Abrir casos con Supabase, hosting, correo/Auth, proxy, Gemini, Telegram u otro proveedor confirmado. | **Pendiente:** lista contractual, canales y escalamiento. |
| Comunicación a titulares | Enviar notificación aprobada por el responsable, conservar constancia y dar seguimiento. | **Pendiente:** responsable, canal seguro y dominio/contacto aprobados. |

El correo del inventario no está confirmado como canal operativo de incidentes ni ARCO. No usarlo para secretos o adjuntos sensibles hasta aprobar custodios, autenticación y canal seguro. No incluir claves, tokens, PIN, QR completos ni datos personales innecesarios en tickets, repositorios o chats generales.

## 5. Flujo de respuesta

### 5.1 Detección y registro

Puede reportar una persona usuaria, empleado, cliente, operador, alerta o proveedor. Quien detecta documenta lo observado sin investigar más allá de preservar el mensaje. El coordinador asigna un folio manual en un repositorio restringido aún por elegir y registra: detección/ocurrencia estimada con zona horaria; reportante; sistema y ambiente; empresas/sucursales posibles; categorías de datos/cuentas; hechos, fuente e incertidumbre; tipo de afectación; medidas tomadas y siguiente responsable. No poner secretos ni datos laborales completos en el título o mensaje.

### 5.2 Triage

1. Distinguir sospecha, incidente confirmado y falso positivo; anotar fuente y confianza.
2. Determinar si están comprometidas confidencialidad, integridad, disponibilidad o autenticidad y si la actividad continúa.
3. Identificar ambientes, empresas, categorías, personas, volumen/periodo estimados, proveedores y copias implicadas.
4. Revisar riesgo de acceso multiempresa, privilegios, evidencia laboral, exportaciones, pérdida de terminal y datos locales QR-047.
5. Asignar nivel provisional y elevar mientras no se descarte razonablemente un alcance crítico.
6. Involucrar a privacidad/jurídico y al responsable del dato para decidir obligaciones y notificaciones; no esperar certeza perfecta para iniciar la evaluación.

### 5.3 Contención

El responsable técnico elige la menor medida que detenga el riesgo, preservando evidencia e integridad:

- Deshabilitar/restringir cuentas o sesiones comprometidas con controles Auth disponibles. No está acreditada una capacidad de revocación masiva/global; verificar antes de prometerla.
- Revocar QR de empleado por el mecanismo existente y revocar terminal/dispositivo por su flujo administrativo. Las APIs de terminal revalidan revocación; el defecto visual de QR-047 posterior a revocación sigue pendiente, por lo que la UI no debe tomarse como confirmación del servidor.
- Rotar secretos solo con procedimiento del entorno, custodio autorizado y proveedor; nunca copiar su valor a tickets o logs.
- Limitar accesos/red/escrituras si está autorizado y coordinado; preservar trazas cuando hacerlo no prolongue el daño.
- No usar limpiezas globales, eliminar volúmenes o modificar recursos ajenos como respuesta improvisada.
- Terminal perdida: considerar IndexedDB potencialmente portadora de capturas personales no confirmadas. QR-047 está suspendida incompletamente; no asumir sincronización, borrado remoto ni limpieza validada de Service Worker/IndexedDB.

Registrar ejecutor, hora, alcance, motivo, efecto esperado y resultado. Si se interrumpe el registro de asistencia, el cliente define continuidad por canal alterno aprobado; marcas manuales no son eventos confirmados por la plataforma.

### 5.4 Investigación y evidencia

Preservar evidencia pertinente bajo acceso restringido: logs disponibles, IDs de solicitudes/eventos, hashes de archivos, configuración relevante, alertas, comunicaciones del proveedor, cronología y resultados de consultas de solo lectura. Registrar origen, custodio, fecha/hora/zona, método, hash si aplica, copias y accesos. No asumir que los logs están completos: su cobertura, retención y relojes de terceros no están inventariados íntegramente.

No capturar secretos, PIN, bearer completo, QR reutilizable ni datos personales innecesarios. Para búsquedas laborales, usar el mínimo alcance autorizado y separar empresas. No corregir ni eliminar evidencia de attendance_events o audit_log como parte de la contención.

### 5.5 Evaluación y notificación

Privacidad/jurídico y el responsable documentan categorías/volumen, personas, identificabilidad, sensibilidad, duración/accesos, consecuencias plausibles para derechos patrimoniales/morales y medidas de protección. Deben justificar si el criterio del artículo 19 se alcanzó o no, con aprobación y hechos disponibles.

Si se cumple el criterio legal, el responsable informa a titulares de forma inmediata para que puedan defender sus derechos. La disposición consultada no define número de horas/días ni formato. El canal y contenido se adaptan al caso y no divulgan datos de terceros, vulnerabilidades explotables ni especulación. Incluir hechos, categorías confirmadas o en revisión, medidas verificadas y canal de seguimiento. No prometer ausencia de consecuencias.

El plazo encargado→responsable, canal y SLA del DPA están pendientes de negociación. Evaluar también obligaciones específicas contractuales, sectoriales, judiciales o regulatorias. Este documento no concluye de forma general que exista o no obligación de informar a una autoridad.

### 5.6 Recuperación y cierre

1. Recuperar solo tras controlar la causa/credenciales y aprobar destino limpio, alcance y plan.
2. Probar restauración aislada cuando sea posible; verificar integridad del respaldo, esquema/migraciones, permisos/RLS, aislamiento multiempresa y consistencia laboral antes de volver al servicio.
3. Reconciliar cambios posteriores al respaldo sin duplicar ni inventar asistencias. No reactivar sesiones, dispositivos, QR o permisos revocados por el solo hecho de que existían en la copia.
4. Comunicar estado y limitaciones al cliente. No anunciar recuperación total hasta validar flujos críticos.
5. Cerrar con causa o incertidumbre, alcance, impacto, contención, recuperación, notificaciones, evidencia, riesgos residuales y acciones correctivas con responsables/fechas. Reabrir ante evidencia nueva.
6. Retener el expediente según PRIV-006, con acceso restringido y plazo aún pendiente.

**Capacidad acreditada solo localmente:** scripts/qr_testing_backup.py crea respaldos cifrados GnuPG y cuenta con pruebas de restauración local/desechable en PostgreSQL 17 sintético. TASKS.md documenta esa validación; no prueba backups, custodia de claves, RPO/RTO ni restauración de Producción o proveedores alojados. No ejecutar sobre Producción sin autorización y plan específico.

## 6. Plantillas

### Registro inicial restringido
- Folio; detección y hora estimada de ocurrencia (con zona).
- Reportante/canal; ambiente y sistema; empresa/sucursal posiblemente afectadas.
- Hechos y fuente; confianza; confidencialidad/integridad/disponibilidad/autenticidad.
- Datos/personas potencialmente implicados en el mínimo detalle.
- Sospecha/confirmado/falso positivo/en evaluación; nivel provisional y motivo.
- Acciones, ejecutor, hora y resultado; proveedor/contacto informado.
- Siguiente revisión y responsable asignado.
- **No adjuntar secretos, credenciales ni datos laborales completos.**

### Comunicación inicial al cliente/proveedor
**Asunto:** Incidente en evaluación — folio [ID]

“Detectamos [hecho confirmado y momento, zona horaria] en [servicio/ambiente]. Se conoce [alcance] y permanece por confirmar [incertidumbre]. Aplicamos [contención]. Podrían estar implicados [categorías mínimas, sin datos de otras empresas]. Solicitamos preservar evidencia y confirmar su contacto de respuesta. Próxima actualización: [canal/momento acordado]. Este aviso preliminar no sustituye la evaluación del responsable ni comunica una conclusión jurídica.”

### Comunicación a titulares, si el responsable determina que procede
**Asunto:** Información sobre un incidente que podría involucrar tus datos

“[Responsable confirmado] detectó el [fecha] un incidente relacionado con [descripción no especulativa]. Los datos que podrían estar implicados son [categorías confirmadas o en revisión]. Hemos [medidas verificadas]. Te recomendamos [acciones concretas, si aplican]. Para información o asistencia utiliza [canal seguro confirmado]. Actualizaremos esta información si aparecen hechos nuevos relevantes.”

Revisar legalmente y adaptar al caso. No enviar automáticamente ni asumir que QR asistencia es responsable en todos los flujos.

### Cierre
- Folio, estado y aprobadores; causa y nivel final; incertidumbres restantes.
- Empresas/sistemas/categorías/titulares; cronología y medidas.
- Evaluación del art. 19 y fundamento para notificar/no notificar.
- Comunicaciones y constancias; evidencia y ubicación restringida.
- Datos restaurados y verificaciones; accesos/credenciales revocados o pendientes.
- Riesgo residual, acciones, responsables y fechas; retención/hold según PRIV-006.

## 7. Requisitos operativos pendientes

1. Nombrar coordinación titular/suplente, responsable técnico, privacidad/jurídico y contactos por cliente; acordar facultades y cobertura.
2. Confirmar canal seguro, horarios, autenticación, repositorio restringido, escalamiento alterno y contacto de proveedor. El correo del inventario no está confirmado.
3. Negociar el plazo contractual encargado→responsable, contenido mínimo, cooperación, actualizaciones y escalamiento que permita al responsable evaluar el deber legal inmediato.
4. Inventariar proveedores/regiones, contratos, canales de incidentes y evidencia disponible.
5. Verificar por ambiente revocación de sesiones, QR/PIN, claves, terminales y secretos; definir autoridades y auditoría de acciones.
6. Aprobar legal hold, custodia de evidencia y retención del caso conforme a PRIV-006.
7. Acreditar backups/restauración por entorno, custodia de claves, RPO/RTO, punto de recuperación y contactos. Resultados de Testing no sustituyen Producción.
8. Resolver los bloqueos QR-047 (SW/estado local no verificados, defecto visual posterior a revocación); no habilitar offline ni borrar IndexedDB con este documento.
9. Aprobar vocería y textos; revisar obligaciones de notificación a titulares y cualquier autoridad según el caso.
10. Aprobar formalmente y capacitar a responsables antes de declarar operativo el proceso.

## Fuentes y evidencia consultadas

- [LFPDPPP vigente, Cámara de Diputados](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf), portada con última reforma DOF 14-11-2025; arts. 18 (medidas de seguridad), 19 (aviso inmediato a titulares ante afectación significativa de derechos patrimoniales o morales), 20 (confidencialidad).
- Repositorio: docs/PRIVACY-DATA-INVENTORY.md, docs/ACCESS-FLOW.md, docs/TESTING.md, docs/PERFORMANCE.md, borrador PRIV-004, scripts/qr_testing_backup.py y fila QR-047 de TASKS.md.
- La evidencia de respaldo/restauración es local y de Testing desechable según seguimiento; no prueba preparación de Producción. La revocación de terminal está descrita en ACCESS-FLOW; la suspensión QR-047 y el estado visual posterior a revocación siguen pendientes.

**Estado:** borrador documental; requiere aprobación operativa y jurídica. No se modificó código ni infraestructura. **Producción: NO-GO.**
