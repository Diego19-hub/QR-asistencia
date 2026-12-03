import "server-only";

import { cookies, headers } from "next/headers";

import { REMEMBER_SESSION_COOKIE, rememberSessionPreferenceCookieOptions } from "./session-cookie-policy";

export async function setRememberSessionPreference(remember: boolean) {
  const [store, requestHeaders] = await Promise.all([cookies(), headers()]);
  if (!remember) {
    store.delete(REMEMBER_SESSION_COOKIE);
    return;
  }

  const forwardedProto = requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim();
  store.set(REMEMBER_SESSION_COOKIE, "1", rememberSessionPreferenceCookieOptions(
    process.env.NODE_ENV === "production" || forwardedProto === "https",
  ));
}

export async function clearRememberSessionPreference() {
  (await cookies()).delete(REMEMBER_SESSION_COOKIE);
}
