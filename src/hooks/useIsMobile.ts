"use client";

import { useEffect, useState } from "react";
import { MOBILE_BREAKPOINT_PX } from "@/lib/breakpoints";

export const MOBILE_QUERY = `(max-width: ${MOBILE_BREAKPOINT_PX}px)`;

/**
 * Tracks whether the viewport is at or below the mobile breakpoint.
 *
 * Used to adapt 3D scene sizing (e.g. disco ball radius) in JS, where
 * Tailwind's responsive classes can't reach.
 */
export function useIsMobile(): boolean {
  // Always `false` on both the server and the client's first render — never
  // read `matchMedia` in the initializer. That would read the *real* value
  // on the client's first render too, which can genuinely disagree with the
  // server's forced `false` (nothing guarantees the viewport is already at
  // its final size the instant this first runs), producing a hydration
  // mismatch — React then discards and regenerates the whole subtree client
  // side, which is what was breaking Skills' tile refs/effects downstream.
  // The real value is applied a moment later, in the effect below, once
  // we're safely past hydration.
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const query = window.matchMedia(MOBILE_QUERY);
    // Deliberately synchronous, not deferred — this is the one-time
    // corrective read described above, not state derived from a prop/value
    // available during render (this hook's whole reason to exist is that
    // `matchMedia` isn't available then). The `change` listener below covers
    // every update after this.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsMobile(query.matches);
    const handleChange = (event: MediaQueryListEvent) => setIsMobile(event.matches);
    query.addEventListener("change", handleChange);
    return () => query.removeEventListener("change", handleChange);
  }, []);

  return isMobile;
}
