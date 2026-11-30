import { NextResponse } from "next/server";
import { clearTokenCookies } from "@/lib/jamendo-oauth";

export const runtime = "nodejs";

// Jamendo has no revoke endpoint, so this only forgets the tokens here.
export async function POST(request) {
  // Clearing cookies works even if none were sent, so SameSite alone isn't enough.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") {
    return NextResponse.json({ error: "Cross-site request refused." }, { status: 403 });
  }
  const response = NextResponse.json({ connected: false });
  clearTokenCookies(request, response);
  return response;
}
