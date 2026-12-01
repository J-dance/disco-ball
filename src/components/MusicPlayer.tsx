"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PALETTE } from "@/lib/theme";

const TRACK_SRC = "/audio/70s-orchestra.mp3";
const VOLUME = 0.6;

/** Events that count as a user gesture, so the browser lets audio start. */
const GESTURE_EVENTS = ["pointerdown", "pointerup", "keydown", "touchend"] as const;

/**
 * Background music with a play/pause button beside the lights toggle.
 * Browsers refuse to start audio before the visitor interacts with the page,
 * so it tries to play on load and, if blocked, starts on the first click, tap,
 * drag or key press anywhere. Once the visitor pauses it themselves it stays
 * paused.
 */
export function MusicPlayer() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pausedByUser = useRef(false);
  const [playing, setPlaying] = useState(false);

  const tryPlay = useCallback(async (): Promise<boolean> => {
    const audio = audioRef.current;
    if (!audio) return false;
    try {
      await audio.play();
      return true;
    } catch {
      // Blocked by the autoplay policy: wait for a gesture.
      return false;
    }
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = VOLUME;

    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);

    let cancelled = false;
    const removeGestureListeners = () => {
      for (const type of GESTURE_EVENTS) window.removeEventListener(type, onGesture, true);
    };
    const onGesture = (event: Event) => {
      // The button handles its own clicks.
      if (buttonRef.current?.contains(event.target as Node)) return;
      if (pausedByUser.current) return removeGestureListeners();
      void tryPlay().then((ok) => {
        if (ok || cancelled) removeGestureListeners();
      });
    };

    void tryPlay().then((ok) => {
      if (cancelled || ok) return;
      for (const type of GESTURE_EVENTS) window.addEventListener(type, onGesture, true);
    });

    return () => {
      cancelled = true;
      removeGestureListeners();
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
    };
  }, [tryPlay]);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      pausedByUser.current = false;
      void tryPlay();
    } else {
      pausedByUser.current = true;
      audio.pause();
    }
  };

  return (
    <>
      <audio ref={audioRef} src={TRACK_SRC} loop preload="metadata" />
      {/* Sits just left of the scene-lights toggle (top right) and copies its
          size, border and glow so the two read as one set of chrome. */}
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pause music" : "Play music"}
        aria-pressed={playing}
        className="fixed top-4 right-16 z-50 flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border transition-all duration-300 hover:shadow-lg sm:top-6 sm:right-[4.75rem] sm:h-10 sm:w-10"
        style={{
          borderColor: PALETTE.neonGold,
          boxShadow: `0 0 10px ${PALETTE.neonGold}, inset 0 0 6px ${PALETTE.neonGold}30, 0 0 20px ${PALETTE.neonGold}40`,
        }}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          className="h-4 w-4 sm:h-[18px] sm:w-[18px]"
          style={{
            color: playing ? PALETTE.neonGold : `${PALETTE.neonGold}50`,
            filter: playing ? `drop-shadow(0 0 6px ${PALETTE.neonGold})` : "none",
            transition: "color 300ms, filter 300ms",
          }}
        >
          {/* Speaker, with sound waves while playing and a slash while paused. */}
          <path
            d="M4 9.5h3l4.5-3.5v12L7 14.5H4a.5.5 0 0 1-.5-.5v-4a.5.5 0 0 1 .5-.5Z"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
            fill="currentColor"
            fillOpacity={playing ? 0.18 : 0}
          />
          {playing ? (
            <path
              d="M15 9.2a4 4 0 0 1 0 5.6M17.6 6.8a7.5 7.5 0 0 1 0 10.4"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          ) : (
            <path d="m15.5 9.5 5 5m0-5-5 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          )}
        </svg>
      </button>
    </>
  );
}
