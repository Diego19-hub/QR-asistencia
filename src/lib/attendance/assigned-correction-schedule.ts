import type { SupabaseClient } from "@supabase/supabase-js";
import { isCalendarDate } from "./history-period";
import type { CorrectionScheduleReference } from "./correction-preparation";

type Assignment = { id: string; branch_id: string; timezone: string | null; template_id: string | null; kind: string; planned_start_local: string | null; planned_end_local: string | null; planned_minutes: number };
export type AssignedScheduleLoad =
  | { status: "ok"; assignment: null; reference: null }
  | { status: "ok"; assignment: { id: string; branchId: string; timezone: string | null }; reference: CorrectionScheduleReference }
  | { status: "ambiguous" }
  | { status: "unavailable" };

/** Batch loader avoids one schedule lookup chain per Employee in collective capture flows. */
export async function loadAssignedCorrectionSchedules(
  supabase: SupabaseClient,
  companyId: string,
  employeeIds: string[],
  workDate: string,
): Promise<Map<string, AssignedScheduleLoad>> {
  const result = new Map<string, AssignedScheduleLoad>(employeeIds.map((id) => [id, { status: "unavailable" }]));
  if (!employeeIds.length || !isCalendarDate(workDate)) return result;
  const { data: assignments, error } = await supabase.from("schedule_assignments")
    .select("id,employee_id,branch_id,timezone,template_id,kind,planned_start_local,planned_end_local,planned_minutes")
    .eq("company_id", companyId).in("employee_id", employeeIds).lte("starts_on", workDate)
    .or(`ends_on.is.null,ends_on.gte.${workDate}`);
  if (error) return result;
  const assignmentByEmployee = new Map<string, Assignment[]>();
  for (const row of assignments ?? []) {
    const group = assignmentByEmployee.get(row.employee_id) ?? [];
    group.push(row as Assignment);
    assignmentByEmployee.set(row.employee_id, group);
  }
  const selectedAssignments = new Map<string, Assignment>();
  for (const id of employeeIds) {
    const matches = assignmentByEmployee.get(id) ?? [];
    if (matches.length > 1) result.set(id, { status: "ambiguous" });
    else if (!matches.length) result.set(id, { status: "ok", assignment: null, reference: null });
    else selectedAssignments.set(id, matches[0]!);
  }

  const templateIds = [...new Set([...selectedAssignments.values()].flatMap((item) => item.template_id ? [item.template_id] : []))];
  const weekday = new Date(`${workDate}T12:00:00.000Z`).getUTCDay() || 7;
  const [templatesResult, daysResult] = templateIds.length ? await Promise.all([
    supabase.from("schedule_templates").select("id,name").eq("company_id", companyId).in("id", templateIds),
    supabase.from("schedule_template_days").select("id,template_id,start_local,end_local,scheduled_minutes").eq("company_id", companyId).in("template_id", templateIds).eq("iso_weekday", weekday),
  ]) : [{ data: [], error: null }, { data: [], error: null }];
  if (templatesResult.error || daysResult.error) return result;
  const templateById = new Map((templatesResult.data ?? []).map((item) => [item.id, item]));
  const dayByTemplate = new Map((daysResult.data ?? []).map((item) => [item.template_id, item]));
  const dayIds = (daysResult.data ?? []).map((item) => item.id);
  const breaksResult = dayIds.length
    ? await supabase.from("schedule_template_breaks").select("template_day_id,break_rule_id,planned_start_local,planned_end_local,planned_minutes")
      .eq("company_id", companyId).in("template_day_id", dayIds).order("planned_start_local")
    : { data: [], error: null };
  if (breaksResult.error) return result;
  const breakRuleIds = [...new Set((breaksResult.data ?? []).map((item) => item.break_rule_id))];
  const rulesResult = breakRuleIds.length
    ? await supabase.from("break_rules").select("id,name,counts_as_work,effective_from,effective_to").eq("company_id", companyId).in("id", breakRuleIds)
    : { data: [], error: null };
  if (rulesResult.error) return result;
  const ruleById = new Map((rulesResult.data ?? []).map((item) => [item.id, item]));

  for (const [employeeId, assignment] of selectedAssignments) {
    if (!assignment.template_id) {
      const workday = Boolean(assignment.planned_start_local && assignment.planned_end_local);
      result.set(employeeId, {
        status: "ok", assignment: { id: assignment.id, branchId: assignment.branch_id, timezone: assignment.timezone },
        reference: { source: "historical_assignment", label: "Horario asignado", workday, unavailableReason: workday ? undefined : "no_fixed_times", start: assignment.planned_start_local, end: assignment.planned_end_local, scheduledMinutes: assignment.planned_minutes, breaks: [] },
      });
      continue;
    }
    const template = templateById.get(assignment.template_id);
    if (!template) continue;
    const day = dayByTemplate.get(assignment.template_id);
    if (!day) {
      result.set(employeeId, { status: "ok", assignment: { id: assignment.id, branchId: assignment.branch_id, timezone: assignment.timezone }, reference: { source: "historical_assignment", label: template.name ?? "Horario asignado", workday: false, unavailableReason: "rest_day", start: null, end: null, scheduledMinutes: null, breaks: [] } });
      continue;
    }
    const dayBreaks = (breaksResult.data ?? []).filter((item) => item.template_day_id === day.id);
    if (dayBreaks.some((item) => {
      const rule = ruleById.get(item.break_rule_id);
      return !rule || rule.effective_from > workDate || (rule.effective_to !== null && rule.effective_to < workDate);
    })) continue;
    result.set(employeeId, {
      status: "ok", assignment: { id: assignment.id, branchId: assignment.branch_id, timezone: assignment.timezone },
      reference: {
        source: "historical_assignment", label: template.name ?? "Horario asignado", workday: Boolean(day.start_local && day.end_local),
        unavailableReason: day.start_local && day.end_local ? undefined : "no_fixed_times", start: day.start_local, end: day.end_local,
        scheduledMinutes: day.scheduled_minutes,
        breaks: dayBreaks.map((item) => {
          const rule = ruleById.get(item.break_rule_id)!;
          return { start: item.planned_start_local, end: item.planned_end_local, minutes: item.planned_minutes, name: rule.name, countsAsWork: rule.counts_as_work, breakRuleId: item.break_rule_id };
        }),
      },
    });
  }
  return result;
}

/** Adapter individual compartido por los flujos de corrección de Owner y Employee. */
export async function loadAssignedCorrectionSchedule(supabase: SupabaseClient, companyId: string, employeeId: string, workDate: string): Promise<AssignedScheduleLoad> {
  return (await loadAssignedCorrectionSchedules(supabase, companyId, [employeeId], workDate)).get(employeeId) ?? { status: "unavailable" };
}
