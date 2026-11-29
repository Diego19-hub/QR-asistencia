# QR-027 — Excepciones y obligaciones laborales

## Estado

Implementación local concluida para la base de datos y consulta reutilizable de la Misión 002-D.2. Producción permanece **NO-GO**. No se inicia 002-D.3.

## Arquitectura

La migración `20261128162312_attendance_obligations_exceptions.sql` añade `attendance_labor_exceptions`, separada de los eventos y sesiones originales. Registra vacaciones y permisos autorizados, incapacidades registradas, días no laborables generales o por sucursal y excepciones de horario. Conserva empresa, alcance empleado/sucursal/empresa, fechas laborales, tipo, estado, actor, timestamp de servidor, un código de motivo controlado y una referencia corta. No acepta diagnóstico médico ni descripción libre sensible.

La tabla usa RLS; autenticados tienen lectura según su identidad laboral activa o los permisos/alcance administrativos vigentes. Las identidades de aplicación y `service_role` no tienen privilegios directos de INSERT, UPDATE o DELETE. Las escrituras pasan por `record_attendance_labor_exception`, que obtiene al actor con `auth.uid()`, deriva el estado, valida fechas y permisos y conserva la hora real de registro incluso si la fecha laboral es retrospectiva. Un trigger append-only y el trigger existente de auditoría impiden reescribir evidencia y registran la creación. Superposiciones del mismo alcance/periodo se rechazan. No existe operación de cancelación.

`get_attendance_obligation` es una consulta autenticada que comprueba identidad, empresa y sucursal en cada llamada. Prefiere snapshots de `attendance_sessions`; si no existen, usa `schedule_assignments`, template vigente, días laborables, descansos planeados, zona horaria, tolerancia y reglas laborales aplicables. Interpreta el fin de turnos nocturnos en el día local siguiente y excepciones parciales contra el intervalo programado. Si la asignación del día actual se capturó después de su inicio, no atribuye esa obligación retroactivamente.

Los estados posibles incluyen `obligation_confirmed`, `non_obligatory`, `authorized_exception`, `partial_exception`, `registered_exception`, `outside_employment_period`, `contradictory` e `insufficient_historical_information`. No son cálculos de faltas ni nómina. La respuesta advierte que no encontrar una excepción registrada no demuestra que no exista justificación.

## Autorización

- Excepción de empleado: `employees.manage`.
- Excepción de horario y día no laborable de sucursal: `schedules.manage` con ámbito de sucursal.
- Día no laborable de empresa: `company.manage`.
- Lectura administrativa: `attendance.read` y sucursal autorizada, o `company.read`.
- El empleado solo puede consultar su propia evidencia mientras está activo. El acceso de exempleados no se habilita.

La incapacidad se guarda como `registered`; una cuenta empresarial no la convierte en autorización final por esa sola captura. Los códigos y referencias no validan legalidad, autenticidad documental o independencia del aprobador.

## Validación

Comando focalizado: `npm run test:attendance:obligations:local`.

La suite usa PostgreSQL/Supabase local desechable, identidades y datos sintéticos, transacción con rollback y runner que verifica recursos Docker antes y después. Incluye 43 aserciones sobre privilegios efectivos, RLS, RPC, auditoría, inmutabilidad, autorización de Owner/Supervisor/empleado, aislamiento multiempresa, jornada nocturna, descanso semanal, tolerancia, descanso programado, permiso parcial, incapacidad registrada, conflictos de alcance, baja lógica, asignación tardía y falta de evidencia. Además reejecuta la regresión focalizada `schedule_integrity_test.sql` (47 aserciones).

## Límites y siguiente dependencia

No se implementan interfaz de RR. HH., solicitud o aprobación en dos pasos, adjuntos, diagnósticos, cancelación, apelación, acceso de exempleados, cálculo de faltas ni efecto en la nómina o resultado laboral. Una excepción que se registra como autorizada depende de que el actor tenga el permiso de gestión; su referencia no sustituye una comprobación independiente de la decisión laboral. Los horarios anteriores a la primera asignación/snapshot y datos laborales no conservados siguen siendo información insuficiente. No se modifican eventos originales, sesiones, descansos ni estadísticas, ni se ejecutan migraciones remotas o acciones Git.
