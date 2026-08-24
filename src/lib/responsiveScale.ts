/** Aspect ratio (width / height) at or below which scene elements use their smallest scale. */
export const MIN_SCENE_ASPECT = 0.5;
/** Aspect ratio at or above which scene elements use their largest scale. */
export const MAX_SCENE_ASPECT = 1.6;

/**
 * Maps a viewport aspect ratio to a continuous 0–1 factor: 0 at
 * MIN_SCENE_ASPECT, 1 at MAX_SCENE_ASPECT, clamped outside that range.
 *
 * Shared by the disco ball's radius and the wall glow's circle size so both
 * shrink and grow together as the viewport narrows or widens, instead of
 * each snapping independently at its own breakpoint.
 */
export function sceneScaleFactor(aspect: number): number {
  const t = (aspect - MIN_SCENE_ASPECT) / (MAX_SCENE_ASPECT - MIN_SCENE_ASPECT);
  return Math.min(1, Math.max(0, t));
}

export function lerp(min: number, max: number, t: number): number {
  return min + (max - min) * t;
}
