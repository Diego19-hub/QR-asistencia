import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const css = await readFile(new URL("../src/app/globals.css", import.meta.url), "utf8");

test("native buttons receive consistent hover, pressed, keyboard focus, and disabled feedback", () => {
  assert.match(css, /button:not\(:disabled\):hover/);
  assert.match(css, /button:not\(:disabled\):active/);
  assert.match(css, /button:focus-visible/);
  assert.match(css, /button:disabled/);
});

test("administration, login and employee portal use a scoped readable text scale", async () => {
  assert.match(css, /\.readable-interface \.text-sm\s*\{\s*font-size:\s*0\.95625rem/s);
  assert.match(css, /\.readable-interface \.text-xs\s*\{\s*font-size:\s*0\.9rem/s);
  assert.match(css, /\.readable-interface \.text-\\\[10px\\\]/);
  assert.match(css, /\.readable-interface \.text-\\\[11px\\\]/);
  assert.match(css, /\.readable-interface \.text-\\\[9px\\\]/);
  assert.match(css, /\.readable-interface \.text-\\\[13px\\\]/);
  assert.match(await readFile(new URL("../src/components/admin/admin-shell.tsx", import.meta.url), "utf8"), /readable-interface/);
  assert.match(await readFile(new URL("../src/components/employee/employee-portal.tsx", import.meta.url), "utf8"), /readable-interface/);
  assert.match(await readFile(new URL("../src/app/(auth)/login/page.tsx", import.meta.url), "utf8"), /readable-interface/);
  assert.doesNotMatch(css, /\.readable-interface\s+(?:h[1-6]|\.text-(?:xl|[2-6]xl))/);
});

test("employee navigation stays fixed to four clear options and keeps secondary sections available", async () => {
  const admin = await readFile(new URL("../src/components/admin/admin-shell.tsx", import.meta.url), "utf8");
  const employee = await readFile(new URL("../src/components/employee/employee-portal.tsx", import.meta.url), "utf8");
  const invitations = await readFile(new URL("../src/components/admin/user-access-management.tsx", import.meta.url), "utf8");
  assert.match(admin, /overflow-x-auto/);
  assert.match(employee, /nav aria-label="Navegación móvil" className="[^\"]*grid grid-cols-4/);
  assert.doesNotMatch(employee, /nav aria-label="Navegación móvil"[^\n]*overflow-x-auto|nav aria-label="Navegación móvil"[^\n]*touch-pan-x/);
  for (const label of ["Inicio", "Mi jornada", "Mi QR"]) assert.ok(employee.includes(`label: "${label}"`), `${label} is a primary option`);
  assert.match(employee, /<span>Más<\/span>/);
  for (const section of ["Horario", "Asistencias"]) assert.ok(employee.includes(`>${section}</button>`), `${section} remains accessible under Mi jornada`);
  for (const section of ["Historial laboral", "Solicitudes y disputas", "Notificaciones", "Horas extra"]) assert.ok(employee.includes(`label: "${section}"`), `${section} remains available under Más`);
  assert.match(employee, /aria-expanded=\{moreOpen\}/);
  assert.match(invitations, /min-h-10 h-auto[\s\S]*?text-\[11px\]/);
});

test("pressed motion respects reduced-motion preferences", () => {
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /scale:\s*1/);
});

test("visible interface and authentication email copy do not expose common English labels or technical identifiers", async () => {
  const root = new URL("../src/", import.meta.url);
  const forbidden = /\b(?:Owner|Employee|Employees|Dashboard|Attendance|Settings|Loading|Search|Export|Submit|Cancel|Close|Retry|Password|Sign in|Sign out|Forgot password|Forgot|Profile|History|Schedule|Branch|Notifications|Duration|Reason|Entry|Exit|Save|Delete|Edit|Back|Continue|Next|Previous|Error|No results|No data|Select|Status|Details|View|Download|Report|Login|Logout|Email)\b|Supabase Auth|company\.manage|QR_CREDENTIAL_ENCRYPTION_KEY/;
  const visibleAttributes = new Set(["alt", "aria-label", "aria-description", "placeholder", "title"]);
  const failures = [];

  async function visit(directory) {
    const base = new URL(directory.href.endsWith("/") ? directory.href : `${directory.href}/`);
    for (const entry of await readdir(base, { withFileTypes: true })) {
      const path = new URL(`${entry.name}${entry.isDirectory() ? "/" : ""}`, base);
      if (entry.isDirectory()) await visit(path);
      else if (/\.tsx$/.test(entry.name)) {
        const source = await readFile(path, "utf8");
        const file = ts.createSourceFile(path.pathname, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
        const inspectRenderable = (node) => {
          const text = ts.isJsxText(node) ? node.getText(file).trim() : ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : "";
          if (text && forbidden.test(text)) {
            const position = file.getLineAndCharacterOfPosition(node.getStart(file));
            failures.push(`${path.pathname}:${position.line + 1}: ${text}`);
          }
          ts.forEachChild(node, inspectRenderable);
        };
        const visitJsx = (node) => {
          if (ts.isJsxText(node)) inspectRenderable(node);
          if (ts.isJsxAttribute(node) && visibleAttributes.has(node.name.getText(file)) && node.initializer) inspectRenderable(node.initializer);
          if (ts.isJsxExpression(node) && node.parent && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) inspectRenderable(node);
          ts.forEachChild(node, visitJsx);
        };
        visitJsx(file);
      }
    }
  }

  await visit(root);
  for (const name of ["confirmation.html", "invite.html", "magic_link.html"]) {
    const template = await readFile(new URL(`../supabase/templates/${name}`, import.meta.url), "utf8");
    const visibleText = template.replace(/<[^>]*>/g, " ").replace(/&[a-z]+;/gi, " ");
    if (forbidden.test(visibleText)) failures.push(`supabase/templates/${name}: ${visibleText}`);
  }
  const credentialRoute = await readFile(new URL("../src/app/api/employees/[id]/qr/route.ts", import.meta.url), "utf8");
  assert.match(credentialRoute, /No se puede recuperar la credencial en este momento/);
  assert.doesNotMatch(credentialRoute.match(/function encryptionKeyError\(\)[\s\S]*?\n}/)?.[0] ?? "", /QR_CREDENTIAL_ENCRYPTION_KEY|64 caracteres hexadecimales/);
  assert.deepEqual(failures, [], failures.join("\n"));
});
