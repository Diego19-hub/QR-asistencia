# Procedimiento administrativo de derechos ARCO — borrador operativo

> **PROPUESTA DOCUMENTAL — NO ES UN CANAL ACTIVO NI UN PROCEDIMIENTO IMPLEMENTADO.** No recibir solicitudes en el correo indicado hasta confirmar responsable, acceso, seguridad y personal de atención. No modifica datos ni crea un módulo ARCO. **Producción: NO-GO.**

**Identificador:** PRIV-005.
**Fuente factual central:** [`docs/PRIVACY-DATA-INVENTORY.md`](../PRIVACY-DATA-INVENTORY.md).
**Avisos relacionados:** [integral](AVISO-PRIVACIDAD-INTEGRAL-BORRADOR.md) y [simplificado](AVISO-PRIVACIDAD-SIMPLIFICADO-BORRADOR.md), ambos pendientes de aprobación.

## 1. Estado y canal propuesto

El propietario proporcionó `diegoulises1909@gmail.com`, pero aún no confirmó que sea un buzón controlado y atendido para privacidad. Por tanto, **no debe publicarse ni anunciarse como canal operativo**. Antes de activarlo se requiere:

1. Confirmar por escrito el responsable jurídico, su representante/persona designada para tramitar solicitudes y el domicilio de contacto.
2. Confirmar control del buzón, personas con acceso, autenticación, recuperación, confidencialidad, cobertura de revisión y transferencia segura de respuestas.
3. Definir el medio alterno cuando el correo no sea accesible, el canal de escalamiento y el registro de recepción.
4. Actualizar los dos avisos y comunicar el canal aprobado a clientes y titulares.

Hasta entonces, esta guía sirve para diseñar el proceso, no para afirmar que QR asistencia recibe o atiende solicitudes ARCO.

## 2. Alcance y responsabilidades

### Solicitudes sobre datos laborales de una empresa cliente

La empresa cliente deberá designar quién es responsable de esos datos y atender la decisión frente a la persona titular. Si la solicitud llega a QR asistencia, el personal que la reciba deberá, conforme al procedimiento contractual que se acuerde:

1. Registrar la fecha y hora de recepción inicial y emitir acuse propuesto.
2. No revelar información de una cuenta, empresa o empleado para confirmar si existe.
3. Remitirla por canal seguro al contacto autorizado del cliente y pedir instrucciones específicas para localizar, exportar, rectificar, bloquear o conservar datos.
4. Conservar el registro de cuándo se recibió y remitió; la remisión no debe tratarse como reinicio del plazo legal del responsable.
5. Ayudar técnicamente con los datos bajo control de la plataforma. El cliente decide la procedencia de la solicitud y su respuesta; QR asistencia no adjudica derechos laborales.

La ruta, contacto, plazo contractual interno y forma de demostrar la remisión están pendientes en el DPA. No se asigna un nuevo plazo legal de remisión en esta propuesta.

### Solicitudes sobre tratamientos propios de QR asistencia

Una vez identificado el responsable de ese tratamiento, la persona designada deberá tramitar directamente la solicitud con revisión jurídica cuando haya dudas. No atribuir a QR asistencia la calidad de responsable o encargado en todos los flujos: se determina por tratamiento y contrato.

## 3. Recepción por correo (propuesta, todavía no habilitada)

Una solicitud podrá recibirse por correo electrónico si el responsable confirma ese canal. La persona titular puede ejercer derechos por sí o mediante representante. Para abrir el caso, solicitar únicamente información necesaria para entender la petición y verificar identidad/representación de manera proporcional.

Como referencia, el artículo 28 de la LFPDPPP pide: nombre y domicilio u otro medio para notificaciones; documentos que acrediten identidad/personería; descripción clara de los datos y del derecho solicitado; y elementos que faciliten localizar los datos. En solicitudes de acceso, la ley exceptúa la descripción de los datos solicitados. Para rectificación, el artículo 30 requiere indicar las modificaciones y aportar documentación que sustente la petición.

**Minimización propuesta:** no pedir identificación oficial completa por rutina ni conservar copias si basta con validar control de una cuenta existente o cotejar datos limitados. Si la comprobación no alcanza, explicar qué elemento adicional es estrictamente necesario y ofrecer un canal seguro. No pedir ni aceptar contraseñas, PIN, token QR, códigos de autenticación ni secretos. No pedir datos laborales sensibles por correo abierto salvo que exista necesidad, canal seguro y autorización del responsable.

El acuse confirma recepción, no identidad verificada, procedencia ni aceptación del derecho. Mantener el correo y sus adjuntos en el entorno autorizado; no reenviar a cuentas personales, chats abiertos ni herramientas de IA.

## 4. Registro y seguimiento mínimo propuesto

No existe módulo o registro ARCO implementado. Antes de iniciar la operación, el responsable debe designar un repositorio de casos con acceso restringido. No crear una tabla de aplicación en esta etapa. Registrar únicamente:

- número de caso y fecha/hora original de recepción;
- responsable del tratamiento (QR asistencia o cliente), empresa involucrada y contacto asignado;
- tipo de solicitud: acceso, rectificación, cancelación, oposición, revocación o limitación;
- datos/sistemas descritos, solo con el detalle necesario para encontrarlos;
- verificación de identidad/representación (resultado y método, sin copia salvo necesidad justificada);
- fecha de acuse, responsable asignado, hitos/plazos aplicables y cualquier ampliación justificada;
- decisión, fundamento, acciones ejecutadas, información entregada y fecha de respuesta/cierre.

No duplicar contenidos completos de la persona, documentos de identidad, datos médicos ni exportaciones dentro del registro. No almacenar solicitudes ARCO en `audit_log` si eso replica textos sensibles. Retención y destrucción del expediente ARCO están pendientes de aprobación y deben definirse antes de operar.

## 5. Flujo de gestión

1. **Recibir y sellar fecha.** Guardar mensaje en el buzón designado y registrar el momento de llegada; responder con acuse. No esperar a que el caso esté completo para registrar recepción.
2. **Clasificar responsable y alcance.** Separar datos propios de QR asistencia de datos laborales del cliente. Si hay varios responsables o empresas, dividir el caso sin perder fecha ni solicitudes individuales.
3. **Verificar identidad/personería.** Revisar vínculo con la cuenta/perfil; pedir información adicional solo si es necesaria. Restringir acceso al expediente.
4. **Aclarar solicitud.** Identificar el derecho y conjuntos de datos. Una petición llamada “borrar” puede requerir analizar cancelación y excepciones; no convertirla automáticamente en una solicitud laboral de corrección.
5. **Localizar datos.** Usar consultas y exportaciones existentes únicamente con permiso y alcance autorizados. El expediente JSON/PDF/XLSX QR-073.10 es una herramienta técnica parcial de búsqueda, limitada a un empleado/periodo y a los permisos de reporte existentes; no es una respuesta ARCO ni equivale a todos los datos de Auth, logs, proveedores, correo o respaldos. Solicitar búsquedas adicionales al operador responsable de cada sistema y completar la revisión de datos disponibles bajo su control.
6. **Analizar y decidir.** El responsable determina procedencia, alcance, derechos de terceros, obligación/relación jurídica, bloqueo, excepción legal y respuesta. Documentar aprobación y fundamento individual; no denegar solo porque una tabla sea append-only.
7. **Ejecutar con integridad.** Acceso: entregar de forma segura tras verificar identidad. Rectificación: corregir el dato personal actual cuando proceda y conservar trazabilidad. Cancelación: evaluar bloqueo y supresión cuando correspondan, junto con excepciones y obligaciones. Oposición/limitación/revocación: identificar el tratamiento concreto y cese posible. No modificar ni eliminar eventos originales de asistencia de forma directa; preservar evidencia append-only y, cuando proceda, registrar por separado el dato corregido, bloqueo o resolución sin alterar el original. La legalidad de conservar cada elemento se decide por el responsable con asesoría, no por el motor laboral.
8. **Responder y cerrar.** Comunicar decisión por el medio seguro convenido, indicar acciones realizadas o motivo de negativa total/parcial, conservar comprobante de envío y cerrar solo después de confirmar ejecución.

## 6. Plazos legales y cálculo

Para solicitudes ARCO bajo la LFPDPPP vigente, el artículo 31 indica:

- comunicar la determinación en un máximo de **20 días**, contados desde la fecha en que se recibió la solicitud;
- si resulta procedente, hacer efectivo el derecho dentro de los **15 días siguientes** a la comunicación de la respuesta;
- ambos plazos pueden ampliarse **una sola vez por un periodo igual** cuando las circunstancias del caso lo justifiquen.

El responsable documentará la razón y fecha de cualquier ampliación, notificándola conforme a revisión jurídica. El texto legal no autoriza asumir que una petición de aclaración o verificación reinicia o pausa automáticamente el plazo; no hacerlo sin fundamento legal revisado. Asignar alertas internas con margen suficiente es una propuesta operativa, no un plazo legal adicional.

La solicitud de protección ante la autoridad no reemplaza el trámite inicial ante el responsable. Cualquier orientación sobre recursos, autoridad competente y términos se confirmará conforme a la ley y reglamentación vigentes antes de incorporarla a respuestas estándar.

## 7. Casos específicos

### Acceso

Tras acreditar identidad, compilar los datos personales bajo control del responsable y explicar condiciones generales de tratamiento. Usar exportaciones existentes como apoyo, no como respuesta exhaustiva automática. Entregar por medio seguro en formato legible; ocultar datos de terceros cuando corresponda y documentar alcance/exclusiones.

### Rectificación

Solicitar la modificación precisa y soporte que corresponda según artículo 30. Distinguir información de perfil actual (por ejemplo, correo o sucursal vigente) del contexto laboral histórico y de eventos originales. No reescribir timestamps originales. Las solicitudes de ajuste laboral QR-020–024 tratan disputas sobre registros y no sustituyen la rectificación de datos personales ni una respuesta ARCO.

### Cancelación

Analizar cada dato y finalidad. La LFPDPPP prevé bloqueo y supresión posterior; el periodo depende de la prescripción de acciones de la relación jurídica correspondiente. El artículo 25 incluye supuestos en que el responsable no está obligado a cancelar. No hay plazo interno aprobado ni borrado completo de cuentas/backups confirmado. Si un evento laboral original debe conservarse, explicar la razón concreta aplicable y limitar su uso conforme a la determinación jurídica; no usar append-only como rechazo automático.

### Oposición

Identificar finalidad y tratamiento específico. Evaluar la causa legítima alegada y, en su caso, la oposición frente a evaluación automatizada en las condiciones del artículo 26; revisar también la excepción cuando el tratamiento sea necesario para una obligación legal. No hay módulo ni lista de exclusión implementados.

### Revocación del consentimiento

Identificar qué tratamiento depende efectivamente del consentimiento. La ley permite revocarlo sin efectos retroactivos y requiere mecanismos/procedimientos en el aviso (artículo 7). No tratar una revocación como cancelación de todo el expediente ni como eliminación de información sustentada en otra base; el responsable debe revisar alcance, efecto prospectivo y excepciones. El mecanismo y sus plazos no están confirmados.

### Limitación de uso/divulgación

Recibir y documentar la petición, identificar el uso/divulgación que se desea limitar y determinar qué opciones pueden ofrecerse. El inventario no acredita una lista de exclusión, preferencia de marketing ni mecanismo técnico general. No prometer una opción que no esté disponible.

## 8. Protección de originales y entrega segura

Los registros `attendance_events` son append-only para los roles de aplicación documentados; snapshots, sesiones, descansos y auditoría pueden estar vinculados. No ejecutar `DELETE`, `UPDATE`, backfill ni modificación SQL para satisfacer una solicitud sin procedimiento y autorización jurídica específicos. Si se concede acceso, filtrar por identidad/empresa y proteger información de terceros. Si hay rectificación, documentar cuál dato derivado o perfil cambia y qué evidencia original se mantiene, sin afirmar que la conservación siempre prevalece sobre el derecho.

Entrega de exportaciones por correo adjunto solo si el canal, cifrado, destinatario y protección son adecuados y aprobados. Preferir canal autenticado o enlace seguro de expiración aprobado. No hay mecanismo ARCO de descarga segura implementado; PDF/XLSX existentes requieren autorización y permisos ordinarios y tienen límites de alcance/capacidad.

## 9. Plantillas de comunicación

Las plantillas requieren personal designado y revisión del caso; no enviarlas automáticamente.

### A. Acuse de recepción

**Asunto:** Confirmación de recepción de solicitud de datos — [folio]

Hola [nombre]:

Recibimos tu mensaje el [fecha y hora] con una solicitud relacionada con [tipo de derecho, si se puede identificar]. El folio de seguimiento es [folio]. Este acuse confirma recepción, no que la identidad haya sido verificada ni que la solicitud proceda. Te contactaremos por [medio seguro] si necesitamos información indispensable para localizar o verificar la solicitud.

Canal y responsable: [completar solo si ya fueron aprobados].

### B. Verificación o aclaración necesaria

**Asunto:** Información necesaria para localizar tu solicitud — [folio]

Hola [nombre]:

Para continuar con el folio [folio], necesitamos únicamente [describir dato o comprobación mínima] porque [explicar motivo]. No envíes contraseñas, PIN, tokens QR ni secretos. Para entregar la información, utiliza [canal seguro confirmado]. Si representas a otra persona, indícanoslo para señalar cómo verificar la representación de forma proporcional.

La solicitud sigue registrada con fecha de recepción [fecha]. El responsable revisará el efecto de esta aclaración sobre los plazos conforme a la ley aplicable; este mensaje no implica reinicio automático de plazos.

### C. Actualización de seguimiento

**Asunto:** Seguimiento de solicitud de datos — [folio]

Hola [nombre]:

Tu solicitud [folio] está en revisión por [responsable: QR asistencia / empresa cliente]. Estado: [estado breve]. Próximo paso: [acción y, si se confirma, fecha]. Esta actualización no anticipa la decisión final.

### D. Respuesta de acceso/rectificación/cancelación/oposición

**Asunto:** Respuesta a solicitud de datos — [folio]

Hola [nombre]:

Respecto de la solicitud recibida el [fecha], el responsable [identidad confirmada] determinó [procedente / parcialmente procedente / no procedente] lo siguiente: [decisión clara por derecho/dato].

Acciones realizadas o fecha para hacerlas efectivas: [detallar]. Datos entregados y medio seguro: [detallar]. Si alguna parte no procede, motivo y base aplicable: [fundamento revisado y concreto]. Puedes responder a [canal confirmado] sobre este folio.

### E. Revocación o limitación

**Asunto:** Respuesta a solicitud sobre consentimiento/uso de datos — [folio]

Hola [nombre]:

Identificamos el tratamiento [finalidad concreta] y determinamos [efecto prospectivo, limitación concedida o razón específica de alcance]. La revocación no tiene efecto retroactivo. Otros tratamientos podrán continuar únicamente si el responsable confirma una base aplicable distinta y lo informa de manera adecuada. Acciones y fecha: [completar].

No usar esta plantilla si no se ha determinado que el tratamiento se funda en consentimiento o si la respuesta carece de revisión jurídica.

## 10. Capacidades actuales frente a propuestas

| Función | Estado según repositorio |
|---|---|
| Consulta de historial y expediente propio | Existe dentro de permisos y elegibilidad actuales; el acceso posterior a baja está pendiente. |
| Exportaciones PDF/XLSX | Existen con alcance, permisos y límites; no constituyen respuesta completa a toda solicitud ARCO. |
| Correcciones/disputas laborales | Existen flujos append-only para incidencias; no son módulo ARCO ni permiten aplicación automática de cambios laborales. |
| Baja/revocación de acceso | Hay desactivación y revocación de credenciales/dispositivos; no equivalen a cancelación/eliminación integral. |
| Buzón ARCO, folios, verificación, tareas, alertas, seguimiento y respuestas | **No implementados/no confirmados.** Este documento propone proceso manual futuro condicionado a aprobaciones, canal seguro y persona responsable. |
| Exportación ARCO integral, bloqueo/supresión automatizados, propagación a proveedores/backups | **No implementados/no confirmados.** Requieren diseño y revisión separados; esta misión no autoriza cambios de código ni borrados. |

## 11. Pendientes para activar el proceso

- Confirmar responsable y persona/departamento que dará trámite, con poderes/alcance.
- Confirmar si `diegoulises1909@gmail.com` será correo exclusivo de privacidad, acceso seguro, responsables alternos y medio alterno.
- Completar domicilio e identidad legal que aparecerán en avisos; aprobar texto del canal.
- Acordar con clientes puntos de contacto, forma segura de remitir solicitudes, reparto de funciones y cooperación en el DPA.
- Autorizar repositorio/manual de folios con acceso restringido, controles de retención y manejo seguro de adjuntos.
- Aprobar verificación de identidad proporcional, entrega segura y procedimiento de persona exempleada.
- Definir criterios de revisión jurídica, bloqueo/cancelación, eventos originales, backups, terceros y respuesta parcial/negativa.
- Alinear aviso integral, simplificado y DPA con el procedimiento. No usar el dominio de Testing como ubicación pública del aviso.

## Fuente legal oficial consultada

[Ley Federal de Protección de Datos Personales en Posesión de los Particulares, Cámara de Diputados](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf), cuya versión consultada indica última reforma DOF **14-11-2025**. Referencias usadas: artículos 7 (revocación sin retroactividad), 21–30 (derechos y requisitos), 31 (plazos), 32–34 (entrega/negativas/costos), 17–18 y 24–25 (conservación, bloqueo, cancelación y excepciones), 26 (oposición). La aplicación concreta a cada responsable y relación laboral requiere revisión de asesoría jurídica mexicana antes de operar.
