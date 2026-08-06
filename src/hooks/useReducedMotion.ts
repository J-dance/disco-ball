"use client";

import { useEffect, useState } from "react";

// Guarded for the server, where `window` doesn't exist. Assuming "motion is
// fine" is the safe default: the real value is read as soon as this runs in the
// browser, and the effect below keeps it current.
function getInitialReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Tracks the user's OS-level "reduce motion" setting.
 *
 * Used to gate every 3D animation. The CSS rule in `globals.css` covers
 * CSS-driven motion, but `useFrame` loops run outside CSS entirely and have to
 * be switched off in JS.
 */
export function useReducedMotion(): boolean {
  // Lazy initialiser, not an effect: reading during the first render avoids a
  // frame of animation playing before the preference is applied.
  const [reduced, setReduced] = useState(getInitialReducedMotion);

  // Subscribe so the page responds if the preference is toggled mid-session.
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handleChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    query.addEventListener("change", handleChange);
    return () => query.removeEventListener("change", handleChange);
  }, []);

  return reduced;
}
