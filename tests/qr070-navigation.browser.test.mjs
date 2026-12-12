import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { launchServerActionBrowser } from "./qr004-server-actions.browser.mjs";

const require = createRequire(import.meta.url);

test("QR-070 portal renders credential navigation with an issued timestamp and a civil work date", async () => {
  const payload = { linked: true, items: [{
    company: { id: "synthetic", name: "Synthetic" },
    employee: { id: "synthetic", firstName: "Synthetic", lastName: "Employee", number: "TEST", active: true },
    branch: { timezone: "America/Mexico_City", name: "Synthetic" }, schedule: null,
    attendance: [{ id: "synthetic-session", local_work_date: "2026-12-12", status: "closed", latestEvent: null, overtime: [] }],
    credential: { status: "active", issuedAt: "2026-12-12T02:00:00.000Z", revokedAt: null },
  }] };
  const source = await readFile(new URL("../src/components/employee/employee-portal.tsx", import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const originalTimezone = process.env.TZ;
  try {
    for (const timezone of ["America/Los_Angeles", "Pacific/Kiritimati"]) {
      process.env.TZ = timezone;
      let state = 0;
      // Inject only the fetched payload; render the actual component and date utilities.
      const hooks = { ...React, useState: (initial) => [state++ === 0 ? payload : typeof initial === "function" ? initial() : initial, () => {}], useEffect: () => {}, useMemo: (fn) => fn(), useCallback: (fn) => fn };
      const componentModule = {};
      new Function("require", "exports", js)((name) => {
        if (name === "react") return hooks;
        if (name === "next/navigation") return { useRouter: () => ({}), useSearchParams: () => new URLSearchParams() };
        if (name === "next/link") return { __esModule: true, default: ({ children }) => React.createElement("a", null, children) };
        if (name === "@/lib/datetime") return require("../src/lib/datetime.ts");
        if (name.startsWith("@/")) return new Proxy({}, { get: () => () => null });
        return require(name);
      }, componentModule);
      const html = renderToStaticMarkup(React.createElement(componentModule.EmployeePortal));
      assert.match(html, /aria-label="Secciones del portal"/);
      assert.match(html, /aria-label="Credencial"/);
      assert.match(html, /12 dic 2026/); // civil work date stays on the twelfth
      assert.match(html, /Emitida 11 dic 2026/); // issued instant belongs to the eleventh in Mexico
    }
  } finally {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
  }
});

test("QR-070 browser opens the responsive admin drawer before activating visible logout", async () => {
  // Minimal reproduction of the actual admin-shell breakpoint and drawer controls.
  const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(`<!doctype html><style>.desktop{display:none}@media(min-width:1024px){.desktop{display:block}.opener{display:none}}</style>
      <aside class="desktop"><button type="submit" onclick="document.body.dataset.hiddenLogout='clicked'">Cerrar sesión</button></aside>
      <button class="opener" aria-label="Abrir navegación" aria-controls="admin-navigation-drawer" onclick="document.querySelector('#admin-navigation-drawer').hidden=false">Abrir navegación</button>
      <aside id="admin-navigation-drawer" hidden><button type="submit" onclick="document.body.dataset.visibleLogout='clicked'">Cerrar sesión</button></aside>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await launchServerActionBrowser(`http://127.0.0.1:${server.address().port}`);
    await browser.navigate("/admin");
    assert.equal(await browser.evaluate("innerWidth < 1024"), true);
    await browser.clickButtonText("Cerrar sesión");
    assert.equal(await browser.evaluate("document.body.dataset.visibleLogout"), "clicked");
    assert.equal(await browser.evaluate("document.body.dataset.hiddenLogout"), undefined);
  } finally {
    await browser?.close();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
