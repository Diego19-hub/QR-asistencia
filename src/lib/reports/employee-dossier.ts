import { createHash } from "node:crypto";
import type { createClient } from "@/lib/supabase/server";
import type { AttendanceExportSnapshot } from "@/lib/reports/snapshot";

type Supabase = Awaited<ReturnType<typeof createClient>>;
type AuditRows = Record<string, unknown>[];

export type EmployeeAttendanceDossier = {
  schemaVersion: 1;
  company: { id: string; name: string };
  employee: { id: string; number: string; name: string };
  period: { from: string; to: string };
  generatedAt: string;
  sourceTables: Record<string, string>;
  legalContext: { references: string[]; limitation: string };
  sessions: NonNullable<AttendanceExportSnapshot["sessions"]>;
  laborIndicators: unknown;
  originalEvents: AuditRows;
  originalBreaks: AuditRows;
  captureAudit: AuditRows;
  captureAuditAvailable: boolean;
  captureAuditComplete: boolean;
  ownerDirectEntries: AuditRows;
  ownerDirectAcknowledgements: AuditRows;
  corrections: AuditRows;
  correctionResponses: AuditRows;
  correctionResolutions: AuditRows;
  disputes: AuditRows;
  disputeStatements: AuditRows;
  integrity: { algorithm: "SHA-256"; digest: string; scope: "downloaded-file-content"; canonicalization: string; note: string };
};

const RECORD_LIMIT = 10_000;
const CHUNK_SIZE = 200;

export async function loadEmployeeAttendanceDossier(input: {
  supabase: Supabase;
  company: { id: string; name: string };
  employeeId: string;
  period: { from: string; to: string };
  snapshot: AttendanceExportSnapshot;
  laborIndicators: unknown;
  canReadAuditLog: boolean;
  canReadAuthorizedOvertime: boolean;
}): Promise<EmployeeAttendanceDossier> {
  const sessions = input.snapshot.sessions ?? [];
  if (!sessions.every((item) => item.employee.id === input.employeeId)) throw new Error("Dossier employee scope mismatch");
  let employeeName = sessions[0]?.employee.name;
  let employeeNumber = sessions[0]?.employee.number;
  if (!employeeName || !employeeNumber) {
    const { data, error } = await input.supabase.from("employees").select("id,employee_number,first_name,last_name")
      .eq("company_id", input.company.id).eq("id", input.employeeId).maybeSingle();
    if (error || !data) throw new Error("Dossier employee identity is unavailable in the authorized scope");
    employeeName = [data.first_name, data.last_name].filter(Boolean).join(" ");
    employeeNumber = data.employee_number;
  }
  const sessionIds = sessions.map((item) => String(item.session.session_id));
  const expectedCaptureIds = [...(input.snapshot.events ?? []).map((event) => event.id), ...(input.snapshot.breaks ?? []).map((item) => item.id)];
  const base = { company: input.company, employee: { id: input.employeeId, number: employeeNumber, name: employeeName }, period: input.period,
    generatedAt: input.snapshot.generated_at ?? new Date().toISOString(),
    sourceTables: { sessions: "public.attendance_sessions / public.attendance_session_totals", laborIndicators: "public.attendance_labor_week_totals", originalEvents: "public.attendance_events", originalBreaks: "public.attendance_breaks", captureAudit: "public.audit_log", ownerDirectEntries: "public.attendance_owner_direct_entries", ownerDirectAcknowledgements: "public.attendance_owner_direct_acknowledgements", corrections: "public.attendance_adjustments", correctionResponses: "public.attendance_correction_responses", correctionResolutions: "public.attendance_correction_resolutions", disputes: "public.attendance_disputes", disputeStatements: "public.attendance_dispute_statements" },
    legalContext: { references: ["LFT 132", "LFT 784", "LFT 804", "LFT 805", "LFT 836-B a 836-D"], limitation: "Expediente auxiliar de organización y consulta; no determina admisibilidad, autenticidad certificada ni valor probatorio pleno." }, sessions,
    laborIndicators: input.laborIndicators };

  const [originalEvents, originalBreaks, ownerDirectEntries, ownerDirectAcknowledgements, sessionCorrections, unrecordedRows, captureAudit] = await Promise.all([
    selectBySessionIds(input.supabase, "attendance_events", "id,company_id,session_id,event_type,sequence_no,occurred_at,recorded_by,device_id,metadata", input.company.id, sessionIds, "sequence_no,id"),
    selectBySessionIds(input.supabase, "attendance_breaks", "id,company_id,session_id,start_event_id,end_event_id,break_rule_id,counts_as_work,started_at,ended_at,created_at", input.company.id, sessionIds, "started_at,id"),
    selectBySessionIds(input.supabase, "attendance_owner_direct_entries", "id,company_id,session_id,employee_id,branch_id,local_work_date,created_by,captured_at,record_version,record_hash,schedule_assignment_id,schedule_template_confirmed", input.company.id, sessionIds, "captured_at,id"),
    selectBySessionIds(input.supabase, "attendance_owner_direct_acknowledgements", "id,company_id,session_id,employee_id,record_version,record_hash,actor_user_id,acknowledged_at", input.company.id, sessionIds, "acknowledged_at,id"),
    selectBySessionIds(input.supabase, "attendance_adjustments", "id,company_id,session_id,employee_id,requested_by,created_at,reason,source_kind,original_values,proposed_events,evidence_event_ids,evidence_captured_at,proposal_version,proposal_hash,proposer_party,based_on_resolution_id,status,impact_classification,impact_reasons", input.company.id, sessionIds, "created_at,id"),
    selectNoSessionAdjustments(input.supabase, input.company.id, input.employeeId),
    input.canReadAuditLog ? selectCaptureAudit(input.supabase, input.company.id, expectedCaptureIds) : Promise.resolve([]),
  ]);
  const unrecordedCorrections = unrecordedRows.filter((row) => {
    const original = row.original_values;
    const session = original && typeof original === "object" ? (original as Record<string, unknown>).session : null;
    const workDate = session && typeof session === "object" ? String((session as Record<string, unknown>).local_work_date ?? "") : "";
    return workDate >= input.period.from && workDate <= input.period.to;
  });
  const corrections = [...sessionCorrections, ...unrecordedCorrections];
  const adjustmentIds = corrections.map((row) => String(row.id));
  const [correctionResponses, correctionResolutions] = await Promise.all([
    selectByIds(input.supabase, "attendance_correction_responses", "id,company_id,adjustment_id,proposal_version,proposal_hash,party,actor_user_id,decision,reason,created_at", input.company.id, "adjustment_id", adjustmentIds, "created_at,id"),
    selectBySessionIds(input.supabase, "attendance_correction_resolutions", "id,company_id,session_id,resolution_version,adjustment_id,proposal_version,proposal_hash,base_resolution_id,effective_events,effective_breaks,impact_classification,impact_reasons,employee_acceptance_id,owner_acceptance_id,applied_by,applied_at,source_kind", input.company.id, sessionIds, "resolution_version,id"),
  ]);
  const disputes = await selectByIds(input.supabase, "attendance_disputes", "id,company_id,branch_id,employee_id,adjustment_id,evidence_snapshot,status,created_at", input.company.id, "adjustment_id", adjustmentIds, "created_at,id");
  const disputeIds = disputes.map((row) => String(row.id));
  const disputeStatements = await selectByIds(input.supabase, "attendance_dispute_statements", "id,company_id,dispute_id,employee_id,actor_user_id,statement_kind,statement,created_at", input.company.id, "dispute_id", disputeIds, "created_at,id");

  requireCompleteSource("original events", (input.snapshot.events ?? []).map((item) => item.id), originalEvents.map((item) => String(item.id)));
  requireCompleteSource("original breaks", (input.snapshot.breaks ?? []).map((item) => item.id), originalBreaks.map((item) => String(item.id)));
  requireCompleteSource("Owner direct entries", sessions.filter((item) => item.session.origin_kind === "owner_direct").map((item) => String(item.session.session_id)), ownerDirectEntries.map((item) => String(item.session_id)));
  requireCompleteSource("applied resolutions", sessions.map((item) => item.session.applied_resolution_id).filter((id): id is string => typeof id === "string"), correctionResolutions.map((item) => String(item.id)));

  const captureIds = new Set(captureAudit.map((row) => String(row.entity_id)));
  const unsigned = { schemaVersion: 1 as const, ...base, originalEvents, originalBreaks, captureAudit,
    captureAuditAvailable: input.canReadAuditLog, captureAuditComplete: input.canReadAuditLog && expectedCaptureIds.every((id) => captureIds.has(id)),
    ownerDirectEntries, ownerDirectAcknowledgements, corrections, correctionResponses, correctionResolutions, disputes, disputeStatements };
  const authorized: typeof unsigned = input.canReadAuthorizedOvertime ? unsigned : stripAuthorizedOvertime(unsigned);
  return { ...authorized, integrity: { algorithm: "SHA-256", digest: createDossierDigest(authorized), scope: "downloaded-file-content", canonicalization: "JSON UTF-8 compacto, llaves ordenadas recursivamente; recalcular excluyendo el campo integrity",
    note: "Huella para detectar cambios posteriores en este archivo. No es firma electrónica certificada ni garantiza por sí sola valor probatorio pleno." } };
}

export function createDossierDigest(value: unknown): string {
  return createHash("sha256").update(stableJson(value), "utf8").digest("hex");
}

function requireCompleteSource(label: string, expected: string[], actual: string[]) {
  const actualIds = new Set(actual);
  if (expected.length !== actualIds.size || expected.some((id) => !actualIds.has(id))) throw new Error(`Dossier source is incomplete: ${label}`);
}

export function stableJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

export function stripAuthorizedOvertime<T>(value: T): T {
  const restricted = new Set(["authorizedovertime", "authorizedovertimeminutes", "approvedovertime", "approvedovertimeminutes"]);
  if (Array.isArray(value)) return value.map(stripAuthorizedOvertime) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([key]) => !restricted.has(key.toLowerCase().replaceAll("_", ""))).map(([key, item]) => [key, stripAuthorizedOvertime(item)])) as T;
  return value;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, sortKeys(item)]));
  return value;
}

async function selectBySessionIds(supabase: Supabase, table: string, columns: string, companyId: string, ids: string[], order: string): Promise<AuditRows> {
  return selectChunks(supabase, table, columns, companyId, "session_id", ids, order);
}

async function selectByIds(supabase: Supabase, table: string, columns: string, companyId: string, key: string, ids: string[], order: string): Promise<AuditRows> {
  return selectChunks(supabase, table, columns, companyId, key, ids, order);
}

async function selectCaptureAudit(supabase: Supabase, companyId: string, ids: string[]): Promise<AuditRows> {
  if (!ids.length) return [];
  const rows: AuditRows = [];
  for (let index = 0; index < ids.length; index += CHUNK_SIZE) {
    const { data, error } = await supabase.from("audit_log").select("id,company_id,actor_user_id,action,entity_table,entity_id,occurred_at")
      .eq("company_id", companyId).in("entity_id", ids.slice(index, index + CHUNK_SIZE))
      .in("entity_table", ["attendance_events", "attendance_breaks"]).order("occurred_at", { ascending: true }).limit(RECORD_LIMIT + 1);
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as AuditRows));
    if (rows.length > RECORD_LIMIT) throw new Error("Dossier capture audit exceeds the export limit");
  }
  return rows;
}

async function selectNoSessionAdjustments(supabase: Supabase, companyId: string, employeeId: string): Promise<AuditRows> {
  const { data, error } = await supabase.from("attendance_adjustments")
    .select("id,company_id,session_id,employee_id,requested_by,created_at,reason,source_kind,original_values,proposed_events,evidence_event_ids,evidence_captured_at,proposal_version,proposal_hash,proposer_party,based_on_resolution_id,status,impact_classification,impact_reasons")
    .eq("company_id", companyId).eq("employee_id", employeeId).eq("source_kind", "no_original_session").is("session_id", null)
    .order("created_at", { ascending: true }).order("id", { ascending: true }).limit(RECORD_LIMIT + 1);
  if (error) throw error;
  const rows = (data ?? []) as unknown as AuditRows;
  if (rows.length > RECORD_LIMIT) throw new Error("Dossier unrecorded corrections exceed the export limit");
  return rows;
}

async function selectChunks(supabase: Supabase, table: string, columns: string, companyId: string, key: string, ids: string[], order: string): Promise<AuditRows> {
  if (!ids.length) return [];
  const rows: AuditRows = [];
  for (let index = 0; index < ids.length; index += CHUNK_SIZE) {
    let query = supabase.from(table).select(columns).eq("company_id", companyId).in(key, ids.slice(index, index + CHUNK_SIZE));
    for (const field of order.split(",")) query = query.order(field, { ascending: true });
    const { data, error } = await query.limit(RECORD_LIMIT + 1);
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as AuditRows));
    if (rows.length > RECORD_LIMIT) throw new Error("Dossier audit history exceeds the export limit");
  }
  return rows;
}
