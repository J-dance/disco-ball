"use client";

import { Canvas, type CanvasProps } from "@react-three/fiber";
import { Suspense, useState, type ReactNode } from "react";
import { getDprRange, isLowPowerDevice } from "@/lib/r3f-utils";

interface SceneCanvasProps extends Omit<CanvasProps, "dpr"> {
  children: ReactNode;
  /** Shown while assets (HDRIs, textures) stream in. */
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

  return (
    <Canvas
      dpr={getDprRange(lowPower)}
      // `alpha` lets the page background show through instead of the canvas
      // painting its own opaque backdrop.
      gl={{ antialias: true, powerPreference: "high-performance", alpha: true }}
      {...canvasProps}
    >
      <Suspense fallback={fallback}>{children}</Suspense>
    </Canvas>
  );
}
