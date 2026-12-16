import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../src/components/schedules/schedule-management.tsx", import.meta.url), "utf8");

test("schedule overview surfaces normal workdays, times, breaks, and every assigned employee", () => {
  assert.match(source, /Jornadas habituales/);
  assert.match(source, /Empleados asignados:/);
  assert.match(source, /uniqueEmployees\.map\(\(employee\) =>/);
  assert.doesNotMatch(source, /uniqueEmployees\.slice\(0, 3\)/);
  assert.match(source, /Cuenta como trabajo/);
  assert.match(source, /No cuenta como trabajo/);
  assert.match(source, /weekdayNames\[day\.iso_weekday - 1\]/);
  assert.match(source, /\{hm\(day\.start_local\)\} – \{hm\(day\.end_local\)\}/);
});

test("assignment removes redundant choices for one branch, one schedule, and small teams", () => {
  assert.match(source, /!activeBranches\.length \? <p[\s\S]*?<form onSubmit=\{saveAssignment\}/);
  assert.match(source, /No hay una jornada activa en esta sucursal[\s\S]*?setTab\("shifts"\)/);
  assert.match(source, /activeBranches\.length === 1 \? <><input type="hidden" name="branchId"/);
  assert.match(source, /activeTemplates\.length === 1 \? <><input type="hidden" name="templateId"/);
  assert.match(source, /branchEmployees\.length > 5 \? <label className="relative mt-2 block"/);
  assert.match(source, /allBranchEmployeesSelected \? "Quitar selección" : "Seleccionar todos"/);
  assert.match(source, /Agregar fecha de término \(opcional\)/);
  assert.match(source, /startsOn" defaultValue=\{currentDate\(\)\}/);
  assert.match(source, /employeeIds/);
  assert.match(source, /Guardar asignación/);
  assert.match(source, /activeBranches\.length > 1 \? <label/);
});

test("regression: starting or changing an assignment clears employees selected for the prior schedule", () => {
  const startAssignment = source.slice(source.indexOf("function startScheduleAssignment"), source.indexOf("async function saveLaborRule"));
  assert.match(startAssignment, /function startScheduleAssignment\(schedule: Schedule\)[\s\S]*?setSelectedEmployeeIds\(\[\]\)[\s\S]*?setAssignmentBranch\(schedule\.branch_id\)[\s\S]*?setAssignmentTemplateId\(schedule\.id\)/);
  const scheduleCards = source.slice(source.indexOf("{tab === \"shifts\""), source.indexOf("{tab === \"assignments\""));
  assert.match(scheduleCards, /onAssign=\{\(\) => startScheduleAssignment\(schedule\)\}/);
  assert.match(source, /onChange=\{\(event\) => \{ setAssignmentTemplateId\(event\.target\.value\); setSelectedEmployeeIds\(\[\]\); \}\}/);
  assert.match(source, /setAssignmentBranch\(event\.target\.value\); setAssignmentTemplateId\(\"\"\); setSelectedEmployeeIds\(\[\]\)/);
  assert.match(source, /id === "assignments" && tab !== "assignments"\) setSelectedEmployeeIds\(\[\]\)/);
  assert.match(source, /allBranchEmployeesSelected \? "Quitar selección" : "Seleccionar todos"/);
});

test("assignment is submitted only by an explicit owner action and requires a selection", () => {
  const submit = source.slice(source.indexOf("async function saveAssignment"), source.indexOf("function startScheduleAssignment"));
  assert.match(submit, /event\.preventDefault\(\)/);
  assert.match(submit, /method: "POST"[\s\S]*?employeeIds/);
  assert.match(source, /<form onSubmit=\{saveAssignment\}/);
  assert.match(source, /disabled=\{saving \|\| !assignEmployees\.length \|\| !selectedEmployeeIds\.length \|\| !effectiveTemplateId\}/);
});

test("starting needs no schedule and an optional meal break is only applied when selected", () => {
  assert.match(source, /Los horarios son opcionales para empezar/);
  assert.match(source, /useState\(\(\) => firstMeal !== null\)/);
  assert.match(source, /if \(!commonMealEnabled\) \{ setDays\(withCommonHours\)/);
  assert.match(source, /Horario general de comida/);
  assert.match(source, /Aplicar a los días seleccionados/);
  assert.match(source, /commonMealEnabled \? <div className="mt-3 grid/);
});

test("advanced options and historical behavior remain available", () => {
  assert.match(source, /Calendario semanal/);
  assert.match(source, /Reglas laborales/);
  assert.match(source, /Consultar historial de asignaciones/);
  assert.match(source, /value="night">Nocturna/);
  assert.match(source, /Vigente desde/);
  assert.match(source, /Las versiones anteriores y sus registros se conservan/);
  assert.match(source, /endsOn: String\(form\.get\("endsOn"\) \?\? ""\) \|\| null/);
});
