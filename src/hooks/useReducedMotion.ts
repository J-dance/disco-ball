"use client";

import { useEffect, useState } from "react";

// Exported so one-off reduced-motion checks outside a component (e.g. a
// click handler that can't call the hook) can use the same query string.
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Tracks the user's OS-level "reduce motion" setting.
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
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    // Deliberately synchronous, not deferred — this is the one-time
    // corrective read described above, not state derived from a prop/value
    // available during render (this hook's whole reason to exist is that
    // `matchMedia` isn't available then). The `change` listener below covers
    // every update after this.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReduced(query.matches);
    const handleChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    query.addEventListener("change", handleChange);
    return () => query.removeEventListener("change", handleChange);
  }, []);

  return reduced;
}
