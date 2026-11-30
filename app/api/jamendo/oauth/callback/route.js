import { NextResponse } from "next/server";
import {
  STATE_COOKIE,
  clearStateCookie,
  exchangeCode,
  getOAuthConfig,
  setTokenCookies
} from "@/lib/jamendo-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  const config = getOAuthConfig(request);
  if (!config) {
    return NextResponse.redirect(new URL("/discover?jamendo=not_configured", request.nextUrl.origin), 302);
  }

  function finish(result, tokens) {
    const target = new URL("/discover", config.redirectUri);
    target.searchParams.set("jamendo", result);
    const response = NextResponse.redirect(target, 302);
    response.headers.set("cache-control", "no-store");
    clearStateCookie(request, response);
    if (tokens) setTokenCookies(request, response, tokens);
    return response;
  }

  const params = request.nextUrl.searchParams;
  const expected = request.cookies.get(STATE_COOKIE)?.value;
  if (!expected || params.get("state") !== expected) return finish("state_mismatch");
  if (params.get("error")) {
    return finish(params.get("error") === "access_denied" ? "denied" : "failed");
  }
  const code = params.get("code");
  if (!code) return finish("failed");

  try {
    // Codes are only valid for 30 seconds.
    return finish("connected", await exchangeCode(config, code));
  } catch (error) {
    console.error("Jamendo code exchange failed:", error.code || error.name);
    return finish("failed");
  }
}
