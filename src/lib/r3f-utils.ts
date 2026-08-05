export function isLowPowerDevice(): boolean {
  if (typeof window === "undefined") return false;
  const smallViewport = window.innerWidth < 768;
  const fewCores = navigator.hardwareConcurrency !== undefined && navigator.hardwareConcurrency <= 4;
  return smallViewport || fewCores;
}

export function getDprRange(lowPower: boolean): [number, number] {
  return lowPower ? [1, 1.5] : [1, 2];
}
