// Server-only Jamendo OAuth2 helpers. Never import this from a client component.
// Docs: https://developer.jamendo.com/v3.0/authentication

const API_BASE = "https://api.jamendo.com/v3.0";
const CALLBACK_PATH = "/api/jamendo/oauth/callback";
const TIMEOUT_MS = 10000;
const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;
const CREDENTIALS_MAX_AGE = 60 * 60 * 24 * 365;
const CLIENT_ID_COOKIE = "jamendo_client_id";
const CLIENT_SECRET_COOKIE = "jamendo_client_secret";

export const STATE_COOKIE = "jamendo_oauth_state";
export const ACCESS_COOKIE = "jamendo_access_token";
export const REFRESH_COOKIE = "jamendo_refresh_token";

export class OAuthError extends Error {
  constructor(code) {
    super(`Jamendo OAuth error: ${code}`);
    this.code = code;
  }
}

export function getRedirectUri(request) {
  return (
    (process.env.JAMENDO_REDIRECT_URI || "").trim() ||
    new URL(CALLBACK_PATH, request.nextUrl.origin).toString()
  );
}

// Credentials entered on /discover win over the server environment. The id and secret
// always come from the same source. null if neither source has both.
export function getOAuthConfig(request) {
  const redirectUri = getRedirectUri(request);
  const sources = [
    ["browser", request.cookies.get(CLIENT_ID_COOKIE)?.value, request.cookies.get(CLIENT_SECRET_COOKIE)?.value],
    ["server", process.env.JAMENDO_CLIENT_ID, process.env.JAMENDO_CLIENT_SECRET]
  ];
  for (const [source, id, secret] of sources) {
    const clientId = (id || "").trim();
    const clientSecret = (secret || "").trim();
    if (clientId && clientSecret) return { clientId, clientSecret, redirectUri, source };
  }
  return null;
}

export function isValidCredential(value) {
  return /^[\x21-\x7e]{1,256}$/.test(value);
}

export function isCrossSite(request) {
  const site = request.headers.get("sec-fetch-site");
  return !!site && site !== "same-origin";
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

export function setCredentialCookies(request, response, { clientId, clientSecret }) {
  const options = cookieOptions(request, CREDENTIALS_MAX_AGE);
  response.cookies.set(CLIENT_ID_COOKIE, clientId, options);
  response.cookies.set(CLIENT_SECRET_COOKIE, clientSecret, options);
}

export function clearCredentialCookies(request, response) {
  response.cookies.set(CLIENT_ID_COOKIE, "", cookieOptions(request, 0));
  response.cookies.set(CLIENT_SECRET_COOKIE, "", cookieOptions(request, 0));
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
