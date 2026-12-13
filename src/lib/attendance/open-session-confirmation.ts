export type OpenSessionWarning = {
  workDate: string;
  scheduledEndAt: string | null;
  scheduleVerified: boolean;
};

export function staleSessionClockOutConfirmation(warning: OpenSessionWarning): string {
  const scheduleContext = warning.scheduleVerified
    ? "El fin programado ya pasó."
    : "No hay un fin programado histórico verificable.";
  return `La jornada del ${warning.workDate} sigue abierta. ${scheduleContext} Si registras la salida ahora, se conservará la entrada y se usará la hora actual como salida; se recalcularán la permanencia y el excedente. Puede resultar en una jornada de más de un día. Si no es la salida real de esa misma jornada, cancela y elige iniciar una jornada nueva o solicita una corrección. ¿Confirmas esta salida?`;
}
