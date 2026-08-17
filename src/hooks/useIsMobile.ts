"use client";

import { useEffect, useState } from "react";
import { MOBILE_BREAKPOINT_PX } from "@/lib/breakpoints";

const MOBILE_QUERY = `(max-width: ${MOBILE_BREAKPOINT_PX}px)`;

// Guarded for the server, where `window` doesn't exist.
function getInitialIsMobile(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia(MOBILE_QUERY).matches;
}

/**
 * Tracks whether the viewport is at or below the mobile breakpoint.
 *
 * Used to adapt 3D scene sizing (e.g. disco ball radius) in JS, where
 * Tailwind's responsive classes can't reach.
 */
export function useIsMobile(): boolean {
  // Lazy initialiser, not an effect: reading during the first render avoids a
  // frame at the wrong size before the media query is applied.
  const [isMobile, setIsMobile] = useState(getInitialIsMobile);

  useEffect(() => {
    const query = window.matchMedia(MOBILE_QUERY);
    const handleChange = (event: MediaQueryListEvent) => setIsMobile(event.matches);
    query.addEventListener("change", handleChange);
    return () => query.removeEventListener("change", handleChange);
  }, []);

  return isMobile;
}
