# Aviso de privacidad integral — borrador para revisión jurídica

> **BORRADOR — NO PUBLICAR NI USAR PARA RECABAR DATOS.** Requiere confirmar la identidad jurídica y domicilio del responsable, definir roles por cliente y completar los campos marcados. No acredita cumplimiento normativo. **Producción: NO-GO.**

**Versión:** borrador PRIV-003.
**Jurisdicción indicada por el propietario:** México.
**Fuente técnica única:** [`docs/PRIVACY-DATA-INVENTORY.md`](../PRIVACY-DATA-INVENTORY.md).

## 1. Identidad y domicilio del responsable

El servicio se identifica comercialmente como **QR asistencia**. El propietario indicó como responsable legal a **Diego Ulises Ortega Barajas** y proporcionó el correo **diegoulises1909@gmail.com**. Estos datos no verifican por sí solos si el responsable será una persona física, una persona moral, quién tiene facultades para representarla ni quién decide cada tratamiento.

**Responsable que deberá figurar en la versión aprobada:** [CONFIRMAR nombre completo o denominación/razón social, carácter y facultades].
**Domicilio:** [PENDIENTE: domicilio completo de contacto del responsable].
**Correo para privacidad y derechos ARCO:** [PENDIENTE: confirmar si diegoulises1909@gmail.com será el canal formal y quién lo atenderá].
**Sitio de publicación integral:** [PENDIENTE: dominio canónico de Producción]. El dominio `https://asistencia-test.duob.tech/` es de Testing y no deberá usarse como dirección pública de Producción.

## 2. A quién aplica este aviso y separación de responsabilidades

Este borrador describe el tratamiento relacionado con la plataforma QR asistencia. Las empresas que contratan la plataforma administran la relación laboral con su personal, deciden qué datos incorporan, las finalidades laborales y sus plazos, y deben poner a disposición de las personas trabajadoras el aviso que corresponda a su propio tratamiento. La empresa cliente deberá identificar su denominación y contacto en su aviso.

La plataforma puede procesar datos por cuenta e instrucciones de una empresa cliente para habilitar asistencia, historial, reportes y soporte. El papel contractual y legal de cada parte —responsable, encargado u otro— debe confirmarse con los contratos y el flujo real. QR asistencia también podría tratar datos para gestionar sus propias cuentas de cliente, soporte, seguridad y obligaciones contractuales; alcance, base y responsable de esos tratamientos están pendientes de aprobación.

Este documento no sustituye los avisos de las empresas clientes ni un acuerdo de tratamiento de datos.

## 3. Datos personales que podrían tratarse

Según las funciones habilitadas por la empresa cliente y el entorno, podrían tratarse:

- **Cuenta y contacto:** identificador de cuenta, correo, datos de autenticación y estado de sesión.
- **Datos de empresa y trabajo:** nombre, número de empleado, correo si se registra, sucursal, puesto, fecha de ingreso cuando se captura, estado de cuenta/membresía, rol y permisos.
- **Asistencia y organización laboral:** fecha laboral, entradas, salidas, descansos, horario y zona horaria, sucursal, excepciones registradas, métricas y procedencia del dispositivo.
- **Registro directo y conformidad:** movimientos y descansos realmente registrados por Owner, empleado, sucursal, responsable, fecha de captura, versión/hash, referencia al horario histórico y acuse expreso del Employee asociado a una versión exacta. El horario de plantilla no acredita por sí solo asistencia; el silencio no se registra como conformidad.
- **Solicitudes y actuaciones:** motivo y valores propuestos de corrección, evidencia/snapshot relacionado, clasificación de impacto, declaraciones y aclaraciones del trabajador, aceptaciones bilaterales, resolución, disputa e inconformidad, identidades/fechas de actuaciones y metadatos de notificación.
- **Expediente y exportaciones:** datos de jornada, movimientos originales y vigentes, snapshots laborales, autoría/captura, conformidades, versiones, correcciones, disputas e indicadores disponibles que se compilan por empleado y periodo para usuarios autorizados. IDs, hashes y folios pueden ser indirectamente identificables; no se consideran anónimos por sí mismos.
- **Credenciales y dispositivos:** QR de empleado y sus representaciones protegidas, PIN cuando la empresa lo requiera, datos de autorización/revocación de dispositivos y terminales, cookies de sesión y datos técnicos de seguridad.
- **Datos técnicos:** registros de acceso, eventos de auditoría, información de errores y datos de red limitados que puedan derivarse del uso. El inventario de logs de cada proveedor y ambiente está pendiente.
- **Información sobre salud o incapacidad:** la plataforma contempla clasificaciones de incapacidades registradas si la empresa las incorpora. Los campos efectivamente capturados, documentos asociados y su clasificación como datos sensibles deben confirmarse antes de publicar este aviso. No se afirma que la aplicación reciba expedientes clínicos.
- **Cámara y gafete QR:** la cámara puede procesar imágenes en el navegador para decodificar un QR. La documentación técnica no encontró almacenamiento de imágenes por la aplicación; el QR del paso actual se mantiene en memoria y se limpia conforme al flujo descrito. Permisos/capturas propios del navegador o dispositivo están fuera del control confirmado de la aplicación.
- **Ayuda y reportes:** pregunta enviada al chatbot y contenido de un reporte de problema, si la persona usa esas funciones. La integración de reporte puede enviar el formulario a un chat de Telegram si está configurada.

La lista final de campos debe cotejarse con formularios, migraciones, proveedores y configuración de cada cliente. No se han definido aquí datos sensibles adicionales ni su base de tratamiento.

## 4. Finalidades

### Finalidades primarias propuestas para validar

En el contexto de los servicios solicitados por la empresa cliente:

1. Crear y administrar cuentas, empresas, membresías y permisos.
2. Administrar el expediente de empleados y sucursales que la empresa registra.
3. Registrar y consultar entradas, salidas, descansos, horarios, excepciones y contexto laboral mediante QR, PIN configurado por la empresa y dispositivos autorizados.
4. Registrar por Owner movimientos de asistencia que confirme como realmente trabajados, permitir al Employee revisar y conformar la versión exacta y mantener su estado de revisión.
5. Generar historial, indicadores y exportaciones solicitadas por usuarios autorizados, incluido un expediente estructurado por empleado/periodo.
6. Tramitar correcciones bilaterales, declaraciones, aclaraciones, disputas e inconformidades, y conservar la trazabilidad de sus versiones y resolución.
7. Mantener la seguridad de cuentas, credenciales y dispositivos, así como prevenir accesos no autorizados y conservar evidencia técnica necesaria.
8. Atender consultas de ayuda o problemas que la persona decida enviar.

La empresa cliente deberá determinar y describir en su propio aviso las finalidades de gestión de la relación laboral, evaluación de asistencia, administración de horarios, atención de incidencias y conservación de sus registros. La plataforma no declara que la empresa tenga una base jurídica específica ni que cada finalidad esté habilitada en todas las cuentas.

### Finalidades secundarias

No se identificó una finalidad secundaria aprobada en la fuente técnica. **No incorporar marketing, publicidad, perfilamiento comercial ni entrenamiento de modelos como finalidades sin decisión expresa, análisis legal, actualización del aviso y mecanismo de elección que corresponda.**

## 5. Gemini y asistencia automatizada

Si la empresa operadora habilita `GEMINI_API_KEY`, el endpoint de ayuda puede enviar a Gemini una pregunta redactada y hasta tres fragmentos del manual. La redacción por patrones no detecta necesariamente nombres o datos personales expresados en lenguaje natural; no debe considerarse anonimización. La documentación indica que la aplicación no registra preguntas ni respuestas. Si Gemini no está configurado o falla, se usa una respuesta extractiva del manual.

No se debe ingresar en el chat información identificable de trabajadores, datos de salud, PIN, QR, contraseñas ni secretos. El proveedor, producto/plan, condiciones, ubicación, retención, uso del contenido y transferencia aplicable deben confirmarse para cada ambiente antes de activar el servicio con datos reales. No se afirma que Gemini esté habilitado en Producción.

## 6. Cookies, navegador y cámara

La aplicación utiliza cookies de autenticación/sesión. La documentación describe una cookie de terminal `HttpOnly`, `Secure` cuando se usa HTTPS, `SameSite=Strict` y limitada a rutas de API. La lista completa, vencimientos, cookies de preferencias y cualquier cookie de terceros deben verificarse por ambiente antes de publicar; no se declara que exista un banner o gestor de consentimiento.

El escáner puede solicitar acceso a la cámara después de una acción del usuario para leer QR. El aviso definitivo debe presentarse en el punto de captura y explicar que el navegador requiere permiso. No se encontró evidencia de almacenamiento de fotogramas por la aplicación. La función offline QR-047 está suspendida de manera incompleta, con captura deshabilitada por bandera; no se garantiza la limpieza de Service Worker/caché ni debe asumirse que no exista estado local previo. No se afirma uso de geolocalización o biometría.

## 7. Proveedores, destinatarios y transferencias

Los servicios que podrían intervenir, sujetos a configuración y verificación, son:

- **Supabase:** autenticación y PostgreSQL del proyecto configurado. Región, entidad contratante, subencargados y ubicación de datos pendientes.
- **Google Gemini/AI Studio:** solo si la clave se configura; recibe la pregunta redactada y fragmentos del manual como se describe arriba.
- **Telegram:** solo si `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID` están configurados; recibe el reporte de problema dirigido al chat configurado. Confirmar contenido y destinatarios.
- **Hosting, correo/Auth, proxy, CI y GHCR:** el repositorio acredita infraestructura técnica, pero no confirma proveedor ni región del hosting final, correo, proxy ni ubicaciones o términos aplicables.

La lista no implica que cada proveedor esté activo o reciba datos personales en Producción. No se ha comprobado una transferencia internacional concreta. Debe determinarse contractualmente cuáles proveedores actúan como encargados y cuáles son terceros receptores, sus países, finalidades, categorías, términos y mecanismo aplicable. La versión final informará transferencias conforme al flujo real y a la revisión legal; no se presume consentimiento ni excepción.

## 8. Conservación, bloqueo y eliminación

No existe un calendario aprobado con plazos por categoría. Por ello este borrador no promete un periodo numérico. La empresa cliente y QR asistencia deberán definir, según sus funciones y obligaciones aplicables, los periodos para cuentas, expedientes laborales, asistencia, auditoría, correcciones/disputas, reportes, logs, exportaciones y respaldos.

La documentación técnica indica que empleados inactivos e historial pueden conservarse, que los eventos originales son append-only y que la baja revoca acceso operativo, pero no equivale a cancelación o eliminación. La cancelación podrá estar sujeta a análisis de obligaciones, derechos de terceros, disputas y demás excepciones legales aplicables. Debe definirse el bloqueo y la supresión posterior, incluyendo copias y proveedores; no existe aún un procedimiento integral confirmado. La versión final debe incluir plazos y criterios aprobados, no esta descripción provisional.

## 9. Derechos ARCO, revocación y limitación

La persona titular puede solicitar acceso, rectificación, cancelación u oposición en los términos aplicables. **El canal y procedimiento de QR asistencia están pendientes de implementación y aprobación.** El correo informado `diegoulises1909@gmail.com` es provisional y no debe anunciarse como canal operativo hasta que el propietario confirme que será atendido para este propósito y se establezcan identidad, seguimiento, recepción y respuesta. La ley establece, sujeto a su texto vigente y aplicación, que el responsable comunique la determinación dentro de un máximo de veinte días desde la recepción y, si resulta procedente, haga efectivo el derecho dentro de los quince días siguientes; cada plazo puede ampliarse una vez por un periodo igual cuando las circunstancias lo justifiquen (artículo 31). Estos plazos no significan que exista hoy un canal operativo.

La revocación del consentimiento y las opciones para limitar uso o divulgación deben contar con mecanismos y procedimiento definidos. La versión final deberá especificarlos; no se afirma que exista hoy un formulario, módulo ARCO o lista de exclusión. La ley prevé la revocación sin efectos retroactivos (artículo 7). Una solicitud de cancelación no supone necesariamente borrado inmediato: debe analizarse el bloqueo y supresión aplicables, así como las excepciones legales (artículos 17–18 y 24–25). Las solicitudes laborales de corrección/disputa existentes son un proceso distinto y no sustituyen derechos ARCO.

## 10. Cambios al aviso

**Procedimiento pendiente.** Propuesta para aprobación: publicar versión y fecha de actualización en el aviso integral del dominio de Producción confirmado; comunicar cambios materiales por un canal que la empresa cliente pueda hacer llegar a las personas titulares; y conservar versiones anteriores para identificar qué texto se puso a disposición. El dominio de Testing no se utilizará para esta publicación.

## 11. Aprobaciones necesarias

Antes de usar este aviso, confirmar: responsable jurídico y facultades; razón social; domicilio; correo/canal ARCO activo; empresa cliente y roles; campos sensibles; finalidades y consentimientos requeridos; proveedores, regiones y transferencias; retención/bloqueo/supresión; cookies reales; Gemini/Telegram habilitados; dominio de Producción; procedimiento de cambios y texto aprobado por asesoría legal.

## Base legal consultada

Se consultó el texto vigente de la [Ley Federal de Protección de Datos Personales en Posesión de los Particulares, Cámara de Diputados](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf), cuya portada indica última reforma publicada en DOF el **14 de noviembre de 2025**, y el [decreto publicado en el Diario Oficial de la Federación el 20 de marzo de 2025](https://www.dof.gob.mx/nota_detalle.php?codigo=5752569&fecha=20/03/2025). Para este borrador se tuvieron en cuenta, entre otros, los artículos 7–8 (consentimiento y revocación), 14–16 (aviso y modalidades), 17–20 (aviso indirecto, conservación, seguridad y confidencialidad), 21–34 (derechos ARCO y procedimiento), 35–36 (transferencias), y 15, fracción VI (cambios al aviso). La aplicación concreta y cualquier normativa complementaria requieren revisión de asesoría jurídica mexicana antes de publicación.
