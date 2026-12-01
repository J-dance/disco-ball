/**
 * Rough guess at whether the device will struggle with a full-rate WebGL scene.
 *
 * There's no reliable GPU-capability API in the browser, so this leans on two
 * cheap proxies: small viewports are overwhelmingly phones, and a low core
 * count usually tracks a weaker GPU.
 */
export function isLowPowerDevice(): boolean {
  if (typeof window === "undefined") return false;
  const smallViewport = window.innerWidth < 768;
  const fewCores = navigator.hardwareConcurrency !== undefined && navigator.hardwareConcurrency <= 4;
  return smallViewport || fewCores;
}

/** Lowest pixel ratio the adaptive resolution will fall back to when frames drop. */
export const MIN_ADAPTIVE_DPR = 0.75;

/**
 * Min/max device pixel ratio for a canvas, as `[min, max]`.
 *
 * Capping the maximum is the single biggest 3D performance lever: rendering at
 * a phone's native 3x ratio costs ~9x the pixels of 1x for detail nobody can
 * see on a reflective, constantly moving surface.
 */
export function getDprRange(lowPower: boolean): [number, number] {
  return lowPower ? [1, 1.2] : [1, 1.5];
}
