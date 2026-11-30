import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { authorizeUrl, getOAuthConfig, setStateCookie } from "@/lib/jamendo-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  const config = getOAuthConfig(request);
  if (!config) {
    return NextResponse.redirect(new URL("/discover?jamendo=not_configured", request.nextUrl.origin), 302);
  }
  const state = randomBytes(32).toString("hex");
  const response = NextResponse.redirect(authorizeUrl(config, state), 302);
  response.headers.set("cache-control", "no-store");
  setStateCookie(request, response, state);
  return response;
}
