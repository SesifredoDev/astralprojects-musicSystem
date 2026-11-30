// Server-only Jamendo OAuth2 helpers. Never import this from a client component.
// Docs: https://developer.jamendo.com/v3.0/authentication

const API_BASE = "https://api.jamendo.com/v3.0";
const CALLBACK_PATH = "/api/jamendo/oauth/callback";
const TIMEOUT_MS = 10000;
const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;

export const STATE_COOKIE = "jamendo_oauth_state";
export const ACCESS_COOKIE = "jamendo_access_token";
export const REFRESH_COOKIE = "jamendo_refresh_token";

export class OAuthError extends Error {
  constructor(code) {
    super(`Jamendo OAuth error: ${code}`);
    this.code = code;
  }
}

// null until both credentials are set in the server environment.
export function getOAuthConfig(request) {
  const clientId = (process.env.JAMENDO_CLIENT_ID || "").trim();
  const clientSecret = (process.env.JAMENDO_CLIENT_SECRET || "").trim();
  if (!clientId || !clientSecret) return null;
  const redirectUri =
    (process.env.JAMENDO_REDIRECT_URI || "").trim() ||
    new URL(CALLBACK_PATH, request.nextUrl.origin).toString();
  return { clientId, clientSecret, redirectUri };
}

export function authorizeUrl({ clientId, redirectUri }, state) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "music",
    state
  });
  return `${API_BASE}/oauth/authorize?${params}`;
}

async function requestTokens({ clientId, clientSecret }, grant) {
  const response = await fetch(`${API_BASE}/oauth/grant`, {
    method: "POST",
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...grant }),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.error || !data?.access_token || !data?.refresh_token) {
    throw new OAuthError(data?.error || "bad_response");
  }
  return data;
}

export function exchangeCode(config, code) {
  return requestTokens(config, {
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri
  });
}

export function refreshTokens(config, refreshToken) {
  return requestTokens(config, { grant_type: "refresh_token", refresh_token: refreshToken });
}

// The connected user, or null if Jamendo rejects the token. Throws if unreachable.
export async function fetchUser({ clientId }, accessToken) {
  const params = new URLSearchParams({
    client_id: clientId,
    format: "json",
    access_token: accessToken
  });
  const response = await fetch(`${API_BASE}/users/?${params}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (response.status >= 500) throw new OAuthError("server_error");
  const data = await response.json();
  const user = data?.headers?.status === "success" ? data.results?.[0] : null;
  return user ? { id: String(user.id), name: user.dispname || user.name } : null;
}

function cookieOptions(request, maxAge) {
  const proto = request.headers.get("x-forwarded-proto") || request.nextUrl.protocol;
  return {
    httpOnly: true,
    secure: proto.startsWith("https"),
    sameSite: "lax",
    path: "/api/jamendo",
    maxAge
  };
}

export function setStateCookie(request, response, state) {
  response.cookies.set(STATE_COOKIE, state, cookieOptions(request, 600));
}

export function clearStateCookie(request, response) {
  response.cookies.set(STATE_COOKIE, "", cookieOptions(request, 0));
}

// Jamendo rotates the refresh token too, so both are always overwritten together.
export function setTokenCookies(request, response, tokens) {
  const lifetime = Math.max(0, (Number(tokens.expires_in) || 7200) - 60);
  response.cookies.set(ACCESS_COOKIE, tokens.access_token, cookieOptions(request, lifetime));
  response.cookies.set(REFRESH_COOKIE, tokens.refresh_token, cookieOptions(request, REFRESH_MAX_AGE));
}

export function clearTokenCookies(request, response) {
  response.cookies.set(ACCESS_COOKIE, "", cookieOptions(request, 0));
  response.cookies.set(REFRESH_COOKIE, "", cookieOptions(request, 0));
}
