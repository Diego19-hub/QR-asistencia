import assert from "node:assert/strict";
import test from "node:test";

import {
  REMEMBER_SESSION_MAX_AGE_SECONDS,
  isRememberSessionEnabled,
  rememberSessionPreferenceCookieOptions,
  shouldRefreshRememberSessionPreference,
  withSessionCookieLifetime,
} from "../src/lib/supabase/session-cookie-policy.ts";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);

test("remember choice persists Supabase cookies for at most 30 days", () => {
  const result = withSessionCookieLifetime({ path: "/", maxAge: 400 * 24 * 60 * 60 }, true);
  assert.equal(result.maxAge, REMEMBER_SESSION_MAX_AGE_SECONDS);
});

test("unchecked choice makes refreshed Supabase cookies browser-session cookies", () => {
  const result = withSessionCookieLifetime({ path: "/", maxAge: 400 * 24 * 60 * 60 }, false);
  assert.equal("maxAge" in result, false);
  assert.equal(result.path, "/");
});

test("Auth cookie deletions stay deletions for either persistence choice", () => {
  for (const remember of [true, false]) {
    assert.equal(withSessionCookieLifetime({ maxAge: 0 }, remember).maxAge, 0);
  }
});

test("only the server-set marker enables persistent-cookie policy", () => {
  assert.equal(isRememberSessionEnabled("1"), true);
  for (const value of [undefined, "", "true", "0", "1; Secure"]) {
    assert.equal(isRememberSessionEnabled(value), false);
  }
});

test("Server Actions and API responses cannot resurrect the remember marker during logout", () => {
  assert.equal(shouldRefreshRememberSessionPreference(true, true, true), false);
  assert.equal(shouldRefreshRememberSessionPreference(true, true, false), true);
  assert.equal(shouldRefreshRememberSessionPreference(true, true, false, true), false);
  assert.equal(shouldRefreshRememberSessionPreference(true, false, false), false);
  assert.equal(shouldRefreshRememberSessionPreference(false, true, false), false);
});

test("the checked preference rolls refreshed SSR cookies for 30 days without lengthening access JWTs", (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1) });
  const marker = rememberSessionPreferenceCookieOptions(true);
  const markerExpiresAt = Date.now() + marker.maxAge * 1000;
  const first = withSessionCookieLifetime({ maxAge: 3600 }, isRememberSessionEnabled("1"));
  const expiresAt = Date.now() + first.maxAge * 1000;
  context.mock.timers.tick(29 * 24 * 60 * 60 * 1000);
  assert.ok(Date.now() < expiresAt, "the chosen persistent cookie remains valid before day 30");
  assert.ok(Date.now() < markerExpiresAt, "the remember preference remains available before its rolling 30-day expiry");

  const renewedMarker = rememberSessionPreferenceCookieOptions(true);
  const renewedMarkerExpiresAt = Date.now() + renewedMarker.maxAge * 1000;
  assert.ok(renewedMarkerExpiresAt > markerExpiresAt, "authenticated activity renews the preference window");
  const refreshed = withSessionCookieLifetime({ maxAge: 3600 }, isRememberSessionEnabled("1"));
  const refreshedExpiresAt = Date.now() + refreshed.maxAge * 1000;
  assert.equal(refreshed.maxAge, 30 * 24 * 60 * 60);
  assert.ok(refreshedExpiresAt > expiresAt, "a Supabase refresh rolls the cookie deadline forward");
  assert.ok(refreshedExpiresAt - Date.now() >= 30 * 24 * 60 * 60 * 1000);
});

test("SSR proxy refreshes Auth and both cookie adapters preserve the selected lifetime", async () => {
  const [proxy, server, login, config, preference] = await Promise.all([
    readFile(new URL("src/lib/supabase/proxy.ts", root), "utf8"),
    readFile(new URL("src/lib/supabase/server.ts", root), "utf8"),
    readFile(new URL("src/app/(auth)/login/actions.ts", root), "utf8"),
    readFile(new URL("supabase/config.toml", root), "utf8"),
    readFile(new URL("src/lib/supabase/session-cookie-preference.ts", root), "utf8"),
  ]);
  assert.match(login, /setRememberSessionPreference\(formData\.get\("rememberSession"\) === "on"\)/);
  assert.match(proxy, /await supabase\.auth\.getClaims\(\)/);
  assert.match(proxy, /withSessionCookieLifetime\(options, rememberSession\)/);
  assert.match(proxy, /shouldRefreshRememberSessionPreference\([\s\S]*?request\.headers\.has\("next-action"\),[\s\S]*?request\.nextUrl\.pathname\.startsWith\("\/api\/"\)[\s\S]*?\)[\s\S]*?response\.cookies\.set\(REMEMBER_SESSION_COOKIE/);
  assert.match(proxy, /rememberSessionPreferenceCookieOptions\(secureCookies\)/);
  assert.match(server, /withSessionCookieLifetime\(options, rememberSession\)/);
  assert.match(preference, /rememberSessionPreferenceCookieOptions\(/);
  assert.match(config, /^jwt_expiry = 3600$/m);
  const cookiePolicy = await readFile(new URL("src/lib/supabase/session-cookie-policy.ts", root), "utf8");
  assert.match(cookiePolicy, /httpOnly:\s*true/);
  assert.match(cookiePolicy, /sameSite:\s*"lax"/);
});
