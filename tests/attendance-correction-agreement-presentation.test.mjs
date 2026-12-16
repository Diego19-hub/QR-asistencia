import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import { agreementOutcomeMessage, durationLabel, effectiveMinutes, getAgreementActions, getAgreementState } from "../src/lib/attendance/correction-agreement-presentation.ts";

const employeeProposal = { viewer: "employee", proposer: "employee", responses: [{ party: "employee", decision: "accepted" }], disputed: false, applied: false, superseded: false };

test("the counterparty alone can answer a current employee proposal; proposer cannot", () => {
  assert.equal(getAgreementActions(employeeProposal).canAccept, false);
  const owner = getAgreementActions({ ...employeeProposal, viewer: "owner" });
  assert.equal(owner.canAccept, true);
  assert.equal(owner.canReject, true);
  assert.equal(owner.canProposeAnother, false);
});

test("accepted one-sided agreement stays pending application and blocks duplicate response", () => {
  const input = { ...employeeProposal, viewer: "employee", responses: [...employeeProposal.responses, { party: "owner", decision: "accepted" }] };
  assert.equal(getAgreementState(input), "pending_application");
  assert.equal(getAgreementActions(input).canAccept, false);
});

test("application feedback distinguishes the missing assent from a real application blocker", () => {
  assert.match(agreementOutcomeMessage("accepted", { applied: false, pendingReason: "waiting_for_other_party" }), /Falta la respuesta expresa/);
  assert.match(agreementOutcomeMessage("accepted", { applied: false, pendingReason: "evidence_insufficient" }), /evidencia o secuencia/);
  assert.match(agreementOutcomeMessage("accepted", { applied: false, pendingReason: "disputed" }), /disputa abierta/);
  assert.match(agreementOutcomeMessage("accepted", { applied: true, resolutionId: "resolution-1" }), /Acuerdo bilateral aplicado/);
});

test("rejecting creates a rejected state and permits a new version for either labor party", () => {
  const input = { ...employeeProposal, responses: [...employeeProposal.responses, { party: "owner", decision: "rejected" }] };
  assert.equal(getAgreementState(input), "rejected");
  assert.equal(getAgreementActions({ ...input, viewer: "owner" }).canProposeAnother, true);
  assert.equal(getAgreementActions({ ...input, viewer: "employee" }).canProposeAnother, true);
});

test("applied, disputed, superseded and Supervisor proposals expose no unsafe response action", () => {
  for (const flags of [{ applied: true }, { disputed: true }, { superseded: true }]) {
    const state = getAgreementActions({ ...employeeProposal, viewer: "owner", ...flags });
    assert.equal(state.canAccept, false);
    assert.equal(state.canReject, false);
    assert.equal(state.canProposeAnother, flags.applied === true);
  }
  const supervisorProposal = getAgreementActions({ ...employeeProposal, viewer: "owner", proposer: "supervisor" });
  assert.equal(supervisorProposal.state, "ineligible");
  assert.equal(supervisorProposal.canAccept, false);
  assert.equal(getAgreementActions({ ...employeeProposal, viewer: "supervisor" }).canAccept, false);
  assert.equal(getAgreementState({ ...employeeProposal, applied: true, superseded: true }), "applied_superseded");
});

test("effective-time summary accounts for multiple nonworking breaks and overnight shifts", () => {
  const events = [
    { event_type: "clock_in", occurred_at: "2026-12-09T04:00:00Z" },
    { event_type: "clock_out", occurred_at: "2026-12-09T14:00:00Z" },
  ];
  const breaks = [
    { started_at: "2026-12-09T07:00:00Z", ended_at: "2026-12-09T07:30:00Z", counts_as_work: false },
    { started_at: "2026-12-09T10:00:00Z", ended_at: "2026-12-09T10:15:00Z", counts_as_work: true },
    { started_at: "2026-12-09T12:00:00Z", ended_at: "2026-12-09T12:30:00Z", counts_as_work: false },
  ];
  assert.equal(effectiveMinutes(events, breaks), 540);
  assert.equal(durationLabel(540), "9 h 00 min");
  assert.equal(effectiveMinutes([{ ...events[0] }, { ...events[1], occurred_at: events[0].occurred_at }], []), null);
});

test("effective-time summary truncates only after accumulating sub-minute unpaid breaks", () => {
  const events = [
    { event_type: "clock_in", occurred_at: "2026-12-09T09:00:00Z" },
    { event_type: "clock_out", occurred_at: "2026-12-09T17:00:00Z" },
  ];
  const breaks = [
    { started_at: "2026-12-09T10:00:00Z", ended_at: "2026-12-09T10:00:20Z", counts_as_work: false },
    { started_at: "2026-12-09T11:00:00Z", ended_at: "2026-12-09T11:00:20Z", counts_as_work: false },
  ];
  assert.equal(effectiveMinutes(events, breaks), 479);
});


test("correction views compare original and proposed records and link back to the attendance", () => {
  const employeeForm = readFileSync(new URL("../src/components/employee/employee-session-correction-form.tsx", import.meta.url), "utf8");
  const employeeRequests = readFileSync(new URL("../src/components/employee/employee-adjustments.tsx", import.meta.url), "utf8");
  const agreementView = readFileSync(new URL("../src/components/attendance/attendance-correction-agreement-view.tsx", import.meta.url), "utf8");

  assert.match(employeeForm, /Compara el registro y tu propuesta/);
  assert.match(employeeForm, /Registro original/);
  assert.match(employeeForm, /Lo que propones/);
  assert.match(employeeRequests, /Volver al registro de asistencia/);
  assert.match(employeeRequests, /attendance-session-\$\{encodeURIComponent\(sessionId\)\}/);
  assert.match(agreementView, /const nextStep =/);
  assert.match(agreementView, /Te corresponde revisar esta propuesta/);
});
