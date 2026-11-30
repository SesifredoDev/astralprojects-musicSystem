// Jamendo search + filtering for the discover page.
// Docs: https://developer.jamendo.com/v3.0/tracks

const JAMENDO_API_BASE = "https://api.jamendo.com/v3.0";
const JAMENDO_TRACKS_URL = `${JAMENDO_API_BASE}/tracks/`;
const CLIENT_ID_STORAGE_KEY = "music_admin_jamendo_client_id";
const LEGACY_SECRET_STORAGE_KEY = "music_admin_jamendo_client_secret";

// Suno, Udio etc. went public in 2022-2023. Tracks released before this date
// predate mainstream generative-music tools.
export const AI_SAFE_CUTOFF = "2022-01-01";

// Matched as whole words against title, album, artist and Jamendo tags.
const AI_MARKERS = [
  "ai", "a\\.i\\.", "ai-generated", "ai generated", "generated", "artificial intelligence",
  "suno", "udio", "aiva", "mubert", "soundraw", "boomy", "beatoven", "soundful", "ecrett",
  "loudly", "stable audio", "musicgen", "riffusion", "amper", "neural", "machine learning",
  "chatgpt", "gpt"
];
const AI_MARKER_PATTERN = new RegExp(`(^|[^a-z0-9])(${AI_MARKERS.join("|")})([^a-z0-9]|$)`, "i");

function readStored(key) {
  try {
    return window.localStorage.getItem(key) || "";
  } catch (_error) {
    return "";
  }
}

function persist(key, value) {
  try {
    if (value) {
      window.localStorage.setItem(key, value);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch (_error) {
    // Storage blocked (private mode etc.): the value still works for this session.
  }
}

export function getStoredClientId() {
  return readStored(CLIENT_ID_STORAGE_KEY);
}

export function persistClientId(value) {
  persist(CLIENT_ID_STORAGE_KEY, value);
}

// The secret now lives in an HttpOnly cookie or the server environment (see
// jamendo-oauth.js); remove any copy an earlier version saved in localStorage.
export function removeStoredClientSecret() {
  persist(LEGACY_SECRET_STORAGE_KEY, "");
}

// Turns a Creative Commons URL into { code, label, commercialOk }.
// Only licenses without NonCommercial (NC) and NoDerivatives (ND) are commercially safe
// for a freemium product.
export function parseLicense(licenseUrl) {
  const raw = String(licenseUrl || "");
  if (/creativecommons\.org\/publicdomain\/zero/i.test(raw)) {
    return { code: "cc0", label: "CC0 (public domain)", commercialOk: true, url: raw };
  }
  const match = raw.match(/creativecommons\.org\/licenses\/([a-z-]+)\/([\d.]+)/i);
  if (!match) {
    return { code: "unknown", label: "Unknown license", commercialOk: false, url: raw };
  }
  const code = match[1].toLowerCase();
  const parts = code.split("-");
  const commercialOk = parts[0] === "by" && !parts.includes("nc") && !parts.includes("nd");
  return {
    code,
    label: `CC ${code.toUpperCase()} ${match[2]}`,
    commercialOk,
    url: raw
  };
}

export function jamendoTrackUrl(track) {
  return `https://www.jamendo.com/track/${track.id}`;
}

// Ids of Jamendo tracks already stored, read from the attribution text.
export function extractJamendoIds(songs) {
  const ids = new Set();
  songs.forEach(song => {
    const match = String(song?.attribution || "").match(/jamendo\.com\/track\/(\d+)/i);
    if (match) ids.add(match[1]);
  });
  return ids;
}

function trackTagWords(track) {
  const tags = track?.musicinfo?.tags || {};
  return [...(tags.genres || []), ...(tags.instruments || []), ...(tags.vartags || [])];
}

// Returns the reason a track is hidden, or "" when it should be shown.
export function rejectionReason(track, { aiSafeDateOnly }) {
  if (!parseLicense(track.license_ccurl).commercialOk) {
    return "license";
  }
  if (!track.audiodownload_allowed || !track.audiodownload) {
    return "noDownload";
  }
  if (aiSafeDateOnly && !(String(track.releasedate || "") < AI_SAFE_CUTOFF)) {
    return "date";
  }
  const haystack = [track.name, track.album_name, track.artist_name, ...trackTagWords(track)];
  if (haystack.some(value => AI_MARKER_PATTERN.test(String(value || "")))) {
    return "aiKeyword";
  }
  return "";
}

export const REJECTION_LABELS = {
  license: "NC / ND / unknown license",
  noDownload: "download not allowed",
  date: `released on/after ${AI_SAFE_CUTOFF}`,
  aiKeyword: "AI keyword in metadata",
  seen: "already added or skipped",
  artist: "rejected artist",
  offTheme: "modern genre, no fantasy fit",
  albumCap: "more from the same album"
};

export async function searchTracks({ clientId, fuzzytags, offset, limit, aiSafeDateOnly, instrumentalOnly }) {
  const params = new URLSearchParams({
    client_id: clientId,
    format: "json",
    limit: String(limit),
    offset: String(offset),
    include: "musicinfo licenses",
    audioformat: "mp32",
    audiodlformat: "mp32",
    imagesize: "600",
    boost: "popularity_total"
  });
  if (fuzzytags) {
    params.set("fuzzytags", fuzzytags);
  }
  if (instrumentalOnly) {
    params.set("vocalinstrumental", "instrumental");
  }
  if (aiSafeDateOnly) {
    params.set("datebetween", `1990-01-01_2021-12-31`);
  }
  const requestUrl = `${JAMENDO_TRACKS_URL}?${params.toString()}`;
  const results = await request(requestUrl);
  return { results, consumed: results.length, displayUrl: maskClientId(requestUrl) };
}

async function request(requestUrl) {
  const response = await fetch(requestUrl);
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.headers?.status !== "success") {
    throw new Error(
      `Jamendo: ${data?.headers?.error_message || `request failed (HTTP ${response.status})`}`
    );
  }
  return Array.isArray(data.results) ? data.results : [];
}

// For URLs shown to the user.
function maskClientId(requestUrl) {
  return requestUrl.replace(/client_id=[^&]+/, "client_id=••••");
}

// Jamendo's track index can fail while still answering "success" with no results. The
// most popular track overall always exists, so an empty answer here means it is down.
export async function isTrackSearchDown(clientId) {
  const params = new URLSearchParams({
    client_id: clientId,
    format: "json",
    limit: "1",
    boost: "popularity_total"
  });
  return (await request(`${JAMENDO_TRACKS_URL}?${params}`)).length === 0;
}

// An album lists its tracks' tags with repeats. Keep the ones common across the album,
// since a tag from one track says little about the others.
function commonTags(tags) {
  const counts = new Map();
  (Array.isArray(tags) ? tags : []).forEach(tag => counts.set(tag, (counts.get(tag) || 0) + 1));
  const most = Math.max(0, ...counts.values());
  return [...counts].filter(([, count]) => count * 3 >= most).map(([tag]) => tag);
}

// Fallback for when track search is down: albums by tag, then those albums' tracks.
// Returns the same track shape, but tags are the album's and vocals are unknown.
// `consumed` counts albums, which is what `offset` and `limit` page through.
export async function searchTracksByAlbumTag({ clientId, tag, offset, limit }) {
  const albumParams = new URLSearchParams({
    client_id: clientId,
    format: "json",
    limit: String(limit),
    offset: String(offset),
    tag
  });
  const albumUrl = `${JAMENDO_API_BASE}/albums/musicinfo/?${albumParams}`;
  const albums = await request(albumUrl);
  const displayUrl = maskClientId(albumUrl);
  if (!albums.length) return { results: [], consumed: 0, displayUrl };

  const tagsById = new Map(albums.map(album => [String(album.id), commonTags(album.musicinfo?.tags)]));
  const trackParams = new URLSearchParams({
    client_id: clientId,
    format: "json",
    limit: String(limit),
    audioformat: "mp32",
    audiodlformat: "mp32",
    imagesize: "600"
  });
  albums.forEach(album => trackParams.append("id[]", String(album.id)));
  const full = await request(`${JAMENDO_API_BASE}/albums/tracks/?${trackParams}`);

  const results = full.flatMap(album =>
    (album.tracks || []).map(track => ({
      ...track,
      artist_id: album.artist_id,
      artist_name: album.artist_name,
      album_id: album.id,
      album_name: album.name,
      album_image: album.image,
      releasedate: album.releasedate,
      musicinfo: { tags: { genres: tagsById.get(String(album.id)) || [], instruments: [], vartags: [] } },
      fromAlbumTags: true
    }))
  );
  return { results, consumed: albums.length, displayUrl };
}

export function buildAttribution(track) {
  const license = parseLicense(track.license_ccurl);
  return (
    `"${track.name}" by ${track.artist_name} (${jamendoTrackUrl(track)}), ` +
    `licensed under ${license.label} (${license.url}). Source: Jamendo.`
  );
}

export function safeFileName(value, extension) {
  const base = String(value || "file")
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._ -]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 80) || "file";
  return `${base}.${extension}`;
}
