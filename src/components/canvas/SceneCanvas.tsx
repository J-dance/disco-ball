"use client";

import { PerformanceMonitor } from "@react-three/drei";
import { Canvas, useThree, type CanvasProps } from "@react-three/fiber";
import { Suspense, useState, type ReactNode } from "react";
import { getDprRange, isLowPowerDevice, MIN_ADAPTIVE_DPR } from "@/lib/r3f-utils";

/** Resolution steps, so the canvas isn't reallocated for every small change. */
const DPR_STEP = 0.25;

/**
 * Watches the frame rate and trades resolution for smoothness when the device
 * can't keep up: the scene's cost is mostly fill rate (bloom, antialiasing and
 * the additive spots), which scales with pixel count. A machine that holds its
 * frame rate stays at full resolution and never notices this.
 */
function AdaptiveResolution({ range }: { range: [number, number] }) {
  const setDpr = useThree((state) => state.setDpr);
  const [, maxDpr] = range;

  return (
    <PerformanceMonitor
      // Start from full quality: it only steps down if frames really drop.
      factor={1}
      // Each sustained dip (about 2.5 s below the frame-rate floor) moves a
      // quarter of the way from full resolution to the minimum.
      step={0.25}
      // After a few back-and-forths, stop adjusting and settle rather than
      // resizing the canvas every few seconds.
      flipflops={3}
      onChange={({ factor }) => {
        // The full-quality ratio is whatever the canvas started at: the
        // screen's own, capped by this device class's maximum.
        const fullDpr = Math.max(MIN_ADAPTIVE_DPR, Math.min(window.devicePixelRatio, maxDpr));
        const target = MIN_ADAPTIVE_DPR + (fullDpr - MIN_ADAPTIVE_DPR) * factor;
        setDpr(Math.min(fullDpr, Math.max(MIN_ADAPTIVE_DPR, Math.round(target / DPR_STEP) * DPR_STEP)));
      }}
    />
  );
}

interface SceneCanvasProps extends Omit<CanvasProps, "dpr"> {
  children: ReactNode;
  /** Shown while assets (textures) stream in. */
  fallback?: ReactNode;
}

/**
 * Shared `<Canvas>` wrapper applying this project's performance and
 * accessibility defaults, so each scene doesn't re-declare them.
 *
 * `dpr` is deliberately not overridable — it's the main guard against phones
 * rendering far more pixels than they can sustain.
 */
export function SceneCanvas({ children, fallback = null, ...canvasProps }: SceneCanvasProps) {
  // Lazy initialiser rather than an effect: the value is fixed for the canvas's
  // lifetime, and resolving it during the first render avoids mounting at the
  // wrong resolution and immediately re-rendering.
  const [lowPower] = useState(isLowPowerDevice);
  const dprRange = getDprRange(lowPower);

  return (
    <Canvas
      dpr={dprRange}
      // `alpha` lets the page background show through instead of the canvas
      // painting its own opaque backdrop.
      gl={{ antialias: true, powerPreference: "high-performance", alpha: true }}
      {...canvasProps}
    >
      <AdaptiveResolution range={dprRange} />
      <Suspense fallback={fallback}>{children}</Suspense>
    </Canvas>
  );
}
