# QR-023 — Interfaces de correcciones y disputas

**Estado:** En curso; interfaz/API implementadas y verificadas localmente. **Producción: NO-GO.**

## Superficies

El Centro de historial incluye el panel **Correcciones y disputas**: listado paginado, filtros por persona (búsqueda/paginación en servidor), sucursal, fecha laboral, clasificación y estado; alta asociada a una jornada visible; comparación de eventos originales/propuestos; impacto calculado por QR-021; revisión y cronología de solicitudes y disputas. El cliente no envía empleado, solicitante ni clasificación como autoridad. La inserción existente deriva esos valores del registro de la jornada y de Auth. La ruta de revisión solo invoca `review_attendance_adjustment`.

El portal añade **Solicitudes y disputas**. El trabajador consulta una lista limitada de solicitudes asociadas a su empresa seleccionada, evidencia y estado; abre una disputa y añade aclaraciones inmutables. Las confirmaciones son explícitas; un duplicado recarga la disputa existente. La UI aclara que silencio, estado aprobado o vencimiento no equivalen a aceptación. `approved` se presenta como **revisión favorable · no aplicada**.

## Endpoints y permisos

- `GET/POST /api/attendance/adjustments`: listado por empresa y creación. Lectura exige `attendance.read`; alta exige `attendance.adjust` y además pasa por RLS y trigger de QR-020, que valida jornada/sucursal y deriva actor.
- `POST /api/attendance/adjustments/[id]/review`: exige `attendance.review_adjustments` y delega la decisión/anti-autoaprobación a la RPC QR-020/021.
- `GET /api/employee/adjustments`: requiere sesión y ejecuta `list_my_attendance_adjustments(companyId, limit, offset)`. La nueva RPC obtiene el empleado de `auth.uid()`, comprueba vínculo/membresía activa y devuelve solo una página limitada a 20. No acepta identidad del trabajador. Reutiliza `get_attendance_dispute` para una proyección segura.
- `GET/POST /api/attendance/disputes` y `POST /api/attendance/disputes/[id]/statements`: se conservan sin cambios; vuelven a validar identidad y alcance en QR-022.

El listado administrativo oculta IDs de cuentas, propuestas desconocidas y evidencia cruda; muestra solo proyecciones autorizadas. Los filtros por sucursal y persona se vuelven a evaluar en servidor. Las rutas no ofrecen PATCH/DELETE para disputas/declaraciones. No hay UI ni RPC de resolución independiente, cierre o aplicación.

## Pruebas y evidencia

- `npm run test:attendance:adjustments:local`: 318/318 pgTAP (incluye QR-022 con 48 aserciones) y 8/8 pruebas de concurrencia, en Supabase local desechable; Docker previo conservado.
- `npm run test:e2e -- --e2e-grep 'corrección y disputa recorren'`: 1/1 E2E con Auth local, Next en loopback, dos empresas sintéticas, revisión por segunda cuenta, flujo de inconformidad/aclaración, denegación entre empresas y comparación de jornada/eventos antes/después. Limpieza temporal aprobada.
- `npm run lint`, `npm run build` (Next.js 16.4.6, 48 rutas), `npm run typecheck`, `git diff --check`: aprobados.

Capturas de interfaz sintética guardadas fuera del repositorio en `/private/tmp/qr-022-disputas-admin-escritorio.png`, `/private/tmp/qr-022-disputas-trabajador-escritorio.png` y `/private/tmp/qr-022-disputas-trabajador-movil.png`.

## Límites

No hay notificaciones, disputas para cuentas inactivas, mecanismo de resolución independiente ni autoridad que un rol empresarial pueda asumir. Por diseño, ni aprobación administrativa, ni silencio ni disputa aplican cambios laborales. Migración y pruebas se ejecutaron solo en infraestructura local desechable; no se modificó Supabase remoto ni se realizaron operaciones Git remotas. Mantener Producción en **NO-GO**.

## QR-031 — Historial laboral personal

El portal del trabajador añade **Historial laboral** usando `/api/employee/history` y `/api/employee/history/summary`. Los endpoints derivan una sola vinculación laboral activa a partir de `auth.uid()` y la membresía de empleado seleccionada; no aceptan empresa, sucursal ni empleado como filtros de autoridad. El RPC `my_attendance_history_summary` deriva de nuevo la identidad en PostgreSQL y solo consulta el perfil activo propio. Los usuarios con varias membresías deben seleccionar la empresa/rol; perfiles ambiguos se rechazan.

La lista usa cursor estable por fecha laboral e ID, con páginas de hasta 100, e incluye movimientos originales ordenados por secuencia, descansos y autorizaciones de horas extra propias. Resumen y calendario reutilizan las agregaciones QR-028/029; la página y resumen son consultas separadas y no comparten snapshot. Los indicadores desconocidos permanecen no disponibles y las posibles faltas siguen sin confirmar. Cambiar filtros reinicia el cursor; páginas posteriores no repiten la petición del resumen. No hay controles de edición o eliminación.

La lectura de eventos permanece bajo RLS; el RPC de resumen conserva sus permisos administrativos y solo permite el alcance personal para empleado activo vinculado. El acceso posterior a la baja lógica o revocación no se habilita: se documenta como dependencia pendiente. La prueba E2E de QR-031 se ejecuta exclusivamente con Supabase local desechable y verifica que IDs ajenos no amplíen el alcance y que los datos originales permanezcan intactos.

Validación QR-031: E2E personal `npm run test:e2e -- --e2e-grep 'historial personal del trabajador'` 1/1; regresión correcciones/disputas `npm run test:e2e -- --e2e-grep 'corrección y disputa recorren'` 1/1; Auth/Postgres/Next locales y contenedores preexistentes preservados. Pruebas unitarias portal 9/9 e historial/asistencia 11/11; clasificación/obligaciones/horarios 23/43/47 pgTAP. `npm run lint`, `npm run typecheck`, `npm run build` (Next 16.4.6, 53 rutas) y `git diff --check` aprobados. Producción continúa **NO-GO**.
