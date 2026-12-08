# Flujos de acceso

Este documento resume las rutas observadas en el árbol del repositorio. Los controles exactos deben verificarse en la implementación y pruebas antes de afirmar una propiedad de seguridad.

| Actor | Entrada | Destino observado | Componentes principales |
|---|---|---|---|
| Owner | `/login`, `/auth/callback`, `/auth/confirm` | `/admin` o selección de empresa | `src/app/(auth)`, `src/app/(admin)`, `src/lib/access` |
| Supervisor | sesión, membresía activa y sucursal activa asignada; el servidor habilita el navegador al cargar el escáner | `/scanner` | `src/app/(supervisor)/scanner`, `/api/supervisor/scanner/context`, `/api/attendance/scan` |
| Empleado | sesión autenticada | `/mi-qr` | `src/app/(employee)/mi-qr`, `/api/employee/portal`, rutas API de credenciales |
| Owner que invita | `/admin` | invitación por correo o enlace individual WhatsApp | `src/app/(admin)/admin`, `/api/admin/access`, `/api/admin/access/invitations/:id/share-link`, `src/lib/access` |
| Invitado por WhatsApp | enlace `/invitacion/compartida#t=…` | sesión Auth confirmada, luego empresa/rol autorizados | `/api/invitations/share/accept`, RPC `accept_company_user_share_invitation` |

## Revisión para cada flujo

1. Validar sesión en servidor y rechazo de usuario anónimo.
2. Resolver membresía activa y empresa elegida desde estado confiable.
3. Comprobar permiso para la acción y alcance de sucursal cuando aplique.
4. Verificar RLS, grants y funciones SQL; no asumir que la protección del UI basta.
5. Revisar expiración, revocación, reuso y destinatario de credenciales/invitaciones.
6. Confirmar que las respuestas y logs no revelen secretos ni permitan enumerar usuarios.

## Propuestas de corrección por Supervisor (QR-065.8)

El módulo de propuestas aparece plegado debajo del escáner en `/scanner` solo cuando la membresía seleccionada y activa es de Supervisor. Las rutas `GET/POST /api/supervisor/attendance-adjustments` y `GET /api/supervisor/attendance-adjustments/context` usan un alcance específico; no amplían `resolveAdminScope`. En cada solicitud se revalidan identidad Auth, membresía de Supervisor activa, `attendance.adjust`, sucursal asignada y empleado activo. Las RPC `get_supervisor_attendance_correction_branches` y `list_supervisor_attendance_adjustments` repiten la autorización en PostgreSQL y limitan respectivamente el contexto de sucursal y los metadatos de estado; la lista no devuelve motivo, propuesta, snapshots ni evidencia cruda.

El trigger de `attendance_adjustments` conserva `requested_by` como la identidad autenticada y fija `proposer_party='supervisor'`. Las jornadas registradas usan el snapshot original existente. Para una fecha sin sesión se reutiliza `create_unrecorded_attendance_correction`: conserva el origen como corrección declarada y no crea eventos QR. Una asignación y zona horaria históricas ambiguas o no disponibles no se sustituyen por datos inventados; el contexto indica si la zona se verificó históricamente.

La tabla de respuestas sigue aceptando solamente `owner` y `employee`. Una propuesta del Supervisor no crea respuestas; ambos deben aceptar expresamente la misma versión. Supervisor no puede llamar con éxito al RPC de respuesta, revisar administrativamente ni aplicar. La bandera de aplicación conserva su valor predeterminado deshabilitado. Se reutiliza la notificación existente del evento de nueva solicitud; su audiencia sigue dependiendo de `attendance.review_adjustments`, que no se otorga al Supervisor. El panel solo muestra estados mínimos y no acepta consentimiento ni altera el escáner.

Cada propuesta nueva recibe una versión secuencial por sesión bajo bloqueo de la sesión. Las propuestas posteriores hacen que las anteriores sin resolución queden sustituidas: la base rechaza nuevas respuestas a una versión sustituida y la función interna de aplicación vuelve a comprobar que se trate de la versión más reciente. La lista mínima marca `superseded` para que el portal no presente esas propuestas como pendientes vigentes. Los consentimientos históricos no se borran; no pueden aplicar una versión anterior. Las respuestas repetidas conservan su semántica idempotente, pero no pueden crear una resolución para una versión sustituida.

## Duración opcional de sesión

En `/login`, la opción “Mantener sesión iniciada en este dispositivo” controla la duración de las cookies SSR de Supabase Auth. Desmarcada, las cookies de Auth son de sesión del navegador; marcada, se conservan hasta 30 días para que el proxy SSR pueda renovar la sesión con el mecanismo existente. La preferencia se guarda en una cookie `HttpOnly` sin credenciales; no se almacenan contraseñas ni se usa `localStorage`. El límite de cookie no amplía la vigencia que imponga Supabase Auth: sesiones expiradas o revocadas siguen requiriendo autenticación. Al abrir `/login` con una sesión válida se reanuda una membresía activa seleccionada previamente; si hay varias y no existe una selección válida, se conserva la pantalla de selección. Las invitaciones pendientes mantienen prioridad. “Cerrar sesión” revoca la sesión Auth mediante Supabase y elimina las cookies de selección y preferencia.

## Enlaces permanentes de acceso (QR-001)

La configuración administrativa muestra enlaces absolutos para `/scanner` y `/mi-qr`, construidos con el origen canónico de `APP_BASE_URL`. Los enlaces no incluyen empresa, correo, PIN, token ni identificadores. WhatsApp recibe solo un texto general y la URL codificados; no se requiere número destinatario.

Los enlaces son puntos de entrada, no credenciales. `/scanner` vuelve al login con un destino de retorno permitido y valida sesión, membresía activa de supervisor, permiso de escaneo y al menos una sucursal activa asignada. Al cargar la página autenticada, un `POST` protegido por origen crea o reutiliza la autorización del navegador para la primera sucursal asignada; no requiere aprobación administrativa adicional. El token aleatorio se guarda solo en una cookie `HttpOnly` y en la base se conserva su hash. Cada operación de escaneo vuelve a validar membresía, empresa, sucursal asignada, estado de sucursal y dispositivo. Quitar la sucursal o desactivar la membresía revoca el alcance del dispositivo. El permiso normal de cámara sigue dependiendo del navegador y del sistema operativo y solo se solicita al pulsar “Abrir cámara”. Si falta la RPC de autorización en el esquema de Testing, la API devuelve `scanner_schema_not_ready`; la interfaz lo presenta como actualización pendiente y detiene el sondeo automático. Los errores transitorios se reintentan como máximo tres veces, con reintento manual disponible. `/mi-qr` sigue validando sesión, membresía activa de empleado y expediente propio activo vinculado. El retorno de login acepta únicamente `/scanner` o `/mi-qr`; el destino solo se conserva si coincide con el rol activo. Las identidades con varias membresías conservan la selección explícita de empresa y rol. Si existen invitaciones pendientes, el flujo de invitación mantiene prioridad sobre la navegación al destino.

### Identidad de terminal autónoma (QR-039)

La identidad de terminal reutiliza `public.authorized_devices` y `private.device_token_hashes`, con `device_type='autonomous_terminal'`, empresa y sucursal obligatorias y sin `membership_id` de supervisor. Owner activo con `devices.manage` puede autorizarla para una sucursal activa; la RPC devuelve el secreto aleatorio una sola vez y la base conserva solo SHA-256. El listado no devuelve credenciales y la revocación conserva el hash como tombstone y audita el cambio. RLS oculta estas filas del acceso directo y bloquea su alta/edición/eliminación directa.

**Rol Admin retirado (QR-050.2):** solo Owner, Supervisor y Empleado son roles operativos. La base impide asignar Admin a membresías o invitaciones pendientes y elimina su catálogo de permisos. La etiqueta enum se conserva únicamente para invitaciones aceptadas/revocadas históricas; esos registros no conceden acceso y no se reescriben.

QR-040 agrega `public.scan_autonomous_attendance_terminal` y `public.confirm_autonomous_attendance_terminal`, las únicas RPC `SECURITY DEFINER` ejecutables por `anon`. No reciben `company_id`: derivan empresa, terminal y sucursal de la credencial bearer; verifican terminal activa/no revocada, sucursal activa, QR vigente del empleado y pertenencia a esa sucursal. Delegan al mismo motor `scan_employee_attendance`/`confirm_employee_attendance`, conservando transiciones, descansos, instantáneas e idempotencia. El motor respeta `companies.require_employee_pin`: si está activo exige el PIN existente; no cambia la opción ni agrega un PIN. `attendance_events.device_id` conserva la terminal origen; `recorded_by` queda nulo para no atribuir eventos a una persona ficticia y un trigger impide incoherencias entre tipo de dispositivo y actor. Las RPC supervisor existentes conservan su ACL y rama de autorización. No hay UI definitiva, cola/offline ni sincronización posterior. La credencial es bearer persistente hasta revocación; debe custodiarse en el dispositivo y revocarse si este se pierde.

### Administración de terminales (QR-041)

La página existente `/admin/supervisores` administra terminales junto con dispositivos de supervisión. `GET` llama `list_autonomous_attendance_terminals`; `POST` deriva la empresa de la membresía activa y llama `authorize_autonomous_attendance_terminal`; `DELETE` llama `revoke_autonomous_attendance_terminal`. Las RPC revalidan `devices.manage`, empresa y sucursal; el endpoint no acepta empresa/rol como autoridad del cuerpo. No se agregaron tablas ni RPC.

La respuesta de alta usa `Cache-Control: no-store` y contiene el bearer solo en esa respuesta. El navegador no lo pone en URL, DOM como texto, logs de aplicación, `localStorage` ni `sessionStorage`: genera un QR en canvas en memoria, visible hasta dos minutos y borrado al cerrar o cambiar empresa. El bearer permanece vigente hasta revocación; la pantalla advierte que debe mostrarse solo al dispositivo administrado. El listado retorna metadatos y estado, nunca la credencial; revocar requiere confirmación explícita. E2E local autenticado 1/1 aprobó alta, alcance de sucursal, consulta, revocación, permisos y ausencia del secreto en URL/DOM/Web Storage. El test encontró y se corrigió una invalidación de `companyIdRef` durante el ciclo inicial de efectos de React Strict Mode. El scanner UI, recepción/almacenamiento seguro en la terminal y modo offline no están incluidos.

Copiar usa primero la API del portapapeles y recurre a `document.execCommand("copy")` cuando la API falta o rechaza el permiso. Si ambos métodos fallan, el enlace permanece seleccionable y se informa cómo copiarlo manualmente.

### Terminal de autoservicio (QR-042)

`/terminal` es una superficie sin sesión de supervisor ni acceso administrativo. El primer escaneo consume el QR temporal de QR-041 mediante `POST /api/autonomous-terminal/pair`; el servidor valida el bearer con `get_autonomous_attendance_terminal_context` y lo fija en una cookie `HttpOnly`, `Secure` en HTTPS, `SameSite=Strict`, limitada a `/api/autonomous-terminal`. El bearer no vuelve en respuestas, URLs ni Web Storage. Contexto y operaciones se revalidan en cada solicitud; `POST /attendance` acepta exclusivamente previews/confirmaciones y llama las RPC anon-only de QR-040. El QR del empleado solo se conserva durante el paso actual en memoria del componente y se limpia al terminar/cancelar/fallar o perder conectividad. La cámara usa ZXing y permanece abierta para el siguiente escaneo; el sonido y la confirmación visual ocurren después de aceptar el servidor. La idempotencia sigue siendo responsabilidad del RPC existente.

La terminal no crea una sesión Auth ni puede entrar a las rutas administrativas o al escáner de supervisor. Se respeta `companies.require_employee_pin`: cuando está habilitado, se solicita el PIN configurado actualmente y el servidor lo vuelve a validar; QR-042 no lo altera ni lo omite. Sin conectividad no se registra ni se almacena una cola local. Revocación del dispositivo o baja de la sucursal invalida el contexto y borra la cookie al siguiente sondeo/operación. La autenticación es bearer persistente hasta revocar; la seguridad de la terminal física, custodia del dispositivo y pruebas con cámara/hardware reales siguen siendo pendientes operativos.

E2E local QR-042 usó Auth/Supabase/HTTP reales y datos sintéticos para validar el intercambio de cookie, PIN no requerido para el fixture, aislamiento, asistencia, idempotencia y revocación; el runner verificó un único evento con `device_id` de terminal y empresa/sucursal correctas. El atributo `Secure` se comprobó con `x-forwarded-proto=https`; el navegador local por HTTP usa cookie no Secure. El propietario reporta que QR-042 y QR-043 fueron validadas manualmente. No se aportaron resultados desglosados de hardware, cámara, escenarios o mediciones; por tanto, esa aceptación se registra como declaración del propietario y no se le atribuyen comprobaciones específicas. Las pruebas automatizadas descritas arriba son evidencia separada.


### Diseño offline propuesto (QR-044; no implementado)

El modo actual depende de RPC online; ZXing y el contexto de terminal no hacen persistente una autorización offline. No se encontraron PWA/Service Worker ni IndexedDB. Mantener el Service Worker limitado a recursos estáticos y nunca cachear APIs, HTML autenticado ni respuestas de asistencia.

La siguiente fase requeriría un lease firmado y de expiración corta para la terminal, más un manifiesto firmado de hashes QR activos vinculados a empleado/sucursal. La terminal valida firmas con clave pública fijada; al vencer el lease/manifiesto deshabilita capturas. El manifiesto crea una ventana inevitable de revocación mientras no hay red. No persistir QR claro ni PIN; un QR visto offline se reduce a hash antes de entrar en una cola IndexedDB limitada y cifrada. El cifrado del navegador mitiga lectura casual del almacenamiento, pero no protege frente a XSS/origen comprometido ni acceso al perfil del dispositivo.

Cada elemento conserva UUID idempotente y secuencia local monotónica; el reloj local es metadato no confiable. Al reconectar, enviar en orden y revalidar en servidor empresa, sucursal, lease, QR vigente, estado del empleado y transición; integrar la aceptación con la RPC/motor existente dentro de transacción. El servidor genera `occurred_at`. Solo tras aceptación del servidor se elimina/confirma la cola y se muestra como asistencia; hasta entonces el registro es **pendiente local**. Un rechazo bloquea los elementos posteriores dependientes de la misma jornada y requiere revisión explícita, nunca confirmación parcial silenciosa.

Si `require_employee_pin` está activo, el flujo offline debe permanecer deshabilitado: no existe validación confiable sin servidor y no se almacenará PIN/verificador. Antes de implementar, definir plazo máximo de lease/manifiesto, tratamiento laboral del tiempo offline, sincronización de dispositivos concurrentes, retención/cifrado de la cola y resolución de rechazos. Producción NO-GO.


### Consistencia temporal y contrato definitivo de sincronización (QR-045/062.1; propuesto, no implementado)

**Decisión de arquitectura:** `captured_at_local` es evidencia declarada para revisión, nunca una hora laboral aceptada automáticamente. El límite de lease de ocho horas acota una autorización, no certifica el reloj. `OFFLINE_CAPTURE_ENABLED=false` se mantiene en el producto distribuido hasta aprobar este contrato y completar su implementación/validación.

#### Tiempos y semántica

- `captured_at_local`: valor original declarado por el navegador, conservado junto con su zona IANA; es manipulable y no prueba la hora física. Se guarda literalmente como evidencia, sin normalizarlo ni usarlo para asistencia, retardos, descansos o fecha laboral.
- `received_at`: timestamp generado por PostgreSQL al recibir y persistir la carga. Sirve para auditoría/orden de recepción; no sustituye la hora capturada.
- `occurred_at`: no existe en la fila de evidencia y no se deriva automáticamente de ninguno de los dos anteriores. Solo puede establecerse en una resolución laboral posterior con una fuente/resolución autorizada, identificable y auditable. Esa decisión no modifica ni borra los eventos originales.

La aplicación ya no debe usar la aceptación técnica de una captura como sinónimo de asistencia. La captura y recepción solo producen **evidencia**, no una jornada confirmada.

#### Modelo mínimo propuesto

1. `autonomous_terminal_offline_leases`: emisión registrada por servidor con ID, dispositivo, empresa/sucursal derivadas de la credencial, `issued_at`, `expires_at`, `key_id`, huella del manifiesto y estado/revocación. Nunca almacena la credencial bearer en claro.
2. `autonomous_terminal_offline_manifest_items`: snapshot protegido por lease que vincula cada QR-hash incluido con el empleado que era elegible al emitirlo. Sin este vínculo histórico, reemisión/revocación del QR puede impedir identificar una captura antigua. No se expone por Data API ni a la terminal.
3. `attendance_offline_evidence`: fila inmutable por captura: empresa, sucursal, terminal, empleado resuelto o desconocido, lease, ID idempotente, secuencia, tipo, hash QR, hora local literal/zona, `received_at`, digest del payload, estado y códigos de motivo. No guarda QR/PIN claro, no escribe `attendance_events` y `occurred_at` no se permite en esta tabla.
4. Aplicación futura: ampliar el modelo de correcciones para vincular evidencia offline, también cuando aún no exista sesión; y una relación append-only de resolución efectiva, consumida por las consultas laborales. Reutilizar `audit_log` para transiciones y la clasificación/disputa existentes; no crear un segundo historial de auditoría. No crear estas tablas todavía.

Tablas/funciones de evidencia sin lectura/escritura directa para `anon`/`authenticated`; RPC estrechas y con `search_path` vacío derivan terminal y alcance de la cookie bearer, verifican su hash, lease/manifest persistidos, límites y permisos. Los endpoints no aceptan autoridad de empresa, sucursal, empleado ni actor desde el cuerpo. Ninguna ruta usa `service_role` para saltar controles.

#### Estados y ACK

`pending` existe solo en IndexedDB. Una recepción usa una transacción única: validar lote acotado; insertar evidencia y resultado inicial; fijar `received_at` server-side; escribir auditoría/acuse; confirmar el commit. **Solo el ACK que devuelve IDs, digest y estado de filas ya comprometidas permite retirar esas filas locales.** Si hay corte antes del ACK, se reenvía el mismo UUID y digest; el servidor devuelve el resultado guardado. Si el ID se repite con payload distinto, no se sobrescribe: se registra conflicto y se bloquea la secuencia dependiente.

Estados server-side de evidencia:

- `received`: persistida íntegramente y con ACK durable; no implica validez laboral.
- `in_review`: exige revisión por hora declarada no verificable, lease vencido/revocado, cambio de sucursal/empleado/PIN, secuencia incompleta, transición/conflicto, descanso sin regla histórica verificable u otra incertidumbre.
- `accepted`: una resolución autorizada acepta la evidencia como sustento; **no significa que se aplicó al resultado laboral**.
- `rejected`: resolución/rechazo documentado; la evidencia y motivo permanecen sujetos a retención aprobada.

Transiciones permitidas: `received -> in_review -> accepted|rejected`; no hay reapertura ni mutación de payload. El registro `pending` local pasa a `received` solamente tras commit. Un ACK de rechazo también requiere que el rechazo y su motivo estén persistidos. Capturas desconocidas o con lease imposible de asociar no se borran localmente; se conservan y requieren recuperación autorizada. La UI separa pendiente local, recibida, en revisión, aceptada como evidencia y rechazada; ninguna etiqueta afirma “asistencia confirmada”.

#### Validación, orden y excepciones

- El servidor valida cada operación contra el bearer de terminal y registro de lease; deriva empresa/sucursal/dispositivo del servidor; comprueba que lease y manifiesto fueron emitidos por una clave admitida y no alterados; QR-hash pertenece al snapshot de ese lease; identifica al empleado histórico; y aplica límites de 100 capturas/256 KiB por lote, 1,000 credenciales por manifiesto y vigencia actual de ocho horas. No se aumentan topes sin medición/aprobación.
- El PIN requerido deshabilita emisión/captura. Nunca se almacena PIN ni verificador. Si cambió la política desde la emisión, la captura queda en revisión/rechazo y no se aplica automáticamente.
- La revocación desconectada no es instantánea. Al reconectar, una terminal ahora revocada no puede crear asistencia. Para no perder una cola previamente emitida, se puede permitir **solo recepción en cuarentena de evidencia**, ligada a un lease registrado anterior a la revocación; no lectura de datos ni aplicación laboral. Credenciales/leases desconocidos no permiten asociar una carga; la cola local se conserva.
- Lease/manifiesto vencidos al sincronizar, hash no elegible, empleado inactivo/movido, reloj divergente, evento fuera de ventana, regla de descanso ausente, estado PIN incompatible o duda temporal se persisten como `in_review`/`rejected` con motivo; no generan `attendance_events`.
- Secuencia se valida por terminal+lease; lotes se procesan en orden. La transacción bloquea el lease y serializa la decisión por empleado. Huecos, reordenamiento, UUID con contenido distinto o transiciones incompatibles ponen ese punto y eventos dependientes en revisión; no se salta ni acepta parcialmente una secuencia laboral. Reintentos idénticos devuelven los estados originales.
- Para break-start se debe resolver la regla de descanso vigente para la fecha laboral que eventualmente determine la resolución; la captura actual lleva `breakRuleId: null`, por lo que no basta con pasarla al RPC online.
- Tras cierre/reinicio: reabrir IndexedDB v1 sin borrar filas, descifrar con la CryptoKey existente, verificar integridad y ordenar. La ancla monotónica se considera perdida: bloquear **nuevas** capturas hasta lease/manifest fresco en línea; capturas viejas permanecen locales y se envían solo como evidencia para revisión. Migraciones locales de IndexedDB deben ser aditivas y no eliminar DB/clave/datos. Un worker antiguo debe identificarse por origen/script y retirarse sin tocar workers/cachés ajenos; nunca confiar en su shell para autorizar captura.

#### Correcciones y conversión laboral

QR-020–024 no resuelve este caso por sí solo. Reutilizable: snapshots inmutables, clasificación server-side, auditoría, declaraciones append-only y controles de lectura/sucursal. Incompatible hoy: `attendance_adjustments.session_id` es obligatorio y sus snapshots nacen de una sesión/eventos existentes; `attendance_disputes` referencia una solicitud de ajuste y permanece abierta; `approved` es solo revisión administrativa; no existe resolución independiente ni aplicación. Un registro offline puede ser un `clock_in` sin sesión ni evento sobre el cual crear el ajuste.

Por tanto, extender el flujo existente —sin duplicar disputa/auditoría— para adjuntar evidencia offline a una solicitud, admitir casos sin sesión y conservar la voz/disputa del trabajador. La conversión efectiva necesita una autoridad resolutora independiente, verificación de conflictos y una RPC autorizada/auditada. Como las marcas originales son inmutables y el trigger actual exige orden temporal, la decisión debe materializarse como **resolución/overlay laboral versionado append-only**, no mediante DML directo sobre `attendance_events`; historial, resumen, calendario y exportaciones deberán consumir esa resolución de forma coherente. Si no existe la autoridad independiente, `accepted` solo acepta la evidencia y no hay conversión laboral.

#### Criterios de aceptación antes de habilitar

- Receipt y ACK sobreviven pérdida de conexión entre commit/respuesta; repetición del mismo UUID/digest no duplica y payload divergente se bloquea.
- Permisos efectivos impiden DML directo; RPC valida bearer, emisión de lease, manifest snapshot, empresa/sucursal/empleado, estado actual, PIN y límites. Pruebas negativas cubren `anon` arbitrario, credenciales revocadas, otros tenants/sucursales y manifest alterado.
- Captura, recepción y hora laboral se presentan separadas. No hay `attendance_events` ni impacto en cálculos antes de resolución independiente explícita.
- Pruebas locales desechables cubren concurrencia, orden, retries, ruptura/reinicio real del navegador, Service Worker antiguo, cola cifrada antigua, lease vencido, terminal revocada, QR revocado, cambio de branch, PIN, descanso/regla histórica y conservación de rechazados.
- `OFFLINE_CAPTURE_ENABLED=false` permanece en imágenes/configuración distribuida. Solo cambiarlo mediante autorización posterior y después de gates integrales.

#### Etapas propuestas

1. Aprobar este contrato y definir la autoridad independiente, su acreditación/conflictos y la retención/lectura de evidencia conforme a PRIV-006.
2. Añadir migraciones nuevas para registro de lease/manifest, evidencia y RPC de recepción; verificar grants/RLS efectivos.
3. Restaurar UI/cola, recuperación tras reinicio, sync serial con ACK y estados claros; agregar manejo conservador del Service Worker antiguo.
4. Extender correcciones y consultas con resolución append-only, sin cambiar originales; probar todas las proyecciones y disputas.
5. Validar en Supabase/Next desechables; solo una aprobación separada podrá habilitar captura. Hasta entonces QR-047 está suspendida y Producción NO-GO.

### Autorización offline (QR-046) y captura local (QR-047; sincronización no implementada)

`GET /api/autonomous-terminal/offline-capability` revalida en cada emisión la cookie bearer de la terminal con la RPC de contexto existente y el RPC `get_autonomous_terminal_offline_manifest`. La función obtiene terminal, empresa y sucursal exclusivamente de la credencial de terminal; consulta solo empleados activos con QR no revocado de esa sucursal. Devuelve hasta 1,000 hashes SHA-256 hexadecimales, sin nombre, número de empleado, ID laboral, PIN ni token QR. Más de 1,000 rechaza la emisión completa (HTTP 413), sin truncar. La RPC es ejecutable solo por `anon` con la credencial de terminal; no concede acceso a tablas privadas ni permite invocar asistencia. El hash del QR es un verificador dentro del manifiesto: no es bearer ni reemplaza el token QR original que exige el motor online.

La aplicación firma independientemente lease y manifiesto con Ed25519. Ambos incluyen `schemaVersion: 1`, `keyId`, `issuedAt`, `expiresAt`, `leaseId` y el alcance terminal/empresa/sucursal; el lease dura como máximo ocho horas y el manifiesto comparte su vigencia. El endpoint entrega la clave pública y su `keyId` por TLS junto con los datos, pero el futuro cliente deberá fijar la clave a través del canal de vinculación confiable; no debe confiar en una clave recibida sin autenticarla. Configuración de servidor requerida: `QR_OFFLINE_SIGNING_KEY_ID`, `QR_OFFLINE_SIGNING_PRIVATE_KEY_BASE64` y `QR_OFFLINE_SIGNING_PUBLIC_KEY_BASE64` (PEM Ed25519 codificados en Base64). Sin una pareja válida el endpoint falla cerrado con 503; no hay fallback ni clave predeterminada. Rotación significa emitir una nueva `keyId` y distribuir su clave pública confiablemente antes de retirar la anterior.

Empresas con `require_employee_pin=true` reciben 409 y no pueden renovar lease/manifiesto. La revocación de terminal impide nuevas emisiones, pero no puede invalidar de inmediato un lease ya copiado mientras la terminal permanezca desconectada. El reloj local puede retroceder y no existe un reloj confiable para probar vencimiento físico. Una futura recepción de capturas vencidas deberá preservar la evidencia como no aceptada, sin crear eventos.

QR-047 añade en el navegador una verificación Ed25519 de lease/manifiesto, sus versiones, alcance idéntico, vigencia máxima de ocho horas, vigencia del manifiesto y hasta 1,000 hashes QR únicos. La primera clave pública se fija al recibir la autorización por la conexión HTTPS de la terminal y se persiste cifrada; renovaciones que cambien la clave fallan cerradas y requieren nueva vinculación online confiable. Esta confianza inicial depende de la seguridad del origen HTTPS y no resiste un origen comprometido.

El Service Worker atiende únicamente `/_next/static/` y la ruta pública exacta `/terminal`; no intercepta ni guarda API, cookies o respuestas de asistencia. IndexedDB cifra el lease/manifiesto y cada captura con AES-256-GCM y una CryptoKey no exportable del navegador. La cola acepta hasta 100 capturas o 256 KiB. Metadatos opacos (`id`, secuencia, `leaseId`, IV y tamaño) permanecen legibles; el contenido cifrado incluye UUID asociado vía AAD, hash SHA-256 del QR, hora local declarada/zona horaria, movimiento declarado y referencia de lease. No persiste QR, PIN, nombre ni identidad en texto plano. El hash solo compara con el manifiesto: no autentica ni registra una asistencia.

En desconexión, ZXing puede preparar una captura solo si la autorización, la firma, el manifiesto, la hora y capacidad están vigentes, el Service Worker está listo y la empresa no exige PIN. El movimiento es una declaración del operador: no valida transición laboral ni crea un evento. La captura queda **pendiente local, no confirmada**. No existe sincronización, recepción server-side ni revisión en QR-047. La ancla monotónica se pierde al recargar; por seguridad la cola debe conservarse visible y las capturas nuevas quedar bloqueadas hasta renovar online.

**Estado operativo REL-001:** QR-047 permanece suspendida. `OFFLINE_CAPTURE_ENABLED=false`; la terminal no obtiene lease, no restaura ni escribe capturas, no registra el Service Worker y oculta la interfaz offline. Al abrir `/terminal`, se elimina únicamente el registro cuyo script sea el `/sw.js` propio y la caché `qr-terminal-static-v1`; IndexedDB se conserva sin leerlo ni borrarlo. El E2E local comprobó retiro del trabajador/caché propios, conservación de una entrada sintética cifrada y de una caché ajena, terminal online, rechazo después de revocación y ausencia de eventos offline adicionales. La UI conserva durante la pestaña un marcador no secreto de revocación para mostrar “Terminal no autorizada” después de que el servidor borra la cookie y la recarga recibe 401. El E2E completo de captura permanece como prueba diferida/skip hasta reanudar QR-047; no hay sincronización ni aceptación física validada. La cola criptográfica mitiga lectura casual, no XSS, origen comprometido, perfil del dispositivo ni pérdida de clave. Producción NO-GO.

**Ejemplos:** entrada declarada 08:55, recibida a las 12:00: persistir ambos tiempos por separado y mantenerla en `received`/`in_review`; no crear evento laboral ni asignar `occurred_at`. Entrada/salida con hueco o fuera de secuencia: conservar ambas capturas, bloquear la secuencia dependiente y revisar, sin reordenar por el reloj declarado. Captura subida con terminal revocada: si el lease previo y bearer pueden verificarse, solo cuarentena de evidencia en revisión; sin evento laboral. Reintento del mismo UUID y digest devuelve el estado persistido; UUID reutilizado con digest distinto registra el conflicto en auditoría, no sobrescribe ni elimina la captura original.

**Decisiones pendientes para implementación:** acreditar y definir independencia/conflictos de la autoridad resolutora; aprobar plazos de retención y acceso a evidencias conforme a PRIV-006; definir presentación de la zona/fecha declarada en revisión y tratamiento de dispositivo perdido; aprobar la extensión del motor de correcciones para sesiones inexistentes y su proyección derivada. El tratamiento de `captured_at_local` como evidencia no laboral ya está decidido. Hasta que existan esas aprobaciones, ninguna captura se convierte en asistencia. Si `require_employee_pin=true`, offline continúa deshabilitado. Producción NO-GO.

## Rutas clave

- Acceso: `/login`, `/invitacion`, `/seleccionar-empresa`, `/auth/callback`, `/auth/confirm`.
- Invitaciones individuales: `/invitacion/compartida` toma el token desde el fragmento solo en el navegador, lo conserva en `sessionStorage` de esa pestaña y elimina el fragmento de la barra. `/api/invitations/share/preview` calcula su hash en servidor y usa `preview_company_user_share_invitation` para mostrar únicamente empresa, rol permitido y vencimiento de invitaciones pendientes y vigentes; no devuelve el email, no consume el enlace ni otorga acceso. Las cuentas nuevas confirman el correo de Supabase Auth y llegan al onboarding existente `/invitacion`, que consulta las invitaciones por la identidad confirmada. Su formulario compartido muestra nombre, email Auth de solo lectura, contraseña y confirmación. El correo y la empresa/rol siguen verificándose en el servidor. Las cuentas existentes conservan `next=/invitacion/compartida`; al aceptar, `accept_company_user_share_invitation` exige sesión Auth y email confirmado coincidente, valida destinatario/vigencia/estado/uso único y dirige al portal o selector de empresa. WhatsApp no habilita registro público ni sustituye Auth.
- Administración: `/admin` y páginas hijas para empleados, supervisores, asistencias, horarios, horas extra, reportes y configuración.
- Operación: `/scanner`, `/mi-qr`.
- API: `src/app/api/**/route.ts`; inspecciona el Route Handler correspondiente y sus helpers antes de ampliar acceso.

## Casos por cubrir

- Miembro sin empresa, membresía inactiva y usuario con varias empresas.
- Supervisor sin permiso o dispositivo revocado, y dispositivo de otra sucursal.
- Empleado intentando acceder a datos ajenos o credencial rotada/revocada.
- Invitación vencida, revocada, ya consumida o usada por identidad no destinataria.
- Navegación directa a ruta protegida y llamadas API sin sesión.

Registra la matriz de permisos y la evidencia de cobertura junto con las pruebas E2E.

## Recuperación de contraseña (QR-053)

El enlace `/recuperar-contrasena` llama `resetPasswordForEmail` desde una Server Action. Para evitar enumerar cuentas, la interfaz devuelve el mismo aviso para correos existentes y desconocidos y no muestra el resultado de Auth. El `redirectTo` se construye desde `APP_BASE_URL` y un destino cerrado: `/auth/callback?next=%2Frestablecer-contrasena`. El callback intercambia el código PKCE en servidor; solo después de un intercambio válido crea la cookie `qr_password_recovery` (HttpOnly, SameSite=Lax, Secure en producción, vigencia local de 15 minutos). La página y la acción de cambio vuelven a consultar `getUser()` y exigen el marcador de recuperación de Supabase. La contraseña usa la política compartida de 6–128 caracteres. Al completarse, `updateUser` actualiza la contraseña, `signOut({ scope: "global" })` revoca los refresh tokens de las sesiones anteriores y el flujo vuelve a `/login`. Los JWT de acceso ya emitidos pueden seguir vigentes hasta su expiración; el cierre global de refresh tokens no los revoca instantáneamente.

**Configuración necesaria por ambiente (no ejecutada en Supabase remoto):** configurar `APP_BASE_URL` como origen raíz HTTPS del ambiente; en Supabase Auth > URL Configuration establecerlo como Site URL y añadir exactamente `${APP_BASE_URL}/auth/callback?next=%2Frestablecer-contrasena` a Redirect URLs. El hostname de Testing no debe usarse como producción. Configurar SMTP en el ambiente correspondiente (host, puerto, usuario, secreto SMTP, remitente y nombre del remitente) y probar la plantilla de recuperación que incluye `{{ .ConfirmationURL }}`; mantener el enlace bajo la expiración definida en Auth. El secreto se configura en el almacén de secretos del ambiente, nunca en Git ni en logs. En Supabase local, Mailpit captura el correo; el runner autoriza la URL exacta de su origen loopback temporal. El proyecto local conserva `enable_confirmations=false` para alta de empresa; esa opción no desactiva la recuperación.

Enlaces inválidos, expirados, reutilizados o fuera del callback allowlist terminan en un mensaje genérico de login y no habilitan el formulario. Si Supabase no puede revocar globalmente los refresh tokens después del cambio, se cierra la sesión local y se informa esa limitación; no se afirma que las demás sesiones hayan sido cerradas. El correo, enlace y contraseña no se registran por la aplicación.
