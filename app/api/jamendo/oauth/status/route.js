import { NextResponse } from "next/server";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  clearTokenCookies,
  fetchUser,
  getOAuthConfig,
  getRedirectUri,
  refreshTokens,
  setTokenCookies
} from "@/lib/jamendo-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function reply(body, status = 200) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

// Reports the connection to the page (never the tokens), refreshing when needed.
export async function GET(request) {
  const config = getOAuthConfig(request);
  const redirectUri = getRedirectUri(request);
  if (!config) return reply({ configured: false, connected: false, redirectUri });
  const info = { configured: true, source: config.source, clientId: config.clientId, redirectUri };

  const access = request.cookies.get(ACCESS_COOKIE)?.value;
  const refresh = request.cookies.get(REFRESH_COOKIE)?.value;
  if (!access && !refresh) return reply({ ...info, connected: false });

  try {
    if (access) {
      const user = await fetchUser(config, access);
      if (user) return reply({ ...info, connected: true, user });
    }
    let tokens = null;
    if (refresh) {
      try {
        tokens = await refreshTokens(config, refresh);
      } catch (error) {
        if (error.code !== "invalid_grant") throw error;
      }
    }
    if (!tokens) {
      // Expired, or revoked in the user's Jamendo account.
      const response = reply({ ...info, connected: false });
      clearTokenCookies(request, response);
      return response;
    }
    // The old refresh token is spent: save the new pair even if the lookup fails.
    const user = await fetchUser(config, tokens.access_token).catch(() => null);
    const response = reply({ ...info, connected: true, user });
    setTokenCookies(request, response, tokens);
    return response;
  } catch (error) {
    console.error("Jamendo status check failed:", error.code || error.name);
    return reply({ error: "Could not check the Jamendo connection." }, 502);
  }
}
