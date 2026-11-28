"use client";

import { forwardRef, useState } from "react";
import { formatDuration } from "@/lib/admin-api";

// Custom audio controls for the swipe card. The <audio> element is hidden and
// forwarded so the page can start/stop playback when cards change.
// Mount with key={trackId} so state resets per track.
const PlayerBar = forwardRef(function PlayerBar({ src, durationHint }, audioRef) {
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(Number(durationHint) || 0);
  const [failed, setFailed] = useState(false);

  const audio = () => audioRef?.current;

  function togglePlay() {
    const element = audio();
    if (!element) return;
    if (element.paused) {
      setFailed(false);
      element.play().catch(() => setFailed(true));
    } else {
      element.pause();
    }
  }

  function seekBy(seconds) {
    const element = audio();
    if (!element) return;
    const max = duration || element.duration || 0;
    element.currentTime = Math.min(Math.max(0, element.currentTime + seconds), max);
    setTime(element.currentTime);
  }

  function seekTo(value) {
    const element = audio();
    if (!element) return;
    element.currentTime = value;
    setTime(value);
  }

  const progress = duration ? Math.min(100, (time / duration) * 100) : 0;

  return (
    <div className="player">
      <audio
        ref={audioRef}
        src={src}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => setBuffering(false)}
        onCanPlay={() => setBuffering(false)}
        onError={() => {
          setFailed(true);
          setBuffering(false);
        }}
        onTimeUpdate={event => setTime(event.currentTarget.currentTime)}
        onLoadedMetadata={event => {
          const value = event.currentTarget.duration;
          if (Number.isFinite(value) && value > 0) setDuration(value);
        }}
      />
      <button type="button" className="playerSkip" aria-label="Back 10 seconds" onClick={() => seekBy(-10)}>
        −10
      </button>
      <button
        type="button"
        className={buffering ? "playerPlay playerBusy" : "playerPlay"}
        aria-label={playing ? "Pause" : "Play"}
        onClick={togglePlay}
      >
        {playing ? (
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
            <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor" />
          </svg>
        )}
      </button>
      <button type="button" className="playerSkip" aria-label="Forward 10 seconds" onClick={() => seekBy(10)}>
        +10
      </button>
      <div className="playerTrack">
        <input
          type="range"
          className="playerSeek"
          min={0}
          max={duration || 0}
          step={0.1}
          value={Math.min(time, duration || 0)}
          disabled={!duration}
          onChange={event => seekTo(Number(event.target.value))}
          style={{ "--progress": `${progress}%` }}
          aria-label="Seek"
        />
        <div className="playerTimes">
          <span>{failed ? "Can't play preview" : formatDuration(time)}</span>
          <span>{formatDuration(duration)}</span>
        </div>
      </div>
    </div>
  );
});

export default PlayerBar;
