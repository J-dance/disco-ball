"use client";

import { useEffect, useState } from "react";

/**
 * Tracks the window's width/height aspect ratio continuously, for scene
 * sizing that should scale smoothly with the viewport rather than snap at a
 * breakpoint (see useIsMobile for the breakpoint case).
 *
 * Defaults to 1 on the server and the client's first render — reading the
 * real value in the initializer would disagree with the server's render and
 * trigger a hydration mismatch. The real value lands a moment later, in the
 * effect below, once we're safely past hydration.
 */
export function useViewportAspect(): number {
  const [aspect, setAspect] = useState(1);

  useEffect(() => {
    const updateAspect = () => setAspect(window.innerWidth / window.innerHeight);
    updateAspect();
    window.addEventListener("resize", updateAspect);
    return () => window.removeEventListener("resize", updateAspect);
  }, []);

  return aspect;
}
