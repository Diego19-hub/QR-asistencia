import type { SupabaseClient } from "@supabase/supabase-js";
import { isCalendarDate } from "./history-period";
import type { CorrectionScheduleReference } from "./correction-preparation";

type Assignment = { branch_id: string; timezone: string | null; template_id: string | null; kind: string; planned_start_local: string | null; planned_end_local: string | null; planned_minutes: number };
type LoadResult =
  | { status: "ok"; assignment: null; reference: null }
  | { status: "ok"; assignment: { branchId: string; timezone: string | null }; reference: CorrectionScheduleReference }
  | { status: "ambiguous" }
  | { status: "unavailable" };

/** Reads the schedule assigned for a work date. Call only after the route has authorized the employee and company scope. */
export async function loadAssignedCorrectionSchedule(supabase: SupabaseClient, companyId: string, employeeId: string, workDate: string): Promise<LoadResult> {
  if (!isCalendarDate(workDate)) return { status: "unavailable" };
  const { data: assignments, error } = await supabase.from("schedule_assignments")
    .select("branch_id,timezone,template_id,kind,planned_start_local,planned_end_local,planned_minutes")
    .eq("company_id", companyId).eq("employee_id", employeeId).lte("starts_on", workDate)
    .or(`ends_on.is.null,ends_on.gte.${workDate}`).limit(2);
  if (error) return { status: "unavailable" };
  if ((assignments ?? []).length > 1) return { status: "ambiguous" };
  const assignment = (assignments?.[0] ?? null) as Assignment | null;
  if (!assignment) return { status: "ok", assignment: null, reference: null };

  if (!assignment.template_id) {
    const workday = Boolean(assignment.planned_start_local && assignment.planned_end_local);
    return {
      status: "ok",
      assignment: { branchId: assignment.branch_id, timezone: assignment.timezone },
      reference: { source: "historical_assignment", label: "Horario asignado", workday, unavailableReason: workday ? undefined : "no_fixed_times", start: assignment.planned_start_local, end: assignment.planned_end_local, scheduledMinutes: assignment.planned_minutes, breaks: [] },
    };
  }

  const weekday = new Date(`${workDate}T12:00:00.000Z`).getUTCDay() || 7;
  const [templateResult, dayResult] = await Promise.all([
    supabase.from("schedule_templates").select("name").eq("company_id", companyId).eq("id", assignment.template_id).maybeSingle(),
    supabase.from("schedule_template_days").select("id,start_local,end_local,scheduled_minutes").eq("company_id", companyId).eq("template_id", assignment.template_id).eq("iso_weekday", weekday).maybeSingle(),
  ]);
  if (templateResult.error || dayResult.error || !templateResult.data) return { status: "unavailable" };
  const templateName = templateResult.data.name ?? "Horario asignado";
  const day = dayResult.data;
  if (!day) return { status: "ok", assignment: { branchId: assignment.branch_id, timezone: assignment.timezone }, reference: { source: "historical_assignment", label: templateName, workday: false, unavailableReason: "rest_day", start: null, end: null, scheduledMinutes: null, breaks: [] } };

  const { data: breaks, error: breaksError } = await supabase.from("schedule_template_breaks")
    .select("break_rule_id,planned_start_local,planned_end_local,planned_minutes")
    .eq("company_id", companyId).eq("template_day_id", day.id).order("planned_start_local");
  if (breaksError) return { status: "unavailable" };
  const ruleIds = [...new Set((breaks ?? []).map((item) => item.break_rule_id))];
  const rulesResult = ruleIds.length
    ? await supabase.from("break_rules").select("id,name,counts_as_work").eq("company_id", companyId).in("id", ruleIds)
    : { data: [], error: null };
  if (rulesResult.error) return { status: "unavailable" };
  const rules = new Map((rulesResult.data ?? []).map((rule) => [rule.id, rule]));
  if ((breaks ?? []).some((item) => !rules.has(item.break_rule_id))) return { status: "unavailable" };

  return {
    status: "ok",
    assignment: { branchId: assignment.branch_id, timezone: assignment.timezone },
    reference: {
      source: "historical_assignment", label: templateName, workday: Boolean(day.start_local && day.end_local), unavailableReason: day.start_local && day.end_local ? undefined : "no_fixed_times",
      start: day.start_local, end: day.end_local, scheduledMinutes: day.scheduled_minutes,
      breaks: (breaks ?? []).map((item) => {
        const rule = rules.get(item.break_rule_id)!;
        return { start: item.planned_start_local, end: item.planned_end_local, minutes: item.planned_minutes, name: rule.name, countsAsWork: rule.counts_as_work };
      }),
    },
  };
}
