// Exported so one-off reduced-motion checks outside a component (e.g. a
// click handler that can't call the hook) can use the same query string.
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

// An on-page "Pause animations" control (WCAG 2.2.2) can mirror its choice onto
// <html> with this attribute and announce it with this event.
export const MOTION_PAUSED_ATTRIBUTE = "data-motion-paused";
export const MOTION_PAUSED_EVENT = "motion-paused-change";

export function readMotionPaused(): boolean {
  return document.documentElement.getAttribute(MOTION_PAUSED_ATTRIBUTE) === "true";
}
