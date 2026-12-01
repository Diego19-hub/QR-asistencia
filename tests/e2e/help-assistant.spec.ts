import { expect, test } from "./fixtures/qr005-test";

test("la ayuda autenticada respeta permisos efectivos y no acepta identidad enviada por el navegador", async ({ page, qr }) => {
  await qr.signIn(page, qr.fixture("ADMIN_EMAIL"), qr.fixture("ADMIN_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  const response = await page.evaluate(async ({ foreignEmployeeId, ownEmployeeId }: { foreignEmployeeId: string; ownEmployeeId: string }) => {
    const suggestionResponse = await fetch("/api/help/suggestions", { cache: "no-store" });
    const suggestionsStatus = suggestionResponse.status;
    const suggestions = await suggestionResponse.json();
    const setupResponse = await fetch("/api/help/setup-progress", { cache: "no-store" });
    const setupStatus = setupResponse.status;
    const setup = await setupResponse.json();
    const ignoredClientScope = await fetch(`/api/help/setup-progress?companyId=${encodeURIComponent("00000000-0000-4000-8000-000000000000")}`, { cache: "no-store" }).then((response) => response.json());
    const answer = await fetch("/api/help/answer", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "¿Cómo consulto horas extra?", page: "/admin/horas-extra", history: [] }),
    });
    const forbiddenAnswer = await answer.json();
    const automaticDiagnostic = await fetch("/api/help/answer", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "¿Cuántos empleados activos hay?" }),
    }).then(async (result) => ({ status: result.status, body: await result.json() }));
    const ambiguousDiagnostic = await fetch("/api/help/answer", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "¿El QR de un empleado está activo?" }),
    }).then(async (result) => ({ status: result.status, body: await result.json() }));
    const forged = await fetch("/api/help/answer", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "¿Cómo administro empleados?", role: "owner", permissions: ["*"], companyId: "other-company" }),
    });
    const diagnostic = await fetch("/api/help/diagnostics", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diagnostic: "employees" }),
    });
    const diagnosticBody = await diagnostic.json();
    const forgedDiagnostic = await fetch("/api/help/diagnostics", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diagnostic: "employees", companyId: "foreign", branchId: "foreign", role: "owner", sql: "select *" }),
    });
    const foreignCredential = await fetch("/api/help/diagnostics", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diagnostic: "qr_credential", employeeId: foreignEmployeeId }),
    });
    const foreignCredentialBody = await foreignCredential.json();
    const allDiagnostics = await Promise.all((suggestions.diagnostics ?? []).map(async (tool: { id: string }) => {
      const result = await fetch("/api/help/diagnostics", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ diagnostic: tool.id, ...(tool.id === "qr_credential" ? { employeeId: ownEmployeeId } : {}) }),
      });
      return { id: tool.id, status: result.status, body: await result.json() };
    }));
    return { suggestionsStatus, suggestions, setupStatus, setup, ignoredClientScope, forbiddenAnswer, automaticDiagnostic, ambiguousDiagnostic, forgedStatus: forged.status, diagnosticStatus: diagnostic.status, diagnosticBody, forgedDiagnosticStatus: forgedDiagnostic.status, foreignCredentialStatus: foreignCredential.status, foreignCredentialBody, allDiagnostics };
  }, { foreignEmployeeId: qr.fixture("EMPLOYEE_B_ID"), ownEmployeeId: qr.fixture("EMPLOYEE_A_ID") });
  expect(response.suggestionsStatus, JSON.stringify(response.suggestions)).toBe(200);
  expect(response.suggestions.scopeToken).toMatch(/^[a-f0-9]{64}$/);
  expect(response.suggestions.setupAvailable).toBe(true);
  expect(response.setupStatus, JSON.stringify(response.setup)).toBe(200);
  expect(response.setup.scopeToken).toBe(response.suggestions.scopeToken);
  expect(response.setup.progress.steps.map((item: { id: string }) => item.id)).toEqual(["company", "branches", "schedules", "assignments", "employees", "credentials", "terminals", "first_attendance"]);
  expect(response.ignoredClientScope).toEqual(response.setup);
  expect(JSON.stringify(response.setup)).not.toMatch(/@|employeeId|companyId|branchId|encryptedToken|tokenHash|pinHash/i);
  expect(response.setup.progress.steps.every((item: { href?: string }) => !item.href || response.suggestions.diagnostics.some((diagnostic: { href: string }) => diagnostic.href === item.href) || item.href === "/admin")).toBe(true);
  expect(response.suggestions.suggestions).not.toContain("¿Cómo consulto mis horas extra?");
  expect(response.forbiddenAnswer.answer).not.toMatch(/horas extra|tiempo autorizado|excedente/i);
  expect(response.forbiddenAnswer.references ?? []).not.toContainEqual(expect.objectContaining({ href: "/admin/horas-extra" }));
  expect(response.automaticDiagnostic.status, JSON.stringify(response.automaticDiagnostic.body)).toBe(200);
  expect(response.automaticDiagnostic.body.diagnostic.id).toBe("employees");
  expect(response.automaticDiagnostic.body.diagnostic.status).toMatch(/^(ok|issue|unavailable)$/);
  expect(response.automaticDiagnostic.body.answer).toMatch(/Empleados:.*activo/);
  expect(JSON.stringify(response.automaticDiagnostic.body)).not.toMatch(/companyId|branchId|employeeId|@/i);
  expect(response.ambiguousDiagnostic.status).toBe(200);
  expect(response.ambiguousDiagnostic.body.diagnostic).toBeUndefined();
  expect(response.ambiguousDiagnostic.body.answer).toMatch(/¿De qué empleado/);
  expect(response.forgedStatus).toBe(400);
  expect(response.diagnosticStatus, JSON.stringify(response.diagnosticBody)).toBe(200);
  expect(["ok", "issue", "unavailable", "needs_input"]).toContain(response.diagnosticBody.diagnostic.status);
  expect(JSON.stringify(response.diagnosticBody)).not.toMatch(/@|employeeId|companyId|branchId|credential|tokenHash|pinHash/i);
  expect(response.forgedDiagnosticStatus).toBe(400);
  expect(response.foreignCredentialStatus).toBe(200);
  expect(response.foreignCredentialBody.diagnostic.status).toBe("unavailable");
  expect(JSON.stringify(response.foreignCredentialBody)).not.toContain(qr.fixture("EMPLOYEE_B_ID"));
  expect(response.allDiagnostics.map((item: { id: string }) => item.id)).toContain("reports");
  expect(response.allDiagnostics).toHaveLength(8);
  for (const item of response.allDiagnostics) {
    expect(item.status, `${item.id}: ${JSON.stringify(item.body)}`).toBe(200);
    expect(["ok", "issue", "unavailable", "needs_input"]).toContain(item.body.diagnostic.status);
    expect(JSON.stringify(item.body)).not.toMatch(/employeeId|companyId|branchId|encryptedToken|tokenHash|pinHash|"token"|@/i);
  }
});

test("el cambio de membresía empresarial modifica el ámbito de conversación y descarta el historial", async ({ page, qr }) => {
  await page.goto("/login");
  await page.getByLabel("Correo electrónico").fill(qr.fixture("MULTI_ADMIN_EMAIL"));
  await page.getByLabel("Contraseña").fill(qr.fixture("MULTI_ADMIN_PASSWORD"));
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/seleccionar-empresa/);
  const companyBMembership = qr.fixture("MULTI_ADMIN_COMPANY_B_MEMBERSHIP_ID");
  await page.locator("form").filter({ has: page.locator(`input[name='membershipId'][value='${companyBMembership}']`) }).getByRole("button").click();
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  const tokenForCompanyB = await page.evaluate(() => fetch("/api/help/suggestions", { cache: "no-store" }).then((response) => response.json()).then((body) => body.scopeToken));
  const diagnosticForCompanyB = await page.evaluate(() => fetch("/api/help/answer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "¿Cuántos empleados activos hay?" }), cache: "no-store" }).then((response) => response.json()));
  await page.getByRole("button", { name: "Ayuda" }).click();
  const chat = page.getByRole("dialog", { name: "Chatbot" });
  await chat.getByRole("textbox", { name: "Pregunta" }).fill("¿Cómo administro empleados?");
  await chat.getByRole("button", { name: "Enviar pregunta" }).click();
  await expect(chat.getByText("Tú", { exact: true })).toBeVisible();
  await expect(chat.getByText(/Información del manual de usuario|No encontré una respuesta exacta/)).toBeVisible();

  await page.getByLabel("Empresa activa").selectOption(qr.fixture("COMPANY_A_ID"));
  await expect(page.getByLabel("Empresa activa")).toHaveValue(qr.fixture("COMPANY_A_ID"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const tokenForCompanyA = await page.evaluate(() => fetch("/api/help/suggestions", { cache: "no-store" }).then((response) => response.json()).then((body) => body.scopeToken));
  const diagnosticForCompanyA = await page.evaluate(() => fetch("/api/help/answer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: "¿Cuántos empleados activos hay?" }), cache: "no-store" }).then((response) => response.json()));
  expect(tokenForCompanyA).not.toBe(tokenForCompanyB);
  expect(diagnosticForCompanyA.diagnostic.id).toBe("employees");
  expect(diagnosticForCompanyB.diagnostic.id).toBe("employees");
  expect(JSON.stringify([diagnosticForCompanyA, diagnosticForCompanyB])).not.toMatch(/companyId|employeeId|@/i);
  await expect(chat.getByText("Tú", { exact: true })).toHaveCount(0);
});

test("el empleado recibe solo la ayuda propia y el enlace administrativo queda filtrado", async ({ page, qr }) => {
  await qr.signIn(page, qr.fixture("EMPLOYEE_EMAIL"), qr.fixture("EMPLOYEE_PASSWORD"));
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  await page.setExtraHTTPHeaders({ "x-real-ip": "198.51.100.23" });
  await expect(page.getByRole("heading", { name: /Hola,/ })).toBeVisible();
  const result = await page.evaluate(async () => {
    const suggestionsResponse = await fetch("/api/help/suggestions", { cache: "no-store" });
    const suggestionsStatus = suggestionsResponse.status;
    const suggestions = await suggestionsResponse.json();
    const setupResponse = await fetch("/api/help/setup-progress", { cache: "no-store" });
    const ownHelp = await fetch("/api/help/answer", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "¿Cómo veo mi credencial QR?", page: "/mi-qr", history: [] }),
    }).then((response) => response.json());
    const automaticOwnQr = await fetch("/api/help/answer", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "Mi QR no funciona", page: "/mi-qr", history: [] }),
    }).then((response) => response.json());
    const forbiddenAutomaticEmployees = await fetch("/api/help/answer", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "¿Cuántos empleados activos hay?" }),
    }).then((response) => response.json());
    const ownCredentialDiagnostic = await fetch("/api/help/diagnostics", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diagnostic: "qr_credential", employeeId: "00000000-0000-4000-8000-000000000000" }),
    });
    const credentialDiagnosticBody = await ownCredentialDiagnostic.json();
    const forbiddenDiagnostic = await fetch("/api/help/diagnostics", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diagnostic: "employees" }),
    });
    return { suggestionsStatus, suggestions, setupStatus: setupResponse.status, ownHelp, automaticOwnQr, forbiddenAutomaticEmployees, credentialDiagnosticStatus: ownCredentialDiagnostic.status, credentialDiagnosticBody, forbiddenDiagnosticStatus: forbiddenDiagnostic.status };
  });
  expect(result.suggestionsStatus, JSON.stringify(result.suggestions)).toBe(200);
  expect(result.suggestions.scopeToken).toMatch(/^[a-f0-9]{64}$/);
  expect(result.suggestions.guides.length).toBeGreaterThan(0);
  expect(result.suggestions.guides.every((guide: { href: string }) => guide.href === "/mi-qr")).toBe(true);
  expect(result.suggestions.guides.map((guide: { id: string }) => guide.id)).toContain("employee-qr");
  expect(result.ownHelp.found, JSON.stringify(result.ownHelp)).toBe(true);
  expect(result.ownHelp.references).toContainEqual(expect.objectContaining({ href: "/mi-qr" }));
  expect(result.automaticOwnQr.diagnostic?.id, JSON.stringify(result.automaticOwnQr)).toBe("qr_credential");
  expect(result.automaticOwnQr.diagnostic.href).toBe("/mi-qr");
  expect(result.automaticOwnQr.diagnostic.status).toMatch(/^(ok|issue|unavailable)$/);
  expect(JSON.stringify(result.automaticOwnQr)).not.toMatch(/employeeId|companyId|encryptedToken|tokenHash|pinHash|@/i);
  expect(result.forbiddenAutomaticEmployees.diagnostic).toBeUndefined();
  expect(result.forbiddenAutomaticEmployees.answer).not.toMatch(/empleados activos|empleados inactivos/i);
  expect(result.credentialDiagnosticStatus, JSON.stringify(result.credentialDiagnosticBody)).toBe(200);
  expect(result.credentialDiagnosticBody.diagnostic.href).toBe("/mi-qr");
  expect(JSON.stringify(result.credentialDiagnosticBody)).not.toMatch(/employeeId|companyId|encryptedToken|tokenHash|pinHash|"token"|PIN|@/i);
  expect(result.forbiddenDiagnosticStatus).toBe(403);
  expect(result.setupStatus).toBe(403);
});

test("el recorrido muestra progreso pendiente y se actualiza al terminar una configuración", async ({ page }) => {
  let read = 0;
  await page.route("**/api/help/suggestions**", async (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ suggestions: [], guides: [{ id: "branches", title: "Configurar sucursales", question: "¿Cómo configuro una sucursal?", heading: "Sucursales", href: "/admin/configuracion", steps: ["Abre Configuración y revisa las sucursales."] }], diagnostics: [], setupAvailable: true, scopeToken: "d".repeat(64) }) }));
  await page.route("**/api/help/setup-progress", async (route) => {
    read += 1;
    const status = read < 3 ? "in_progress" : read === 3 ? "complete" : "unavailable";
    const steps = read === 1 ? [
      { id: "company", title: "Empresa", requirement: "required", status: "verified", summary: "Empresa visible." },
      { id: "branches", title: "Sucursales", requirement: "required", status: "pending", summary: "No hay sucursales activas.", href: "/admin/configuracion", guideId: "branches" },
      { id: "employees", title: "Empleados", requirement: "required", status: "pending", summary: "Todavía no hay empleados activos.", href: "/admin/empleados", guideId: "employees" },
      { id: "credentials", title: "Credenciales QR", requirement: "not_applicable", status: "not_applicable", summary: "Aún no hay empleados activos." },
    ] : [{ id: "branches", title: "Sucursales", requirement: "required", status: read === 2 ? "pending" : read === 3 ? "verified" : "unavailable", summary: read === 2 ? "Falta una sucursal." : read === 3 ? "1 sucursal activa." : "El dato no se pudo consultar.", ...(read < 4 ? { href: "/admin/configuracion", guideId: "branches" } : {}) }];
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ scopeToken: "d".repeat(64), progress: { status, nextStepId: read <= 2 ? "branches" : undefined, steps } }) });
  });
  await page.goto("/login");
  await page.getByRole("button", { name: "Ayuda" }).click();
  const chat = page.getByRole("dialog", { name: "Chatbot" });
  await chat.getByRole("button", { name: "Consultar progreso" }).click();
  await expect(chat.getByRole("status").filter({ hasText: "Configuración en curso" })).toBeVisible();
  await expect(chat.getByText("Todavía no hay empleados activos.")).toBeVisible();
  await expect(chat.locator("li").filter({ hasText: "Credenciales QR" }).getByText("No aplica", { exact: true })).toHaveCount(2);
  await expect(chat.getByText("Siguiente recomendado")).toBeVisible();
  await expect(chat.getByRole("button", { name: "Iniciar guía existente" })).toBeVisible();
  await chat.getByRole("button", { name: "Actualizar progreso" }).click();
  await expect(chat.getByText("Falta una sucursal.")).toBeVisible();
  await chat.getByRole("button", { name: "Actualizar progreso" }).click();
  await expect(chat.getByRole("status").filter({ hasText: "Requisitos obligatorios comprobados" })).toBeVisible();
  await expect(chat.getByText("Verificado por el servidor")).toBeVisible();
  await chat.getByRole("button", { name: "Actualizar progreso" }).click();
  await expect(chat.getByRole("status").filter({ hasText: "Hay información que no se pudo comprobar" })).toBeVisible();
  await expect(chat.getByText("No disponible", { exact: true })).toBeVisible();
  await expect(chat.getByRole("link", { name: "Abrir Configuración" })).toHaveCount(0);
  expect(read).toBe(4);
});

test("la guía interactiva permite avanzar, retroceder, repetir, pedir ayuda y abandonar sin fingir verificación", async ({ page }) => {
  const answeredQuestions: string[] = [];
  await page.route("**/api/help/suggestions**", async (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ suggestions: [], scopeToken: "a".repeat(64), guides: [{
      id: "schedules", title: "Crear y asignar horarios", question: "¿Cómo creo y asigno un horario?", heading: "Horarios", href: "/admin/horarios",
      steps: ["Abre Horarios (`/admin/horarios`).", "Selecciona una sucursal activa y crea una plantilla."],
    }] }),
  }));
  await page.route("**/api/help/answer", async (route) => {
    answeredQuestions.push(route.request().postDataJSON().question);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ found: true, answer: "Revisa la sección Horarios del manual.", references: [{ heading: "Horarios", href: "/admin/horarios" }], providerStatus: "privacy_blocked", suggestions: [], scopeToken: "a".repeat(64) }) });
  });
  await page.goto("/login");
  await page.getByRole("button", { name: "Ayuda" }).click();
  await page.getByRole("button", { name: "Iniciar guía: Crear y asignar horarios" }).click();
  const guide = page.getByRole("region", { name: "Guía interactiva: Crear y asignar horarios" });
  await expect(guide.getByText("Paso 1", { exact: true })).toBeVisible();
  await expect(guide.getByText("Este paso queda pendiente hasta que tú lo marques como realizado.")).toBeVisible();
  await expect(guide.getByRole("link", { name: "Abrir Horarios" })).toHaveAttribute("href", "/admin/horarios");
  await expect(guide.getByRole("button", { name: "Anterior" })).toBeDisabled();
  await guide.getByRole("button", { name: "Repetir instrucción" }).click();
  await expect(guide.getByText(/Se repite el paso 1/)).toBeAttached();
  await guide.getByRole("button", { name: "Marcar realizado y continuar" }).click();
  await expect(guide.getByText("Paso 2", { exact: true })).toBeVisible();
  await expect(guide.getByText(/1 marcado por ti/)).toBeVisible();
  await guide.getByRole("button", { name: "Anterior" }).click();
  await expect(guide.getByText("Paso 1", { exact: true })).toBeVisible();
  await guide.getByRole("button", { name: "Necesito ayuda con este paso" }).click();
  await expect.poll(() => answeredQuestions.length).toBe(1);
  expect(answeredQuestions[0]).toContain("Me cuesta el paso 1");
  await guide.getByRole("button", { name: "Marcar realizado y continuar" }).click();
  await guide.getByRole("button", { name: "Marcar realizado y terminar" }).click();
  await expect(guide.getByText(/Terminaste la guía según los pasos que marcaste/)).toBeVisible();
  await expect(guide.getByText(/El sistema no puede verificar|El asistente no puede verificar/)).toBeVisible();
  await guide.getByRole("button", { name: "Repetir guía desde el inicio" }).click();
  await expect(guide.getByText("Paso 1", { exact: true })).toBeVisible();
  await guide.getByRole("button", { name: "Abandonar" }).click();
  await expect(page.getByRole("region", { name: "Guía interactiva: Crear y asignar horarios" })).toHaveCount(0);
});

test("el chatbot muestra el diagnóstico y permite repetirlo sin convertir pasos sugeridos en acciones verificadas", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/help/suggestions**", async (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ suggestions: [], guides: [], scopeToken: "b".repeat(64), diagnostics: [{ id: "reports", title: "Límites de reportes", href: "/admin/reportes" }] }),
  }));
  await page.route("**/api/help/diagnostics", async (route) => {
    calls += 1;
    expect(route.request().postDataJSON()).toEqual({ diagnostic: "reports" });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      scopeToken: "b".repeat(64), diagnostic: { id: "reports", title: "Límites de reportes", status: "issue", summary: "El periodo excede el máximo permitido.", cause: "El rango seleccionado supera el límite del servidor.", steps: ["Acota las fechas y vuelve a ejecutar."], href: "/admin/reportes" },
    }) });
  });
  await page.goto("/login");
  await page.getByRole("button", { name: "Ayuda" }).click();
  const chat = page.getByRole("dialog", { name: "Chatbot" });
  await chat.getByRole("button", { name: "Revisar Límites de reportes" }).click();
  const result = chat.getByRole("region", { name: "Resultado: Límites de reportes" });
  await expect(result.getByText("Problema comprobado")).toBeVisible();
  await expect(result.getByText("El rango seleccionado supera el límite del servidor.")).toBeVisible();
  await expect(result.getByRole("link", { name: "Abrir Reportes" })).toHaveAttribute("href", "/admin/reportes");
  await result.getByRole("button", { name: "Repetir diagnóstico" }).click();
  await expect.poll(() => calls).toBe(2);
});

test("el chatbot presenta el diagnóstico automático y conserva la alternativa manual y repetición", async ({ page }) => {
  let answerCalls = 0;
  let repeatCalls = 0;
  await page.route("**/api/help/suggestions**", async (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ suggestions: [], guides: [], scopeToken: "f".repeat(64), diagnostics: [{ id: "employees", title: "Empleados", href: "/admin/empleados" }] }),
  }));
  await page.route("**/api/help/answer", async (route) => {
    answerCalls += 1;
    expect(route.request().postDataJSON()).toMatchObject({ question: "¿Cuántos empleados activos hay?" });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      answer: "Empleados: el servidor confirma el estado actual.", found: true, references: [], suggestions: [], providerStatus: "privacy_blocked", scopeToken: "f".repeat(64),
      diagnostic: { id: "employees", title: "Empleados", status: "ok", summary: "El servidor confirmó conteos agregados.", steps: ["Abre Empleados."], href: "/admin/empleados" },
    }) });
  });
  await page.route("**/api/help/diagnostics", async (route) => {
    repeatCalls += 1;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      scopeToken: "f".repeat(64), diagnostic: { id: "employees", title: "Empleados", status: "ok", summary: "Conteos actualizados.", steps: ["Abre Empleados."], href: "/admin/empleados" },
    }) });
  });
  await page.goto("/login");
  await page.getByRole("button", { name: "Ayuda" }).click();
  const chat = page.getByRole("dialog", { name: "Chatbot" });
  await chat.getByRole("textbox", { name: "Pregunta" }).fill("¿Cuántos empleados activos hay?");
  await chat.getByRole("button", { name: "Enviar pregunta" }).click();
  const result = chat.getByLabel("Diagnóstico automático: Empleados");
  await expect(result.getByText("Verificado por el servidor")).toBeVisible();
  await expect(result.getByRole("link", { name: "Abrir Empleados" })).toHaveAttribute("href", "/admin/empleados");
  await result.getByRole("button", { name: "Repetir diagnóstico" }).click();
  await expect.poll(() => answerCalls).toBe(1);
  await expect.poll(() => repeatCalls).toBe(1);
  await chat.getByText("Comprobar configuración").click();
  await expect(chat.getByRole("button", { name: "Revisar Empleados" })).toBeVisible();
});

test("el flujo completo selecciona y ejecuta las herramientas disponibles según preguntas naturales", async ({ page, qr }) => {
  await qr.signIn(page, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await page.setExtraHTTPHeaders({ "x-real-ip": "198.51.100.28" });
  const allowedDiagnostics = await page.evaluate(async () => {
    const response = await fetch("/api/help/suggestions", { cache: "no-store" });
    return (await response.json()).diagnostics.map((item: { id: string }) => item.id);
  });
  const cases = [
    { question: "¿Hay empleados activos?", id: "employees" },
    { question: "¿Hay horarios activos?", id: "schedules" },
    { question: "¿Hay sucursales activas?", id: "branches" },
    { question: "¿Hay terminales autorizadas?", id: "terminals" },
    { question: "¿Tengo acceso a módulos?", id: "permissions" },
    { question: "¿Cuántas asistencias hay?", id: "attendance" },
    { question: "¿Hay reportes disponibles?", id: "reports" },
  ];
  const results = await page.evaluate(async (items) => {
    const answers = [];
    for (const item of items) {
      const response = await fetch("/api/help/answer", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: item.question }), cache: "no-store",
      });
      answers.push({ question: item.question, status: response.status, body: await response.json() });
    }
    return answers;
  }, cases);
  for (let index = 0; index < cases.length; index += 1) {
    expect(results[index].status, JSON.stringify(results[index].body)).toBe(200);
    expect(results[index].body.diagnostic?.id, JSON.stringify({ available: allowedDiagnostics, body: results[index].body })).toBe(cases[index].id);
    expect(["ok", "issue", "unavailable", "needs_input"]).toContain(results[index].body.diagnostic.status);
    expect(results[index].body.answer).toContain(results[index].body.diagnostic.summary);
    expect(JSON.stringify(results[index].body)).not.toMatch(/companyId|branchId|employeeId|@|tokenHash|pinHash/i);
  }
});

test("Ayuda solo abre el chat y Reportar un problema abre y envía el formulario directamente", async ({ page }) => {
  const sentQuestions: string[] = [];
  await page.route("**/api/help/suggestions**", async (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ suggestions: ["¿Cómo inicio sesión?", "¿Dónde consulto mi horario?", "¿Cómo veo mi credencial QR?"] }),
  }));
  await page.route("**/api/help/answer", async (route) => {
    sentQuestions.push(route.request().postDataJSON().question);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ found: true, answer: "Según el manual, sigue estos pasos:\n\nSección: Iniciar sesión\n1. Abre /login.\n2. Escribe tu correo y contraseña.\n3. Pulsa Entrar.", suggestions: ["¿Dónde consulto mi horario?", "¿Cómo veo mi credencial QR?"] }),
    });
  });

  await page.goto("/login");
  const helpButton = page.getByRole("button", { name: "Ayuda" });
  const reportButton = page.getByRole("button", { name: "Reportar un problema" });
  await expect(helpButton).toBeVisible();
  await expect(reportButton).toBeVisible();

  await helpButton.click();
  const chat = page.getByRole("dialog", { name: "Chatbot" });
  await expect(chat).toBeVisible();
  await expect(chat.getByText("Respuestas basadas en el manual")).toHaveCount(0);
  await expect(chat.getByRole("textbox", { name: "Pregunta" })).toBeVisible();
  await expect(chat.getByText(/no incluyas nombres ni datos de empresa o trabajador/i)).toBeVisible();
  await expect(page.getByLabel("Descripción")).toHaveCount(0);
  const recommended = chat.getByRole("region", { name: "Preguntas recomendadas" });
  await expect(recommended.getByRole("button", { name: "¿Cómo inicio sesión?" })).toBeVisible();
  await recommended.getByRole("button", { name: "¿Cómo inicio sesión?" }).click();
  await expect(chat.getByText(/Según el manual, sigue estos pasos/)).toBeVisible();
  await expect(chat.getByText(/3\. Pulsa Entrar\./)).toBeVisible();
  const related = chat.getByRole("region", { name: "Preguntas relacionadas" });
  await expect(related.getByRole("button", { name: "¿Dónde consulto mi horario?" })).toBeVisible();
  await related.getByRole("button", { name: "¿Dónde consulto mi horario?" }).click();
  await expect(chat.getByText("Tú")).toHaveCount(2);
  await expect(chat.getByText(/Según el manual, sigue estos pasos/)).toHaveCount(2);
  const questionInput = chat.getByRole("textbox", { name: "Pregunta" });
  await questionInput.fill("administrar horarios");
  await expect(chat.getByRole("button", { name: "Enviar pregunta" })).toBeEnabled();
  await questionInput.press("Enter");
  await expect(chat.getByText("Tú")).toHaveCount(3);
  expect(sentQuestions).toEqual(["¿Cómo inicio sesión?", "¿Dónde consulto mi horario?", "administrar horarios"]);

  await page.setViewportSize({ width: 360, height: 740 });
  const chatBounds = await chat.boundingBox();
  expect(chatBounds).not.toBeNull();
  expect(chatBounds!.x).toBeGreaterThanOrEqual(0);
  expect(chatBounds!.x + chatBounds!.width).toBeLessThanOrEqual(360);
  await expect(chat.getByRole("button", { name: "Reportar un problema" })).toHaveCount(0);

  await chat.getByRole("button", { name: "Minimizar Chatbot" }).click();
  await expect(chat.getByRole("textbox", { name: "Pregunta" })).toHaveCount(0);
  await chat.getByRole("button", { name: "Restaurar Chatbot" }).click();
  await expect(chat.getByRole("textbox", { name: "Pregunta" })).toBeVisible();

  await helpButton.click();
  await expect(chat).toHaveCount(0);
  await reportButton.click();
  const reportDialog = page.getByRole("dialog", { name: "Reportar un problema" });
  await expect(reportDialog).toBeVisible();
  await expect(reportDialog.getByLabel("Descripción")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Pregunta" })).toHaveCount(0);

  let received: unknown;
  await page.route("**/api/help/report", async (route) => {
    received = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ message: "Reporte enviado." }) });
  });
  await reportDialog.getByLabel("Descripción").fill("La configuración no carga al abrir la página.");
  await reportDialog.getByRole("button", { name: "Enviar reporte" }).click();
  await expect(reportDialog.getByRole("status")).toHaveText("Reporte enviado.");
  expect(received).toEqual({ description: "La configuración no carga al abrir la página.", page: "/login", website: "" });

  await page.setViewportSize({ width: 360, height: 740 });
  await expect(helpButton).toBeVisible();
  await expect(reportButton).toBeVisible();
  const mobilePanel = await reportDialog.boundingBox();
  expect(mobilePanel).not.toBeNull();
  expect(mobilePanel!.x).toBeGreaterThanOrEqual(0);
  expect(mobilePanel!.y).toBeGreaterThanOrEqual(0);
  expect(mobilePanel!.x + mobilePanel!.width).toBeLessThanOrEqual(360);
  expect(mobilePanel!.y + mobilePanel!.height).toBeLessThanOrEqual(740);
});

test("el reporte muestra un error recuperable sin abrir el chat", async ({ page }) => {
  await page.route("**/api/help/report", async (route) => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ error: "El canal de reportes no está disponible." }),
  }));

  await page.goto("/login");
  await page.getByRole("button", { name: "Reportar un problema" }).click();
  const reportDialog = page.getByRole("dialog", { name: "Reportar un problema" });
  await reportDialog.getByLabel("Descripción").fill("La pantalla muestra un error al cargar.");
  await reportDialog.getByRole("button", { name: "Enviar reporte" }).click();
  await expect(reportDialog.getByRole("alert")).toHaveText("El canal de reportes no está disponible.");
  await expect(page.getByRole("dialog", { name: "Chatbot" })).toHaveCount(0);
});

test("el chatbot muestra fallo de conexión y permite reintentar con Enter y luego respuesta manual", async ({ page }) => {
  await page.route("**/api/help/suggestions**", async (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ suggestions: ["¿Cómo inicio sesión?", "¿Dónde consulto mi horario?"] }),
  }));
  let calls = 0;
  const submitted: unknown[] = [];
  await page.route("**/api/help/answer", async (route) => {
    submitted.push(route.request().postDataJSON());
    calls += 1;
    if (calls === 1) {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "La ayuda no está disponible en este momento." }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      answer: "Según el manual, abre Horarios y consulta la asignación vigente.",
      found: true,
      source: "manual",
      providerStatus: "privacy_blocked",
      suggestions: ["¿Cómo creo y asigno un horario?"],
    }) });
  });

  await page.goto("/login");
  await page.getByRole("button", { name: "Ayuda" }).click();
  const chat = page.getByRole("dialog", { name: "Chatbot" });
  const input = chat.getByRole("textbox", { name: "Pregunta" });
  await input.fill("administrar horarios");
  await input.press("Enter");
  await expect(chat.getByRole("alert")).toContainText("No se pudo obtener una respuesta del servicio");
  await chat.getByRole("button", { name: "Reintentar pregunta" }).click();
  await expect(chat.getByText("Según el manual, abre Horarios y consulta la asignación vigente.")).toBeVisible();
  await expect(chat.getByRole("status")).toContainText("Gemini está deshabilitado mientras PRIV-009 siga pendiente");
  await expect(chat.getByRole("region", { name: "Preguntas relacionadas" }).getByRole("button", { name: "¿Cómo creo y asigno un horario?" })).toBeVisible();
  expect(submitted).toEqual([
    { question: "administrar horarios", history: [], page: "/login" },
    { question: "administrar horarios", history: [{ role: "user", content: "administrar horarios" }, { role: "assistant", content: "No se pudo obtener una respuesta del servicio. La ayuda no está disponible en este momento. Puedes volver a intentarlo." }], page: "/login" },
  ]);
});

test("una pregunta fuera del manual muestra temas cercanos y permite probar uno", async ({ page }) => {
  await page.route("**/api/help/suggestions**", async (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ suggestions: ["¿Cómo inicio sesión?", "¿Dónde consulto mi horario?"] }),
  }));
  const questions: string[] = [];
  await page.route("**/api/help/answer", async (route) => {
    const question = route.request().postDataJSON().question as string;
    questions.push(question);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(question.includes("nómina")
        ? { answer: "No encontré una respuesta exacta en el manual. Prueba una pregunta cercana.", found: false, providerStatus: "privacy_blocked", suggestions: ["¿Cómo administro empleados?", "¿Cómo creo y asigno un horario?"] }
        : { answer: "Según el manual, abre Horarios y revisa la plantilla y su asignación.", found: true, providerStatus: "privacy_blocked", suggestions: ["¿Cómo consulto mi horario?"] }),
    });
  });

  await page.goto("/login");
  await page.getByRole("button", { name: "Ayuda" }).click();
  const chat = page.getByRole("dialog", { name: "Chatbot" });
  await chat.getByRole("textbox", { name: "Pregunta" }).fill("¿Cómo configuro la nómina fiscal?");
  await chat.getByRole("button", { name: "Enviar pregunta" }).click();
  await expect(chat.getByText("No encontré una respuesta exacta en el manual.")).toBeVisible();
  await expect(chat.getByRole("status")).toContainText("Gemini está deshabilitado mientras PRIV-009 siga pendiente");
  await chat.getByRole("region", { name: "Preguntas relacionadas" }).getByRole("button", { name: "¿Cómo creo y asigno un horario?" }).click();
  await expect(chat.getByText(/abre Horarios y revisa la plantilla/)).toBeVisible();
  expect(questions).toEqual(["¿Cómo configuro la nómina fiscal?", "¿Cómo creo y asigno un horario?"]);
});

test("si falla la carga inicial de preguntas, el usuario puede reintentarlo", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/help/suggestions**", async (route) => {
    attempts += 1;
    if (attempts === 1) {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "No disponible" }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ suggestions: ["¿Cómo inicio sesión?"] }) });
  });

  await page.goto("/login");
  await page.getByRole("button", { name: "Ayuda" }).click();
  const chat = page.getByRole("dialog", { name: "Chatbot" });
  await expect(chat.getByRole("alert")).toContainText("No se pudieron cargar las preguntas recomendadas");
  await chat.getByRole("button", { name: "Reintentar preguntas" }).click();
  await expect(chat.getByRole("region", { name: "Preguntas recomendadas" }).getByRole("button", { name: "¿Cómo inicio sesión?" })).toBeVisible();
  expect(attempts).toBe(2);
});
