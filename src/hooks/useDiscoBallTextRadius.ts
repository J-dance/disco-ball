"use client";

import { useEffect, useState, type RefObject } from "react";
import { MOBILE_BREAKPOINT_PX } from "@/lib/breakpoints";

// Share of the container's width used as the arc's radius. The disco ball's
// camera is fixed (no FOV/distance changes), so the ball's on-screen size is
// a constant angular projection — but a perspective camera's horizontal FOV
// widens as the canvas gets narrower/taller, so the ball's share of that
// width grows on a tall mobile viewport and shrinks on a wide desktop one.
// That's a discrete jump tied to aspect ratio, not a smooth function of
// width alone, so it's expressed as two tuned ratios rather than one formula.
const MOBILE_RADIUS_RATIO = 0.35;
const DESKTOP_RADIUS_RATIO = 0.13;

/**
 * Tracks a container's width and returns a text-arc radius scaled to keep
 * pace with the disco ball's apparent size as the viewport resizes or
 * rotates between portrait and landscape.
 */
export function useDiscoBallTextRadius(containerRef: RefObject<HTMLElement | null>): number {
  const [radius, setRadius] = useState(0);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const updateRadius = () => {
      const isMobile = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX - 1}px)`).matches;
      const ratio = isMobile ? MOBILE_RADIUS_RATIO : DESKTOP_RADIUS_RATIO;
      setRadius(element.clientWidth * ratio);
    };

    updateRadius();
    const observer = new ResizeObserver(updateRadius);
    observer.observe(element);
    return () => observer.disconnect();
  }, [containerRef]);

  return radius;
}
