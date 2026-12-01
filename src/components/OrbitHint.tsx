"use client";

import { useEffect, useState } from "react";
import { ORBIT_INTERACTION_EVENT } from "@/hooks/useSceneOrbitDrag";
import { PALETTE } from "@/lib/theme";

/** Once set, the visitor has dragged or zoomed before and needs no hint. */
const SEEN_KEY = "disco-ball:orbit-hint-seen";
/** Wait for the ball to settle in before the hint fades up. */
const SHOW_DELAY_MS = 1800;
/** Fade away on its own after this long, even if nobody drags. */
const SHOW_FOR_MS = 8000;

function hasSeenHint(): boolean {
  try {
    return window.localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    // Storage can be blocked (private modes, strict settings): just show it.
    return false;
  }
}

/**
 * A quiet "drag to look around" line along the bottom of the screen, for
 * first-time visitors: nothing else says the room can be explored. It fades
 * away as soon as they drag or zoom, or after a few seconds, and isn't shown
 * again once they have.
 */
export function OrbitHint() {
  const [visible, setVisible] = useState(false);
  const [isTouch] = useState(() => window.matchMedia("(pointer: coarse)").matches);

  useEffect(() => {
    if (hasSeenHint()) return;

    const show = window.setTimeout(() => setVisible(true), SHOW_DELAY_MS);
    const hide = window.setTimeout(() => setVisible(false), SHOW_DELAY_MS + SHOW_FOR_MS);

    const onInteraction = () => {
      setVisible(false);
      window.clearTimeout(show);
      try {
        window.localStorage.setItem(SEEN_KEY, "1");
      } catch {
        // Without storage the hint simply shows again next visit.
      }
    };
    window.addEventListener(ORBIT_INTERACTION_EVENT, onInteraction, { once: true });

    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
      window.removeEventListener(ORBIT_INTERACTION_EVENT, onInteraction);
    };
  }, []);

  return (
    // Hidden from assistive tech along with the canvas it describes, which is
    // itself aria-hidden: the gesture it explains is pointer-only.
    <p
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 bottom-8 z-40 text-center text-xs tracking-[0.2em] uppercase transition-opacity duration-700 sm:bottom-10"
      style={{ color: PALETTE.foreground, opacity: visible ? 0.55 : 0 }}
    >
      Drag to look around · {isTouch ? "Pinch" : "Scroll"} to zoom
    </p>
  );
}
