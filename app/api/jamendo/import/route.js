import { NextResponse } from "next/server";

// Downloads a Jamendo audio/cover file server-side and uploads it to the backend.
// Jamendo's file servers don't send CORS headers, so the browser can't fetch the
// bytes itself. Doing download + upload here also keeps large MP3s out of this
// function's response body.

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_BYTES = 60 * 1024 * 1024;
const BACKEND_API_BASE = (
  process.env.BACKEND_API_BASE ||
  process.env.NEXT_PUBLIC_BACKEND_API_BASE ||
  "http://localhost/api"
)
  .trim()
  .replace(/\/+$/, "");

function isJamendoUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (url.hostname === "jamendo.com" || url.hostname.endsWith(".jamendo.com"))
    );
  } catch (_error) {
    return false;
  }
}

function sniffType(head) {
  const ascii = String.fromCharCode(...head);
  if (ascii.startsWith("ID3") || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  if (ascii.startsWith("OggS")) return "audio/ogg";
  if (ascii.startsWith("fLaC")) return "audio/flac";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (ascii.startsWith("\x89PNG")) return "image/png";
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "image/webp";
  return "";
}

function fail(message, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request) {
  const authorization = request.headers.get("authorization") || "";
  if (!authorization) {
    return fail("Please log in to continue.", 401);
  }

  let payload;
  try {
    payload = await request.json();
  } catch (_error) {
    return fail("Invalid JSON body.");
  }
  const { url, kind, fileName } = payload || {};
  if (kind !== "audio" && kind !== "cover") {
    return fail("kind must be audio or cover.");
  }
  if (!isJamendoUrl(url)) {
    return fail("Only https Jamendo file URLs can be imported.");
  }

  let source;
  try {
    source = await fetch(url, { redirect: "follow" });
  } catch (_error) {
    return fail("Could not reach Jamendo to download the file.", 502);
  }
  if (!isJamendoUrl(source.url)) {
    return fail("Jamendo redirected the download to an unexpected host.", 502);
  }
  if (!source.ok) {
    return fail(`Jamendo download failed (HTTP ${source.status}).`, 502);
  }
  const declaredLength = Number(source.headers.get("content-length") || 0);
  if (declaredLength > MAX_BYTES) {
    return fail("File is too large to import.", 413);
  }
  const bytes = await source.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) {
    return fail("File is too large to import.", 413);
  }
  // Jamendo's /download/ URLs serve real MP3s labelled text/html, so the type is
  // taken from the file's leading bytes rather than the header.
  const contentType = sniffType(new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength)));
  const expectedPrefix = kind === "audio" ? "audio/" : "image/";
  if (!contentType.startsWith(expectedPrefix)) {
    const header = (source.headers.get("content-type") || "unknown type").split(";")[0];
    return fail(`Jamendo returned ${header} instead of ${kind}.`, 502);
  }

  const form = new FormData();
  form.append("file", new Blob([bytes], { type: contentType }), String(fileName || kind));

  let upload;
  try {
    upload = await fetch(`${BACKEND_API_BASE}/files/upload`, {
      method: "POST",
      headers: { Authorization: authorization },
      body: form
    });
  } catch (_error) {
    return fail("Could not reach the backend to upload the file.", 502);
  }
  const data = await upload.json().catch(() => ({}));
  // Pass the backend status through so a 401 triggers the client's token refresh.
  return NextResponse.json(data, { status: upload.status });
}
