"use client";

import { useEffect, useState, type RefObject } from "react";
import { useViewportAspect } from "@/hooks/useViewportAspect";
import { lerp, sceneScaleFactor } from "@/lib/responsiveScale";

// Share of the container's width used as the arc's radius, at each end of
// the aspect range the disco ball itself scales across (see
// `sceneScaleFactor`, `BALL_RADIUS_MIN`/`BALL_RADIUS_MAX`). The disco ball's
// camera is fixed (no FOV/distance changes), so the ball's on-screen size is
// a constant angular projection — but a perspective camera's horizontal FOV
// widens as the canvas gets narrower/taller, so the ball's share of that
// width grows on a tall mobile viewport and shrinks on a wide desktop one.
// Blending continuously between these two tuned ratios with the same
// aspect-driven factor that scales the ball (and, through its tile size, the
// spots it reflects) keeps the arc's radius tracking the ball's apparent size at
// every aspect ratio, instead of snapping at one hardcoded breakpoint.
const MOBILE_RADIUS_RATIO = 0.35;
const DESKTOP_RADIUS_RATIO = 0.13;

/**
 * Tracks a container's width and returns a text-arc radius scaled to keep
 * pace with the disco ball's apparent size as the viewport resizes or
 * rotates between portrait and landscape.
 */
export function useDiscoBallTextRadius(containerRef: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  const aspect = useViewportAspect();

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const updateWidth = () => setWidth(element.clientWidth);

    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, [containerRef]);

  const ratio = lerp(MOBILE_RADIUS_RATIO, DESKTOP_RADIUS_RATIO, sceneScaleFactor(aspect));
  return width * ratio;
}
