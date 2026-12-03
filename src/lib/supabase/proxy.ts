import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getSupabaseConfig, hasSupabaseConfig } from "./env";
import {
  isRememberSessionEnabled,
  REMEMBER_SESSION_COOKIE,
  rememberSessionPreferenceCookieOptions,
  withSessionCookieLifetime,
} from "./session-cookie-policy";

export async function updateSession(request: NextRequest) {
  if (!hasSupabaseConfig()) {
    return NextResponse.next({ request });
  }

  const { url, publishableKey } = getSupabaseConfig();
  let response = NextResponse.next({ request });
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const secureCookies = process.env.NODE_ENV === "production" || forwardedProto === "https";
  const rememberSession = isRememberSessionEnabled(request.cookies.get(REMEMBER_SESSION_COOKIE)?.value);

  const supabase = createServerClient(url, publishableKey, {
    cookieOptions: { secure: secureCookies, sameSite: "lax", path: "/" },
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, withSessionCookieLifetime(options, rememberSession));
        });
      },
    },
  });

  // Refreshes expired tokens and verifies the signed claims.
  const { data: auth } = await supabase.auth.getClaims();
  // Keep the opt-in policy alive for 30 days after the user's latest
  // authenticated activity. Do not renew it for anonymous or invalid sessions.
  if (rememberSession && auth?.claims?.sub) {
    response.cookies.set(REMEMBER_SESSION_COOKIE, "1", rememberSessionPreferenceCookieOptions(secureCookies));
  }

  return response;
}
