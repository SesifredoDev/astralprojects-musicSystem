// Browser-side helpers shared by the admin pages: auth token handling,
// authenticated requests to the backend, and file uploads.

export const BACKEND_API_BASE = (process.env.NEXT_PUBLIC_BACKEND_API_BASE || "http://localhost/api")
  .trim()
  .replace(/\/+$/, "");
const ACCESS_TOKEN_STORAGE_KEY = "music_admin_access_token";

export function resolveBackendUrl(path) {
  return `${BACKEND_API_BASE}${path}`;
}

export function getStoredAccessToken() {
  if (typeof window === "undefined") {
    return "";
  }
  return window.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY) || "";
}

export function persistAccessToken(value) {
  if (typeof window === "undefined") {
    return;
  }
  if (!value) {
    window.localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
    return;
  }
  window.localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, value);
}

export function resolveFileUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return "";
  }
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (parsed.pathname.startsWith("/api/files/")) {
        return resolveBackendUrl(parsed.pathname.replace(/^\/api/, ""));
      }
      return raw;
    } catch (_error) {
      return raw;
    }
  }
  const normalized = raw.startsWith("/api/files/")
    ? raw
    : `/api/files/${raw.replace(/^\/+/, "")}`;
  return resolveBackendUrl(normalized.replace(/^\/api/, ""));
}

function buildErrorMessage(data, fallback) {
  return data?.error || data?.message || fallback;
}

async function parseResponse(response, fallbackError) {
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json")
    ? await response.json()
    : null;

  if (!response.ok) {
    throw new Error(buildErrorMessage(data, fallbackError));
  }

  return data || {};
}

async function refreshAccessToken() {
  const response = await fetch(resolveBackendUrl("/auth/refresh"), {
    method: "POST",
    credentials: "include"
  });
  const data = await parseResponse(response, "Session refresh failed.");
  const token = String(data?.accessToken || "");
  if (!token) {
    throw new Error("Session refresh failed.");
  }
  persistAccessToken(token);
  return token;
}

// Sends a request with the stored bearer token, refreshing it once on a 401.
async function authedRequest(url, init) {
  const { requiresAuth: requiresAuthOption, ...fetchInit } = init || {};
  const requiresAuth = requiresAuthOption !== false;
  const performRequest = async (token) => {
    const headers = {
      ...(fetchInit.body instanceof FormData ? {} : { "content-type": "application/json" }),
      ...(fetchInit.headers || {})
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    return fetch(url, {
      ...fetchInit,
      credentials: "include",
      headers
    });
  };

  let token = getStoredAccessToken();
  if (requiresAuth && !token) {
    throw new Error("Please log in to continue.");
  }

  let response = await performRequest(token);
  if (requiresAuth && response.status === 401) {
    token = await refreshAccessToken();
    response = await performRequest(token);
  }

  return parseResponse(response, "Request failed.");
}

// Request to the external backend (paths like "/music/songs").
export function api(path, init) {
  return authedRequest(resolveBackendUrl(path), init);
}

// Request to this Next.js app's own API routes (paths like "/api/jamendo/import").
// The bearer token is forwarded so the route can act on the backend as the user.
export function localApi(path, init) {
  return authedRequest(path, init);
}

export function extractStoredFileKey(uploadUrl) {
  const raw = String(uploadUrl || "").trim();
  if (!raw) {
    return "";
  }
  if (raw.startsWith("/api/files/")) {
    return raw.slice("/api/files/".length);
  }
  try {
    const parsed = new URL(raw);
    if (parsed.pathname.startsWith("/api/files/")) {
      return parsed.pathname.slice("/api/files/".length);
    }
  } catch (_error) {
    return raw;
  }
  return raw;
}

export async function uploadFile(file, kind) {
  const form = new FormData();
  form.append("file", file);
  const data = await api("/files/upload", {
    method: "POST",
    body: form
  });
  return {
    url: extractStoredFileKey(data?.url),
    fileName: data?.filename || file.name,
    kind
  };
}

export function formatDuration(secondsValue) {
  const totalSeconds = Math.max(0, Math.round(Number(secondsValue) || 0));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export async function readAudioDurationSeconds(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      URL.revokeObjectURL(objectUrl);
      const duration = Number(audio.duration);
      if (!Number.isFinite(duration) || duration < 0) {
        reject(new Error("Failed to read audio duration."));
        return;
      }
      resolve(Math.round(duration));
    };
    audio.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Failed to read audio duration."));
    };
    audio.src = objectUrl;
  });
}
