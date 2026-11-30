import { NextResponse } from "next/server";
import {
  clearCredentialCookies,
  clearTokenCookies,
  isCrossSite,
  isValidCredential,
  setCredentialCookies
} from "@/lib/jamendo-oauth";

export const runtime = "nodejs";

function reply(body, status = 200) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

// Saves the app credentials typed on /discover. The secret is never sent back.
export async function POST(request) {
  if (isCrossSite(request)) return reply({ error: "Cross-site request refused." }, 403);
  // Requiring JSON forces a CORS preflight, so plain cross-site forms can't post here.
  if (!(request.headers.get("content-type") || "").startsWith("application/json")) {
    return reply({ error: "Expected JSON." }, 415);
  }
  const body = await request.json().catch(() => null);
  const clientId = typeof body?.clientId === "string" ? body.clientId.trim() : "";
  const clientSecret = typeof body?.clientSecret === "string" ? body.clientSecret.trim() : "";
  if (!isValidCredential(clientId) || !isValidCredential(clientSecret)) {
    return reply({ error: "The client ID or secret is missing or has invalid characters." }, 400);
  }
  const response = reply({ saved: true });
  setCredentialCookies(request, response, { clientId, clientSecret });
  // Tokens issued to a different app would not work with the new credentials.
  clearTokenCookies(request, response);
  return response;
}

export async function DELETE(request) {
  if (isCrossSite(request)) return reply({ error: "Cross-site request refused." }, 403);
  const response = reply({ saved: false });
  clearCredentialCookies(request, response);
  clearTokenCookies(request, response);
  return response;
}
