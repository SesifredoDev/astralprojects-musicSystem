"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  api,
  extractStoredFileKey,
  formatDuration,
  getStoredAccessToken,
  localApi
} from "@/lib/admin-api";
import {
  AI_SAFE_CUTOFF,
  REJECTION_LABELS,
  buildAttribution,
  extractJamendoIds,
  getStoredClientId,
  isTrackSearchDown,
  jamendoTrackUrl,
  parseLicense,
  persistClientId,
  rejectionReason,
  removeStoredClientSecret,
  safeFileName,
  searchTracks,
  searchTracksByAlbumTag
} from "@/lib/jamendo";
import { CHANNELS, shuffled } from "@/lib/dnd-presets";
import {
  channelWeight,
  moodTotals,
  neediestMoods,
  sortByNeed,
  weightedSample
} from "@/lib/mood-priority";
import { autoTag, learnFromEdit, loadLearnedWeights, resetLearnedWeights } from "@/lib/auto-tagger";
import PlayerBar from "./PlayerBar";

const OAUTH_NOTICES = {
  not_configured: "Add your Jamendo client ID and secret first, then start login.",
  connected: "Jamendo login complete.",
  denied: "Jamendo login was cancelled.",
  state_mismatch: "Jamendo login expired or could not be verified. Please try again.",
  failed: "Jamendo login failed. Check the client ID, secret and redirect URL, then try again."
};
const PAGE_SIZE = 30;
const MIN_QUEUE = 5;
const MAX_CHANNEL_TRIES = 6;
const ACTIVE_SEARCH_COUNT = 5;
// How long a check of Jamendo's track search stays valid.
const SEARCH_CHECK_MS = 10 * 60 * 1000;
// Fallback results are sparse: stop after this many pages in a row without a track.
const MAX_EMPTY_FALLBACK_PAGES = 12;
const MAX_PER_ALBUM = 5;
const SWIPE_THRESHOLD = 100;
const SKIPPED_KEY = "music_admin_jamendo_skipped";
const BLOCKED_ARTISTS_KEY = "music_admin_jamendo_blocked_artists";
const PREFS_KEY = "music_admin_discover_prefs";
const DEFAULT_PREFS = {
  sourceConfirmed: false,
  aiSafeDateOnly: true,
  instrumentalOnly: true,
  hideOffTheme: true,
  prioritiseNeedyMoods: true,
  autoplay: true
};

function readJson(key, fallback) {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || "null");
    return value ?? fallback;
  } catch (_error) {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (_error) {
    // Storage blocked: settings still apply for this session.
  }
}

const idOf = tag => String(tag?.id || tag?._id || "");
const toggle = (list, value) =>
  list.includes(value) ? list.filter(item => item !== value) : [...list, value];

export default function DiscoverPage() {
  const [ready, setReady] = useState(false);
  const [hasToken, setHasToken] = useState(false);
  const [moods, setMoods] = useState([]);
  const [atmospheres, setAtmospheres] = useState([]);
  const [tagsLoaded, setTagsLoaded] = useState(false);
  const [error, setError] = useState("");

  const [clientId, setClientId] = useState("");
  const [clientIdInput, setClientIdInput] = useState("");
  // null while checking, otherwise { configured, connected, user, error }.
  const [jamendoAuth, setJamendoAuth] = useState(null);
  const [oauthNotice, setOauthNotice] = useState("");
  // Write-only: the saved secret is never sent back to the page.
  const [clientSecretInput, setClientSecretInput] = useState("");
  const [savingCredentials, setSavingCredentials] = useState(false);
  const [showCredentials, setShowCredentials] = useState(false);
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [feedId, setFeedId] = useState(0);
  // Search keywords (channel queries) the feed is currently drawing from.
  const [activeQueries, setActiveQueries] = useState([]);
  const [queue, setQueue] = useState([]);
  const [loading, setLoading] = useState(false);
  const [exhausted, setExhausted] = useState(false);
  const [stats, setStats] = useState({ fetched: 0, shown: 0, hidden: {} });
  const [lastRequestUrl, setLastRequestUrl] = useState("");
  const [log, setLog] = useState([]);
  const [logOpen, setLogOpen] = useState(false);
  const [lastSkipped, setLastSkipped] = useState(null);
  // { id, name } of artists whose music is skipped automatically.
  const [blockedArtists, setBlockedArtists] = useState([]);
  const [editingTags, setEditingTags] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [exit, setExit] = useState(null);

  // Every channel with its paging state; kept across reshuffles so revisiting a
  // keyword continues where it left off instead of repeating the same tracks.
  const channelsRef = useRef([]);
  const activeRef = useRef([]);
  const channelCursorRef = useRef(0);
  // Whether Jamendo's track search is down, and when that was last checked.
  const searchCheckRef = useRef({ clientId: "", down: false, at: 0 });
  const emptyPagesRef = useRef(0);
  const [searchDown, setSearchDown] = useState(false);
  const seenRef = useRef(new Set());
  const skippedRef = useRef(new Set());
  const blockedArtistIdsRef = useRef(new Set());
  const dragStartRef = useRef(null);
  const audioRef = useRef(null);
  const interactedRef = useRef(false);
  // Per-tag keyword weights learned from the admin's tag edits.
  const learnedRef = useRef({});
  // Seconds of music per mood id, from the library plus songs added this session.
  const [moodTimes, setMoodTimes] = useState(new Map());
  const moodTimesRef = useRef(new Map());
  moodTimesRef.current = moodTimes;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const moodsRef = useRef(moods);
  moodsRef.current = moods;
  const learnedTrackIdsRef = useRef(new Set());
  const feedIdRef = useRef(0);
  feedIdRef.current = feedId;

  const tagNameById = useMemo(
    () => new Map([...moods, ...atmospheres].map(tag => [idOf(tag), tag.name])),
    [moods, atmospheres]
  );

  useEffect(() => {
    const stored = getStoredClientId();
    setClientId(stored);
    setClientIdInput(stored);
    removeStoredClientSecret();
    const url = new URL(window.location.href);
    const oauthResult = url.searchParams.get("jamendo");
    if (oauthResult) {
      setOauthNotice(OAUTH_NOTICES[oauthResult] || "");
      setSettingsOpen(true);
      url.searchParams.delete("jamendo");
      window.history.replaceState(window.history.state, "", url);
    }
    checkJamendoAuth();
    setPrefs({ ...DEFAULT_PREFS, ...readJson(PREFS_KEY, {}) });
    skippedRef.current = new Set(readJson(SKIPPED_KEY, []).map(String));
    learnedRef.current = loadLearnedWeights();
    const blocked = readJson(BLOCKED_ARTISTS_KEY, []).filter(artist => artist?.id);
    blockedArtistIdsRef.current = new Set(blocked.map(artist => String(artist.id)));
    setBlockedArtists(blocked);
    const token = getStoredAccessToken();
    setHasToken(!!token);
    setReady(true);
    if (!token) return;
    Promise.all([api("/music/moods"), api("/music/atmospheres"), api("/music/songs")])
      .then(([moodRes, atmosphereRes, songRes]) => {
        setMoods(moodRes.items || []);
        setAtmospheres(atmosphereRes.items || []);
        extractJamendoIds(songRes.items || []).forEach(id => seenRef.current.add(id));
        setMoodTimes(moodTotals(songRes.items || []));
        setTagsLoaded(true);
      })
      .catch(err => setError(err instanceof Error ? err.message : "Failed to load your library."));
  }, []);

  const canRun = hasToken && tagsLoaded && !!clientId && prefs.sourceConfirmed;

  async function checkJamendoAuth() {
    setJamendoAuth(null);
    try {
      const response = await fetch("/api/jamendo/oauth/status", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error);
      setJamendoAuth(data);
    } catch (_error) {
      setJamendoAuth({ error: "Could not check the Jamendo connection." });
    }
  }

  async function disconnectJamendo() {
    setOauthNotice("");
    try {
      const response = await fetch("/api/jamendo/oauth/logout", { method: "POST" });
      if (!response.ok) throw new Error();
      setJamendoAuth(current => ({ ...current, connected: false, user: null }));
    } catch (_error) {
      setOauthNotice("Could not disconnect from Jamendo. Please try again.");
    }
  }

  function updatePrefs(changes) {
    setPrefs(current => {
      const next = { ...current, ...changes };
      writeJson(PREFS_KEY, next);
      return next;
    });
  }

  // (Re)start the feed whenever the filters that shape it change.
  useEffect(() => {
    if (!canRun) return;
    channelsRef.current = CHANNELS.map(channel => ({ ...channel, offset: 0, done: false }));
    setActive(pickQueries(ACTIVE_SEARCH_COUNT, []));
    channelCursorRef.current = 0;
    setQueue([]);
    setLoading(false);
    setExhausted(false);
    setStats({ fetched: 0, shown: 0, hidden: {} });
    setLastSkipped(null);
    emptyPagesRef.current = 0;
    setError("");
    setFeedId(id => id + 1);
  }, [canRun, clientId, prefs.aiSafeDateOnly, prefs.instrumentalOnly, prefs.hideOffTheme]);

  function setActive(queries) {
    activeRef.current = queries;
    setActiveQueries(queries);
  }

  // Random keywords that still have results, preferring ones not in `avoid`.
  function pickQueries(count, avoid) {
    const open = channelsRef.current.filter(channel => !channel.done);
    // With prioritising on, keywords that tend to bring low-time moods are likelier.
    const weightOf = channel =>
      prefsRef.current.prioritiseNeedyMoods ? channelWeight(channel, moodsRef.current, moodTimesRef.current) : 1;
    const fresh = weightedSample(open.filter(channel => !avoid.includes(channel.q)), weightOf, count);
    const fallback = shuffled(open.filter(channel => avoid.includes(channel.q)));
    return [...fresh, ...fallback].slice(0, count).map(channel => channel.q);
  }

  // Swap in new keywords (all, or just one) and reload the deck with their results.
  function reshuffleSearch(onlyQuery) {
    const keep = onlyQuery ? activeRef.current.filter(q => q !== onlyQuery) : [];
    const replacements = pickQueries(onlyQuery ? 1 : ACTIVE_SEARCH_COUNT, [...activeRef.current, ...keep]);
    const next = onlyQuery
      ? activeRef.current.map(q => (q === onlyQuery ? replacements[0] || q : q))
      : replacements;
    setActive([...new Set(next)]);
    audioRef.current?.pause();
    // Tracks that were queued but never shown can come back in a later search.
    queue.forEach(item => seenRef.current.delete(String(item.track.id)));
    channelCursorRef.current = 0;
    emptyPagesRef.current = 0;
    setQueue([]);
    setLoading(false);
    setExhausted(false);
    setLastSkipped(null);
    setEditingTags(false);
    setFeedId(id => id + 1);
  }

  const fetchMore = useCallback(async () => {
    const myFeed = feedId;
    const checkExpired = () =>
      searchCheckRef.current.clientId !== clientId || Date.now() - searchCheckRef.current.at > SEARCH_CHECK_MS;
    // Re-tests track search. Returns true when that switched modes; paging restarts
    // then, because offsets count tracks in one mode and albums in the other.
    const recheckSearch = async () => {
      const down = await isTrackSearchDown(clientId);
      if (myFeed !== feedIdRef.current) return false;
      const changed = down !== searchCheckRef.current.down;
      searchCheckRef.current = { clientId, down, at: Date.now() };
      setSearchDown(down);
      if (changed) {
        channelsRef.current.forEach(channel => {
          channel.offset = 0;
          channel.done = false;
        });
        if (!activeRef.current.length) setActive(pickQueries(ACTIVE_SEARCH_COUNT, []));
        emptyPagesRef.current = 0;
      }
      return changed;
    };
    setLoading(true);
    try {
      for (let attempt = 0; attempt < MAX_CHANNEL_TRIES; attempt += 1) {
        if (searchCheckRef.current.down && checkExpired()) {
          await recheckSearch();
          if (myFeed !== feedIdRef.current) return;
        }
        const open = channelsRef.current.filter(
          channel => !channel.done && activeRef.current.includes(channel.q)
        );
        if (!open.length) {
          setExhausted(true);
          return;
        }
        const channel = open[channelCursorRef.current % open.length];
        channelCursorRef.current += 1;

        const fallback = searchCheckRef.current.down;
        const { results, consumed, displayUrl } = fallback
          ? await searchTracksByAlbumTag({ clientId, tag: channel.q, offset: channel.offset, limit: PAGE_SIZE })
          : await searchTracks({
              clientId,
              fuzzytags: channel.q,
              offset: channel.offset,
              limit: PAGE_SIZE,
              aiSafeDateOnly: prefs.aiSafeDateOnly,
              instrumentalOnly: prefs.instrumentalOnly
            });
        if (myFeed !== feedIdRef.current) return;
        // An empty first page is normal for a rare keyword, but may also be an outage.
        if (!fallback && !consumed && channel.offset === 0 && checkExpired()) {
          const switched = await recheckSearch();
          if (myFeed !== feedIdRef.current) return;
          if (switched) continue;
        }
        channel.offset += consumed;
        if (consumed < PAGE_SIZE) {
          channel.done = true;
          // Keep the feed going: replace a used-up keyword with an unused one.
          const [replacement] = pickQueries(1, activeRef.current);
          setActive(
            replacement
              ? activeRef.current.map(q => (q === channel.q ? replacement : q))
              : activeRef.current.filter(q => q !== channel.q)
          );
        }
        setLastRequestUrl(displayUrl);

        const hidden = {};
        const fresh = [];
        const perAlbum = {};
        // Shuffled so the per-album limit doesn't always pick an album's first tracks.
        (fallback ? shuffled(results) : results).forEach(track => {
          const id = String(track.id);
          const reason =
            seenRef.current.has(id) || skippedRef.current.has(id)
              ? "seen"
              : blockedArtistIdsRef.current.has(String(track.artist_id))
                ? "artist"
                : rejectionReason(track, prefs);
          if (reason) {
            hidden[reason] = (hidden[reason] || 0) + 1;
            return;
          }
          const tagging = autoTag(track, channel, moods, atmospheres, learnedRef.current);
          if (prefs.hideOffTheme && tagging.offTheme) {
            hidden.offTheme = (hidden.offTheme || 0) + 1;
            return;
          }
          if (fallback) {
            const taken = perAlbum[track.album_id] || 0;
            if (taken >= MAX_PER_ALBUM) {
              hidden.albumCap = (hidden.albumCap || 0) + 1;
              return;
            }
            perAlbum[track.album_id] = taken + 1;
          }
          seenRef.current.add(id);
          fresh.push({
            track,
            channel: channel.q,
            moodIds: tagging.moodIds,
            atmosphereIds: tagging.atmosphereIds,
            suggestedIds: [...tagging.moodIds, ...tagging.atmosphereIds],
            reasons: tagging.reasons,
            evidence: tagging.evidence,
            modernGenres: tagging.modernGenres
          });
        });

        setStats(current => {
          const merged = { ...current.hidden };
          Object.entries(hidden).forEach(([key, count]) => {
            merged[key] = (merged[key] || 0) + count;
          });
          return { fetched: current.fetched + results.length, shown: current.shown + fresh.length, hidden: merged };
        });
        if (fresh.length) {
          emptyPagesRef.current = 0;
          setQueue(current => {
            if (!prefs.prioritiseNeedyMoods) return [...current, ...shuffled(fresh)];
            // The card on screen stays put; everything behind it is ordered by need.
            const [onScreen, ...rest] = current;
            const upcoming = sortByNeed([...rest, ...fresh], moodTimesRef.current);
            return onScreen ? [onScreen, ...upcoming] : upcoming;
          });
          return;
        }
        if (fallback) {
          emptyPagesRef.current += 1;
          if (emptyPagesRef.current >= MAX_EMPTY_FALLBACK_PAGES) {
            setExhausted(true);
            return;
          }
        }
      }
    } catch (err) {
      if (myFeed === feedIdRef.current) {
        setError(err instanceof Error ? err.message : "Jamendo search failed.");
        setExhausted(true);
      }
    } finally {
      if (myFeed === feedIdRef.current) setLoading(false);
    }
  }, [feedId, clientId, prefs, moods, atmospheres]);

  useEffect(() => {
    if (canRun && feedId > 0 && !loading && !exhausted && queue.length < MIN_QUEUE) {
      void fetchMore();
    }
  }, [canRun, feedId, loading, exhausted, queue.length, fetchMore]);

  const current = queue[0];
  const upNext = queue[1];

  const currentId = current ? String(current.track.id) : "";

  // Autoplay the new top card once the user has interacted (browsers block it before).
  useEffect(() => {
    setEditingTags(false);
    const audio = audioRef.current;
    if (!audio || !current || !prefs.autoplay || !interactedRef.current) return;
    audio.play().catch(() => {});
    // Keyed on the track id so editing the card's tags doesn't re-trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, prefs.autoplay]);

  function updateLog(id, changes) {
    setLog(entries => entries.map(entry => (entry.id === id ? { ...entry, ...changes } : entry)));
  }

  async function importFile(url, kind, fileName) {
    const data = await localApi("/api/jamendo/import", {
      method: "POST",
      body: JSON.stringify({ url, kind, fileName })
    });
    const key = extractStoredFileKey(data?.url);
    if (!key) throw new Error(`Backend did not return a URL for the ${kind} upload.`);
    return key;
  }

  async function addTrack(item) {
    const { track } = item;
    const id = String(track.id);
    // Learn from how the admin corrected the suggested tags (once per track).
    // Album-level tags are too imprecise to learn from.
    if (!track.fromAlbumTags && !learnedTrackIdsRef.current.has(id)) {
      learnedTrackIdsRef.current.add(id);
      learnedRef.current = learnFromEdit(
        learnedRef.current,
        item.evidence,
        item.suggestedIds,
        [...item.moodIds, ...item.atmosphereIds]
      );
    }
    setLog(entries => [
      { id, item, status: "adding", message: "" },
      ...entries.filter(entry => entry.id !== id)
    ]);
    try {
      const baseName = `${track.artist_name} - ${track.name}`;
      const coverUrl = track.album_image || track.image;
      if (!coverUrl) throw new Error("Track has no cover image.");
      const [audioKey, coverKey] = await Promise.all([
        importFile(track.audiodownload, "audio", safeFileName(baseName, "mp3")).catch(err => {
          if (!track.audio) throw err;
          return importFile(track.audio, "audio", safeFileName(baseName, "mp3"));
        }),
        importFile(coverUrl, "cover", safeFileName(baseName, "jpg"))
      ]);
      await api("/music/songs", {
        method: "POST",
        body: JSON.stringify({
          fileName: track.name,
          cover: coverKey,
          audioUrl: audioKey,
          moods: item.moodIds,
          atmosphere: item.atmosphereIds,
          attribution: buildAttribution(track),
          durationSeconds: Math.round(Number(track.duration) || 0)
        })
      });
      updateLog(id, { status: "added" });
      const seconds = Math.round(Number(track.duration) || 0);
      setMoodTimes(current => {
        const next = new Map(current);
        item.moodIds.forEach(moodId => next.set(moodId, (next.get(moodId) || 0) + seconds));
        return next;
      });
    } catch (err) {
      updateLog(id, { status: "failed", message: err instanceof Error ? err.message : "Failed to add song." });
    }
  }

  function decide(accept) {
    const item = queue[0];
    if (!item || exit) return;
    interactedRef.current = true;
    audioRef.current?.pause();
    setExit(accept ? "right" : "left");
    // Let the fly-off animation play before the next card takes its place.
    window.setTimeout(() => {
      setQueue(list => (list[0] === item ? list.slice(1) : list));
      setExit(null);
      setDragX(0);
    }, 180);
    if (accept) {
      setLastSkipped(null);
      void addTrack(item);
    } else {
      skippedRef.current.add(String(item.track.id));
      writeJson(SKIPPED_KEY, [...skippedRef.current].slice(-5000));
      setLastSkipped(item);
    }
  }

  function undoSkip() {
    if (!lastSkipped) return;
    const { rejectedArtist, ...item } = lastSkipped;
    if (rejectedArtist) unblockArtist(item.track.artist_id);
    skippedRef.current.delete(String(item.track.id));
    writeJson(SKIPPED_KEY, [...skippedRef.current]);
    setQueue(list => [item, ...list]);
    setLastSkipped(null);
  }

  function saveBlockedArtists(list) {
    blockedArtistIdsRef.current = new Set(list.map(artist => String(artist.id)));
    writeJson(BLOCKED_ARTISTS_KEY, list);
    setBlockedArtists(list);
  }

  // Skips this card and every current/future track by the same artist.
  function rejectArtist() {
    const item = queue[0];
    if (!item || exit) return;
    const artistId = String(item.track.artist_id || "");
    if (!artistId) {
      decide(false);
      return;
    }
    if (!blockedArtistIdsRef.current.has(artistId)) {
      saveBlockedArtists([...blockedArtists, { id: artistId, name: item.track.artist_name }]);
    }
    setQueue(list => [list[0], ...list.slice(1).filter(entry => String(entry.track.artist_id) !== artistId)]);
    decide(false);
    setLastSkipped({ ...item, rejectedArtist: true });
  }

  function unblockArtist(artistId) {
    saveBlockedArtists(blockedArtists.filter(artist => String(artist.id) !== String(artistId)));
  }


  function updateCurrentTags(field, tagId) {
    setQueue(list =>
      list.length ? [{ ...list[0], [field]: toggle(list[0][field], tagId) }, ...list.slice(1)] : list
    );
  }

  useEffect(() => {
    function onKey(event) {
      if (event.target.closest?.("input, textarea")) return;
      if (event.key === "ArrowRight") decide(true);
      if (event.key === "ArrowLeft") decide(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function onPointerDown(event) {
    if (event.target.closest("button, a, audio, input")) return;
    dragStartRef.current = event.clientX;
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event) {
    if (dragStartRef.current === null) return;
    setDragX(event.clientX - dragStartRef.current);
  }

  function onPointerUp() {
    if (dragStartRef.current === null) return;
    dragStartRef.current = null;
    setDragging(false);
    if (dragX > SWIPE_THRESHOLD) decide(true);
    else if (dragX < -SWIPE_THRESHOLD) decide(false);
    else setDragX(0);
  }

  async function sendCredentials(method, body) {
    const response = await fetch("/api/jamendo/oauth/credentials", {
      method,
      headers: { "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.error || "Could not save the Jamendo credentials.");
    }
  }

  async function saveCredentials(event) {
    event.preventDefault();
    const id = clientIdInput.trim();
    const secret = clientSecretInput.trim();
    setOauthNotice("");
    setSavingCredentials(true);
    try {
      if (secret) {
        await sendCredentials("POST", { clientId: id, clientSecret: secret });
      } else if (id !== clientId) {
        // A saved secret belongs to the previous client ID.
        await sendCredentials("DELETE");
      }
      persistClientId(id);
      setClientId(id);
      setClientSecretInput("");
      if (secret) setSettingsOpen(true);
      await checkJamendoAuth();
    } catch (err) {
      setOauthNotice(err instanceof Error ? err.message : "Could not save the Jamendo credentials.");
    } finally {
      setSavingCredentials(false);
    }
  }

  async function forgetCredentials() {
    setOauthNotice("");
    try {
      await sendCredentials("DELETE");
    } catch (_error) {
      setOauthNotice("Could not remove the saved Jamendo credentials. Please try again.");
      return;
    }
    persistClientId("");
    setClientId("");
    setClientIdInput("");
    setClientSecretInput("");
    await checkJamendoAuth();
  }

  const pending = log.filter(entry => entry.status === "adding").length;
  const added = log.filter(entry => entry.status === "added").length;
  const failed = log.filter(entry => entry.status === "failed").length;
  const hiddenSummary = Object.entries(stats.hidden)
    .map(([reason, count]) => `${count} ${REJECTION_LABELS[reason] || reason}`)
    .join(" · ");

  const credentialsUnchanged = clientIdInput.trim() === clientId && !clientSecretInput.trim();

  const credentialsForm = (
    <form className="credentialsRow" onSubmit={saveCredentials}>
      <input
        type={showCredentials ? "text" : "password"}
        value={clientIdInput}
        onChange={event => setClientIdInput(event.target.value)}
        placeholder="Jamendo client ID"
        aria-label="Jamendo client ID"
        autoComplete="off"
        spellCheck={false}
      />
      <input
        type={showCredentials ? "text" : "password"}
        value={clientSecretInput}
        onChange={event => setClientSecretInput(event.target.value)}
        placeholder={
          jamendoAuth?.source === "browser" ? "Client secret saved (type to replace)" : "Jamendo client secret"
        }
        aria-label="Jamendo client secret"
        autoComplete="off"
        spellCheck={false}
      />
      <button type="button" className="chip" onClick={() => setShowCredentials(v => !v)}>
        {showCredentials ? "Hide" : "Show"}
      </button>
      <button type="submit" disabled={savingCredentials || !clientIdInput.trim() || credentialsUnchanged}>
        Save
      </button>
      {clientId || jamendoAuth?.source === "browser" ? <button type="button" className="chip" onClick={forgetCredentials}>Forget</button> : null}
    </form>
  );

  const jamendoAccount = (
    <>
      {oauthNotice ? <p className="muted" role="status">{oauthNotice}</p> : null}
      {!jamendoAuth ? (
        <p className="muted">Checking connection…</p>
      ) : jamendoAuth.error ? (
        <div className="credentialsRow">
          <span className="muted">{jamendoAuth.error}</span>
          <button type="button" className="chip" onClick={checkJamendoAuth}>Retry</button>
        </div>
      ) : jamendoAuth.connected ? (
        <div className="credentialsRow">
          <span>Connected{jamendoAuth.user?.name ? ` as ${jamendoAuth.user.name}` : ""}</span>
          <button type="button" className="chip" onClick={disconnectJamendo}>Disconnect</button>
        </div>
      ) : (
        <>
          <div className="credentialsRow">
            <button
              type="button"
              disabled={!jamendoAuth.configured || savingCredentials || !credentialsUnchanged}
              onClick={() => window.location.assign("/api/jamendo/oauth/login")}
            >
              Start login
            </button>
          </div>
          {!credentialsUnchanged ? (
            <p className="muted">Save your changes before starting login.</p>
          ) : !jamendoAuth.configured ? (
            <p className="muted">Save your client ID and secret to enable login.</p>
          ) : null}
          <p className="muted">
            Redirect URL to register at Jamendo: <code className="requestUrl">{jamendoAuth.redirectUri}</code>
          </p>
        </>
      )}
    </>
  );

  const cardTransform = exit
    ? `translateX(${exit === "right" ? 140 : -140}%) rotate(${exit === "right" ? 18 : -18}deg)`
    : `translateX(${dragX}px) rotate(${dragX / 18}deg)`;

  return (
    <main className="discover">
      <header className="discoverBar">
        <Link href="/" className="barLink">← Admin</Link>
        <strong>Discover</strong>
        <button type="button" className="chip barBtn" onClick={() => setSettingsOpen(open => !open)}>
          {settingsOpen ? "Close" : "Settings"}
        </button>
      </header>

      {error ? <p className="error">{error}</p> : null}
      {searchDown && canRun ? (
        <p className="muted" role="status">
          Jamendo&apos;s track search is down, so tracks are found through album tags instead. Suggested
          tags are rougher{prefs.instrumentalOnly ? ", and instrumental-only can't be applied" : ""}.
        </p>
      ) : null}

      {settingsOpen ? (
        <section className="panel">
          <h2>Settings</h2>
          <label className="fieldLabel">Jamendo client ID and secret (saved for this browser)</label>
          {credentialsForm}
          <span className="fieldLabel">Jamendo account</span>
          {jamendoAccount}
          <label className="checkRow">
            <input
              type="checkbox"
              checked={prefs.aiSafeDateOnly}
              onChange={event => updatePrefs({ aiSafeDateOnly: event.target.checked })}
            />
            Only tracks released before {AI_SAFE_CUTOFF} (strongest AI filter)
          </label>
          <label className="checkRow">
            <input
              type="checkbox"
              checked={prefs.instrumentalOnly}
              onChange={event => updatePrefs({ instrumentalOnly: event.target.checked })}
            />
            Instrumental only
          </label>
          <label className="checkRow">
            <input
              type="checkbox"
              checked={prefs.hideOffTheme}
              onChange={event => updatePrefs({ hideOffTheme: event.target.checked })}
            />
            Hide modern genres (rock, pop, hip-hop…) with no fantasy fit
          </label>
          <label className="checkRow">
            <input
              type="checkbox"
              checked={prefs.prioritiseNeedyMoods}
              onChange={event => updatePrefs({ prioritiseNeedyMoods: event.target.checked })}
            />
            Prioritise moods with the least music
          </label>
          <label className="checkRow">
            <input
              type="checkbox"
              checked={prefs.autoplay}
              onChange={event => updatePrefs({ autoplay: event.target.checked })}
            />
            Autoplay the next track
          </label>
          <button
            type="button"
            className="chip"
            onClick={() => {
              skippedRef.current = new Set();
              writeJson(SKIPPED_KEY, []);
            }}
          >
            Forget skipped tracks
          </button>
          <button
            type="button"
            className="chip"
            title="Auto-tagging adapts to the tags you add or remove before adding a song"
            onClick={() => {
              learnedRef.current = resetLearnedWeights();
            }}
          >
            Reset learned tagging
          </button>
          <label className="fieldLabel">Rejected artists ({blockedArtists.length})</label>
          {blockedArtists.length ? (
            <div className="chips">
              {blockedArtists.map(artist => (
                <button
                  type="button"
                  key={artist.id}
                  className="chip smallChip"
                  title="Allow this artist again"
                  onClick={() => unblockArtist(artist.id)}
                >
                  {artist.name} ✕
                </button>
              ))}
            </div>
          ) : (
            <p className="muted">None yet. Use “Reject artist” on a card.</p>
          )}
          <div className="sourceBox">
            <strong>Source: Jamendo</strong> (api.jamendo.com)
            <ul>
              <li>Licenses: CC BY, CC BY-SA, CC0 only. NonCommercial and NoDerivatives are hidden.</li>
              <li>AI filter: AI-tool keywords in title, album, artist or tags{prefs.aiSafeDateOnly ? `, plus anything released on or after ${AI_SAFE_CUTOFF}` : ""}.</li>
              <li>Feed: rotates through {CHANNELS.length} D&D ambience searches ({CHANNELS.map(c => c.q).join(", ")}).</li>
              <li>Checked {stats.fetched} tracks, showed {stats.shown}{hiddenSummary ? `. Hidden: ${hiddenSummary}` : ""}.</li>
            </ul>
            {lastRequestUrl ? <code className="requestUrl">{lastRequestUrl}</code> : null}
            {prefs.sourceConfirmed ? (
              <button type="button" className="chip" onClick={() => updatePrefs({ sourceConfirmed: false })}>
                Pause feed (revoke source confirmation)
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      {!ready ? null : !hasToken ? (
        <section className="panel">
          <p>You are not logged in. <Link href="/">Log in on the admin page</Link>, then come back.</p>
        </section>
      ) : !clientId ? (
        <section className="panel">
          <h2>Add your Jamendo client ID and secret</h2>
          <p className="muted">Free at devportal.jamendo.com → My Applications → create an app. The ID is enough to search; the secret is only needed for login.</p>
          {credentialsForm}
          {settingsOpen ? null : jamendoAccount}
        </section>
      ) : !prefs.sourceConfirmed ? (
        <section className="panel">
          <h2>Confirm music source</h2>
          <div className="sourceBox">
            <strong>Jamendo</strong> (api.jamendo.com), a Creative Commons music catalog.
            <ul>
              <li>Only commercially usable licenses (CC BY, CC BY-SA, CC0). Attribution is saved with every song.</li>
              <li>AI-made music is filtered by release date (before {AI_SAFE_CUTOFF}) and AI-tool keywords.</li>
              <li>Jamendo&apos;s API terms require a commercial license for commercial use; check with licensing@jamendo.com.</li>
            </ul>
            <button type="button" onClick={() => updatePrefs({ sourceConfirmed: true })}>
              Use Jamendo
            </button>
          </div>
        </section>
      ) : (
        <>
          <section className="searchBar" aria-label="Active search">
            <div className="searchChips">
              {activeQueries.map(q => (
                <button
                  type="button"
                  key={q}
                  className="chip smallChip searchChip"
                  title="Swap this keyword for another"
                  onClick={() => reshuffleSearch(q)}
                >
                  {q} <span aria-hidden="true">⟳</span>
                </button>
              ))}
            </div>
            <button type="button" className="chip smallChip shuffleBtn" onClick={() => reshuffleSearch()}>
              🔀 Reshuffle
            </button>
          </section>

          {prefs.prioritiseNeedyMoods && moods.length ? (
            <p className="muted needLine">
              Prioritising:{" "}
              {neediestMoods(moods, moodTimes, 3)
                .map(mood => `${mood.name} ${formatDuration(moodTimes.get(idOf(mood)) || 0)}`)
                .join(" · ")}
            </p>
          ) : null}

          <section className="deck">
            {upNext && !exit ? (
              <article className="swipeCard swipeCardBehind" aria-hidden="true">
                <img src={upNext.track.album_image || upNext.track.image} alt="" draggable={false} />
              </article>
            ) : null}
            {current ? (
              <article
                key={current.track.id}
                className="swipeCard"
                style={{ transform: cardTransform, transition: dragging ? "none" : "transform 0.18s ease-out" }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
              >
                <span className="swipeStamp swipeYes" style={{ opacity: Math.max(0, dragX / SWIPE_THRESHOLD) }}>ADD</span>
                <span className="swipeStamp swipeNo" style={{ opacity: Math.max(0, -dragX / SWIPE_THRESHOLD) }}>SKIP</span>
                <div className="coverWrap">
                  <img src={current.track.album_image || current.track.image} alt={current.track.name} draggable={false} />
                  <span className="channelPill">via “{current.channel}”</span>
                </div>
                <div className="swipeBody">
                  <h2>{current.track.name}</h2>
                  <p className="muted">
                    {current.track.artist_name} · {formatDuration(current.track.duration)} ·{" "}
                    {String(current.track.releasedate || "").slice(0, 4)}
                  </p>
                  <PlayerBar
                    key={current.track.id}
                    ref={audioRef}
                    src={current.track.audio}
                    durationHint={current.track.duration}
                  />
                  <div className="tagLine">
                    {[...current.moodIds, ...current.atmosphereIds].map(id => (
                      <span key={id} className="tagPill">
                        {tagNameById.get(id)}
                        {current.moodIds.includes(id) ? (
                          <small className="tagTime"> · {formatDuration(moodTimes.get(id) || 0)}</small>
                        ) : null}
                      </span>
                    ))}
                    {current.moodIds.length + current.atmosphereIds.length === 0 ? (
                      <span className="muted">No confident match. Add tags yourself.</span>
                    ) : null}
                  </div>
                  <p className="jamendoTags">
                    {jamendoTagList(current.track).map(tag => (
                      <span key={tag} className={current.modernGenres?.includes(tag.replace(/[^a-z0-9]/g, "")) ? "modernTag" : ""}>
                        #{tag}
                      </span>
                    ))}
                    {current.track.musicinfo?.speed ? <span>· {current.track.musicinfo.speed} tempo</span> : null}
                  </p>
                  {Object.keys(current.reasons || {}).length ? (
                    <details className="whyTags">
                      <summary>Why these tags?</summary>
                      <ul>
                        {[...current.moodIds, ...current.atmosphereIds]
                          .filter(id => current.reasons[id])
                          .map(id => (
                            <li key={id}>
                              <strong>{tagNameById.get(id)}</strong>: {current.reasons[id].join("; ")}
                            </li>
                          ))}
                      </ul>
                    </details>
                  ) : null}
                  <div className="cardActions">
                    <button type="button" className="chip smallChip" onClick={() => setEditingTags(open => !open)}>
                      {editingTags ? "Done" : "✎ Edit tags"}
                    </button>
                    <button type="button" className="chip smallChip dangerChip" onClick={rejectArtist}>
                      🚫 Reject artist
                    </button>
                  </div>
                  {editingTags ? (
                    <div className="tagEditor">
                      <h3>Moods</h3>
                      <div className="chips">
                        {moods.map(tag => (
                          <button
                            type="button"
                            key={idOf(tag)}
                            className={current.moodIds.includes(idOf(tag)) ? "chip chipActive" : "chip"}
                            onClick={() => updateCurrentTags("moodIds", idOf(tag))}
                          >
                            {tag.name}
                          </button>
                        ))}
                      </div>
                      <h3>Atmospheres</h3>
                      <div className="chips">
                        {atmospheres.map(tag => (
                          <button
                            type="button"
                            key={idOf(tag)}
                            className={current.atmosphereIds.includes(idOf(tag)) ? "chip chipActive" : "chip"}
                            onClick={() => updateCurrentTags("atmosphereIds", idOf(tag))}
                          >
                            {tag.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {current.track.fromAlbumTags ? (
                    <p className="sourceLine">Album-level tags · may contain vocals</p>
                  ) : null}
                  <p className="sourceLine">
                    Jamendo ·{" "}
                    <a href={parseLicense(current.track.license_ccurl).url} target="_blank" rel="noreferrer">
                      {parseLicense(current.track.license_ccurl).label}
                    </a>{" "}
                    · <a href={jamendoTrackUrl(current.track)} target="_blank" rel="noreferrer">track page</a>
                  </p>
                </div>
              </article>
            ) : (
              <div className="deckEmpty">
                {loading || !exhausted ? (
                  <p>Finding music…</p>
                ) : (
                  <p>
                    No more tracks for these keywords. Tap 🔀 Reshuffle, or loosen the{" "}
                    {searchDown ? "date" : "date or instrumental"} filter in Settings.
                  </p>
                )}
              </div>
            )}
          </section>

          <nav className="actionBar">
            <button type="button" className="roundBtn noBtn" aria-label="Skip" disabled={!current} onClick={() => decide(false)}>
              ✕
            </button>
            <button
              type="button"
              className="roundBtn undoBtn"
              aria-label="Undo skip"
              disabled={!lastSkipped}
              onClick={undoSkip}
            >
              ↺
            </button>
            <button type="button" className="roundBtn yesBtn" aria-label="Add" disabled={!current} onClick={() => decide(true)}>
              ✓
            </button>
          </nav>

          {log.length ? (
            <section className="panel sessionPanel">
              <button type="button" className="chip" onClick={() => setLogOpen(open => !open)}>
                {added} added{pending ? ` · ${pending} uploading` : ""}{failed ? ` · ${failed} failed` : ""} {logOpen ? "▲" : "▼"}
              </button>
              {logOpen || failed ? (
                <ul className="list">
                  {log
                    .filter(entry => logOpen || entry.status === "failed")
                    .map(entry => (
                      <li key={entry.id}>
                        <strong>{entry.item.track.name}</strong>{" "}
                        {entry.status === "adding" ? <span className="muted">uploading…</span> : null}
                        {entry.status === "added" ? <span className="muted">✓ added</span> : null}
                        {entry.status === "failed" ? (
                          <>
                            <span className="errorText">{entry.message}</span>{" "}
                            <button type="button" className="chip smallChip" onClick={() => addTrack(entry.item)}>
                              Retry
                            </button>
                          </>
                        ) : null}
                      </li>
                    ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </main>
  );
}

function jamendoTagList(track) {
  const tags = track?.musicinfo?.tags || {};
  return [...new Set([...(tags.genres || []), ...(tags.vartags || []), ...(tags.instruments || [])].map(tag => String(tag).toLowerCase()))];
}
