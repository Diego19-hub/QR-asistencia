# Acuerdo de tratamiento de datos personales — borrador

> **BORRADOR — NO FIRMAR NI USAR PARA TRATAR DATOS REALES.** Requiere identificar a las partes y revisar con asesoría jurídica mexicana. No declara que las medidas o proveedores estén habilitados en Producción. **Producción: NO-GO.**

**Versión:** PRIV-004, borrador.  
**Inventario central:** [`docs/PRIVACY-DATA-INVENTORY.md`](../PRIVACY-DATA-INVENTORY.md).  
**Fecha de entrada en vigor:** [PENDIENTE].

## 1. Partes y roles

**Responsable/Cliente:** [PENDIENTE: razón social, domicilio, representante y datos de contacto].  
**Proveedor/persona encargada propuesta:** [PENDIENTE: identidad jurídica, domicilio y representante]. El nombre comercial conocido es QR asistencia; el nombre Diego Ulises Ortega Barajas fue indicado por el propietario como responsable legal, pero identidad/facultades y carácter no están acreditados en el repositorio.

Las partes determinarán por cada flujo si el Cliente actúa como responsable y QR asistencia como encargado que trata datos por cuenta de aquel. Si QR asistencia determina finalidades propias (por ejemplo, administración de sus cuentas comerciales o seguridad del servicio), se documentará separadamente el rol, finalidad y datos correspondientes. La asignación no se presume por este borrador.

## 2. Objeto, duración y naturaleza

Este acuerdo regulará el tratamiento que la persona encargada realice para prestar los servicios SaaS descritos en el contrato principal. Duración: [vigencia del servicio y transición]. La terminación del servicio no elimina por sí sola obligaciones de conservación legal, bloqueos, disputas ni copias cuya expiración requiera un ciclo técnico definido.

## 3. Anexo de tratamiento

Antes de firmar, completar este anexo para el servicio y cada cliente:

| Elemento | Definición pendiente / base técnica |
|---|---|
| Finalidad e instrucciones | Alojar/procesar cuentas, permisos, expediente laboral, asistencia, historial, correcciones/disputas y exportación conforme a instrucciones documentadas del Cliente. Confirmar módulos y configuraciones contratadas. |
| Operaciones | Obtención por interfaces/API, registro, organización, almacenamiento, consulta, respaldo/exportación, comunicación a subencargados identificados y disposición según instrucción. Confirmar cada operación real. |
| Titulares | Personal del Cliente (empleados, supervisores, administradores) y usuarios de soporte/contratación, según flujo; confirmar. |
| Categorías | Cuenta/contacto, identificadores laborales, empresa/sucursal, asistencia/horarios, QR/PIN protegidos, dispositivos, auditoría, correcciones/disputas, reportes y datos técnicos. Incapacidad puede implicar datos de salud; campos concretos deben declararse por Cliente. |
| Datos sensibles | [PENDIENTE: identificar los campos sensibles realmente tratados, necesidad, plazo mínimo y consentimiento/base que corresponda.] |
| Duración y conservación | [PENDIENTE: calendario por categoría, bloqueo, legal holds, backups, final de contrato y borrado.] La fuente central no contiene plazos aprobados. |
| Ubicación | [PENDIENTE: regiones de Supabase, hosting, respaldos y demás proveedores habilitados.] |

El Cliente no instruirá datos que no sean necesarios o que no esté autorizado a tratar. Cambios de finalidad o categorías requieren instrucción escrita, análisis y actualización de los avisos/contratos pertinentes antes de ejecutar el cambio.

## 4. Instrucciones y obligaciones del responsable

El Cliente documentará las instrucciones; determinará finalidades y medios esenciales del tratamiento que le corresponden; proporcionará los avisos que procedan; gestionará la legitimidad del origen y calidad de los datos; definirá quién puede acceder; y atenderá decisiones laborales y solicitudes de titulares. La persona encargada avisará si considera que una instrucción contradice normas aplicables, sin asumir por ello asesoría legal para el Cliente.

El Cliente instruirá de forma expresa cualquier acceso excepcional, exportación, conservación por disputa, retorno o disposición. Instrucción, aprobador, alcance y fecha deben quedar registrables; el mecanismo de gestión contractual está [PENDIENTE].

## 5. Obligaciones propuestas de la persona encargada

Sujeto a revisión y contratación, la persona encargada deberá:

1. Tratar datos solo para prestar el servicio y conforme a instrucciones documentadas, contrato y leyes aplicables.
2. Asegurar confidencialidad de personas autorizadas y limitar acceso según función.
3. Mantener medidas administrativas, técnicas y físicas adecuadas al riesgo y descritas en un anexo de seguridad aprobado; comunicar cambios materiales y no prometer controles no comprobados.
4. No vender, usar para publicidad, perfilar trabajadores ni entrenar modelos con datos del Cliente, salvo instrucción y base jurídica específica aprobadas mediante modificación contractual y de aviso.
5. No combinar datos de distintos clientes ni emplearlos para finalidades propias no documentadas.
6. Asistir razonablemente al responsable en solicitudes ARCO, evaluaciones, consultas y cumplimiento de sus obligaciones, considerando la información que la persona encargada tenga disponible.
7. Informar al Cliente de incidentes de seguridad que afecten datos personales sin demora indebida y dentro de **[PENDIENTE: plazo contractual que permita al responsable cumplir sus deberes legales]**, aportando hechos disponibles, alcance y medidas; no afirmar detección o notificación que no se haya confirmado.
8. Mantener registros de instrucciones, accesos y actuaciones en el alcance pactado, sujetos a controles y plazos aprobados.
9. Al terminar, devolver/exportar o suprimir los datos de acuerdo con la instrucción documentada, salvo deber legal de conservación; documentar excepciones y acceso restringido.

Este listado es propuesta contractual; no certifica la implementación actual ni sustituye obligaciones no delegables del responsable.

## 6. Seguridad y confidencialidad

La fuente central documenta aislamiento multiempresa basado en controles de aplicación/RLS/RPC, credenciales protegidas, cookies de terminal con atributos específicos y auditoría de ciertas operaciones. Son descripciones del diseño/código, no certificaciones ni afirmaciones de configuración efectiva de Producción. Un anexo debe inventariar el estado de medidas reales antes de firmar, incluyendo:

- gestión de identidades, permisos y revocaciones;
- cifrado en tránsito/en reposo y gestión de llaves por proveedor;
- seguridad de hosting, base, backups, logs y terminales;
- control de acceso del personal, confidencialidad y capacitación;
- detección, respuesta y notificación de incidentes;
- pruebas, continuidad, recuperación y eliminación.

La persona encargada documentará el alcance de sus medidas y cambios relevantes; se pactarán auditoría/evidencia, límites razonables, cooperación, costos y protección de secretos: **[PENDIENTE DE NEGOCIACIÓN]**. No se concederá acceso de auditoría que exponga datos de otros clientes.

## 7. Subencargados y transferencias

La lista siguiente es solo un inventario condicional, no autorización ni prueba de uso real:

| Servicio potencial | Función observada | Estado que debe confirmarse antes de autorizar |
|---|---|---|
| Supabase | Auth y PostgreSQL configurados por ambiente | Entidad/ubicación, región, DPA, subencargados, retención y condiciones. |
| Google Gemini/AI Studio | Pregunta redactada + hasta tres fragmentos del manual si `GEMINI_API_KEY` está configurada | Activación, producto/plan, términos, datos recibidos, país/retención, controles de entrenamiento y mecanismo de autorización. |
| Telegram | Reportes si `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` están configurados | Habilitación, campos transmitidos, destinatarios del chat, país, acceso y conservación. |
| Hosting, correo/Auth, proxy, CI/GHCR y backups | La arquitectura menciona Docker/Next, GitHub Actions y GHCR Testing; proveedor/ubicación de producción no constan | Identificar legalmente a cada proveedor, función, datos, país, términos y si es subencargado o tercero receptor. |

No se identificó una transferencia internacional concreta para Producción. Antes de procesar datos reales, las partes deben completar anexo con nombre, servicio, finalidad, ubicación, categorías, salvaguardas y mecanismo legal aplicable. Aprobación, notificación u objeción a nuevos subencargados y eventual cargo/proceso: **[PENDIENTE DE ACORDAR]**. No asumir que toda comunicación a infraestructura sea jurídicamente una transferencia ni que esté exenta; determinarlo para cada flujo conforme a la ley y los contratos.

## 8. Solicitudes ARCO y asistencia

El responsable mantiene la relación con las personas titulares y decide las respuestas. La persona encargada remitirá prontamente al responsable cualquier solicitud que reciba directamente y no responderá en nombre del responsable salvo instrucción documentada. Procedimiento seguro para remisión, autenticación mínima, cooperación, plazos internos y costos: **[PENDIENTE DE DEFINIR]**. El correo del propietario indicado no es un canal operativo acordado.

El mecanismo laboral de solicitud de corrección/disputa no sustituye el ejercicio de derechos ARCO. La exportación de asistencia no es necesariamente una copia completa de todos los datos personales que trate cada parte.

## 9. Incidentes

La persona encargada notificará al responsable conforme al plazo de la cláusula 5, preserve evidencia y cooperará con investigación, mitigación y cumplimiento de notificaciones que correspondan. Contactos 24/7/alternos, severidad, contenido mínimo, canal seguro, actualizaciones y cooperación con autoridades: **[PENDIENTES]**. No se crea aquí una garantía de ausencia de incidentes.

## 10. Conservación, devolución y eliminación

El responsable dará instrucción sobre retorno o eliminación al finalizar la finalidad/servicio, identificando formato, destinatario y fecha. Se determinarán plazos de exportación, retención de respaldos, purga, borrado de copias y acreditación de eliminación en un anexo. No inventar plazos ni prometer borrado inmediato de respaldos no purgados.

Si una norma, disputa u obligación exige conservar datos, la parte que los conserve restringirá su tratamiento a esa finalidad y lo informará a la otra parte cuando sea legalmente posible. El manejo de solicitudes de cancelación, bloqueo, conservación laboral y legal holds debe resolverse por instrucción del responsable y revisión jurídica; los eventos originales son append-only en las cuentas de aplicación y pueden requerir disposición diferenciada.

## 11. Cooperación, auditoría y responsabilidad

Alcance de auditorías, evidencia de cumplimiento, asistencia regulatoria, costos, asignación de responsabilidad, límites, indemnizaciones, seguro, ley y jurisdicción: **[PENDIENTE DE NEGOCIAR]**. No se limita por este borrador ningún derecho de una persona titular ni obligación legal imperativa.

## 12. Anexos requeridos antes de firma

1. Identificación de partes y responsables, contactos y representación.
2. Inventario de tratamiento de cada cliente (categorías, finalidades, titulares, campos sensibles, instrucciones y plazo).
3. Anexo de proveedores/subencargados, regiones y transferencias.
4. Anexo de medidas de seguridad confirmadas por ambiente.
5. Procedimientos ARCO, incidentes, continuidad, devolución y eliminación.
6. Contrato SaaS, módulos, precio, disponibilidad, soporte y terminación aprobados.

## Fuentes legales consultadas

- [LFPDPPP vigente, Cámara de Diputados](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf), texto oficial que indica última reforma DOF 14-11-2025: definiciones de responsable/encargado/transferencia (art. 2), principios y aviso (arts. 5–20), derechos ARCO (arts. 21–34), transferencias (arts. 35–36) e incidentes de seguridad (art. 19). La aplicación a estos contratos requiere revisión jurídica.
- [Ley Federal del Derecho de Autor, Cámara de Diputados](https://www.diputados.gob.mx/LeyesBiblio/pdf/122_010720.pdf), consultada solo como referencia para la cláusula de propiedad intelectual; cadena de titularidad del software de QR asistencia no verificada.

