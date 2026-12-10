import { inferCorrectionScenario, prepareCorrectionScenarioEvents, type CorrectionEvent, type CorrectionScenario } from "./correction-scenarios.ts";

export type EmployeeCorrectionStep = 1 | 2 | 3;
export type EmployeeCorrectionWizardState = {
  step: EmployeeCorrectionStep;
  scenario: CorrectionScenario;
  proposal: CorrectionEvent[];
  reason: string;
  confirmed: boolean;
};

export type EmployeeCorrectionWizardAction =
  | { type: "next" }
  | { type: "back" }
  | { type: "select-scenario"; scenario: CorrectionScenario }
  | { type: "change-proposal"; proposal: CorrectionEvent[] }
  | { type: "change-reason"; reason: string }
  | { type: "confirm"; confirmed: boolean }
  | { type: "reset"; events: CorrectionEvent[] };

export function employeeAdjustmentPayload(requestId: string, sessionId: string, reason: string, proposedEvents: CorrectionEvent[]) {
  return { requestId, sessionId, reason, proposedEvents: proposedEvents.map(({ event_type, occurred_at }) => ({ event_type, occurred_at })) };
}

export function createEmployeeCorrectionWizard(events: CorrectionEvent[]): EmployeeCorrectionWizardState {
  const scenario = inferCorrectionScenario(events);
  return { step: 1, scenario, proposal: prepareCorrectionScenarioEvents(events, scenario), reason: "", confirmed: false };
}

/** Keeps the draft in one state object as the employee moves through the three steps. */
export function employeeCorrectionWizardReducer(state: EmployeeCorrectionWizardState, action: EmployeeCorrectionWizardAction): EmployeeCorrectionWizardState {
  switch (action.type) {
    case "next": return { ...state, step: Math.min(3, state.step + 1) as EmployeeCorrectionStep, confirmed: false };
    case "back": return { ...state, step: Math.max(1, state.step - 1) as EmployeeCorrectionStep, confirmed: false };
    case "select-scenario": return { ...state, scenario: action.scenario, proposal: prepareCorrectionScenarioEvents(state.proposal, action.scenario), confirmed: false };
    case "change-proposal": return { ...state, proposal: action.proposal, confirmed: false };
    case "change-reason": return { ...state, reason: action.reason, confirmed: false };
    case "confirm": return { ...state, confirmed: action.confirmed };
    case "reset": return createEmployeeCorrectionWizard(action.events);
  }
}
