"use client";

import { useSyncExternalStore } from "react";
import {
  MOTION_PAUSED_EVENT,
  REDUCED_MOTION_QUERY,
  readMotionPaused,
} from "@/lib/motionPreference";

export { REDUCED_MOTION_QUERY };

// Both stores report "motion on" during SSR and hydration, then correct
// themselves straight after, so server and client markup always match.
const getServerValue = () => false;

function subscribeToMotionPaused(onChange: () => void) {
  window.addEventListener(MOTION_PAUSED_EVENT, onChange);
  return () => window.removeEventListener(MOTION_PAUSED_EVENT, onChange);
}

function subscribeToSystemReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const readSystemReducedMotion = () => window.matchMedia(REDUCED_MOTION_QUERY).matches;

/** Tracks the on-page "Pause animations" choice (see `MotionToggle`). */
export function useMotionPaused(): boolean {
  return useSyncExternalStore(subscribeToMotionPaused, readMotionPaused, getServerValue);
}

/** Tracks only the OS-level "reduce motion" setting. */
export function useSystemReducedMotion(): boolean {
  return useSyncExternalStore(subscribeToSystemReducedMotion, readSystemReducedMotion, getServerValue);
}

/**
 * OS-level "reduce motion" OR the on-page pause: either one stops ambient
 * motion. Render loops run outside CSS, so they have to check this in JS.
 */
export function useReducedMotion(): boolean {
  const systemReduced = useSystemReducedMotion();
  const paused = useMotionPaused();
  return systemReduced || paused;
}
