"use client";

import { useEffect, useState } from "react";
import {
  MOTION_PAUSED_EVENT,
  REDUCED_MOTION_QUERY,
  readMotionPaused,
} from "@/lib/motionPreference";

export { REDUCED_MOTION_QUERY };

/** Tracks the on-page "Pause animations" choice (see `MotionToggle`). */
export function useMotionPaused(): boolean {
  // Always `false` on the server and the first client render, for the same
  // hydration reason as `useReducedMotion` below.
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const sync = () => setPaused(readMotionPaused());
    // eslint-disable-next-line react-hooks/set-state-in-effect
    sync();
    window.addEventListener(MOTION_PAUSED_EVENT, sync);
    return () => window.removeEventListener(MOTION_PAUSED_EVENT, sync);
  }, []);

  return paused;
}

/**
 * Tracks the user's OS-level "reduce motion" setting, plus the on-page
 * "Pause animations" control — either one turns motion off.
 *
 * Used to gate every 3D animation. The CSS rule in `globals.css` covers
 * CSS-driven motion, but `useFrame` loops run outside CSS entirely and have to
 * be switched off in JS.
 */
export function useReducedMotion(): boolean {
  // Always `false` on both the server and the client's first render — never
  // read `matchMedia` in the initializer. Any real user with the OS-level
  // preference actually turned on would have this read `true` on the
  // client's first render while the server is forced to `false` (no
  // `window` there), a guaranteed hydration mismatch for every one of
  // them — React then discards and regenerates the mismatched subtree
  // client side, which can leave refs/effects downstream in a broken state.
  // The real value is applied a moment later, in the effect below, once
  // we're safely past hydration — one frame of motion before it's gated
  // off is an acceptable trade for not corrupting the initial render.
  const [systemReduced, setSystemReduced] = useState(false);
  const paused = useMotionPaused();

  useEffect(() => {
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    // Deliberately synchronous, not deferred — this is the one-time
    // corrective read described above, not state derived from a prop/value
    // available during render (this hook's whole reason to exist is that
    // `matchMedia` isn't available then). The `change` listener below covers
    // every update after this.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSystemReduced(query.matches);
    const handleChange = (event: MediaQueryListEvent) => setSystemReduced(event.matches);
    query.addEventListener("change", handleChange);
    return () => query.removeEventListener("change", handleChange);
  }, []);

  return systemReduced || paused;
}
