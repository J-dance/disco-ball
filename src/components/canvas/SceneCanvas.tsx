"use client";

import { Canvas, type CanvasProps } from "@react-three/fiber";
import { Suspense, useState, type ReactNode } from "react";
import { getDprRange, isLowPowerDevice } from "@/lib/r3f-utils";

interface SceneCanvasProps extends Omit<CanvasProps, "dpr"> {
  children: ReactNode;
  fallback?: ReactNode;
}

export function SceneCanvas({ children, fallback = null, ...canvasProps }: SceneCanvasProps) {
  const [lowPower] = useState(isLowPowerDevice);

  return (
    <Canvas
      dpr={getDprRange(lowPower)}
      gl={{ antialias: true, powerPreference: "high-performance", alpha: true }}
      {...canvasProps}
    >
      <Suspense fallback={fallback}>{children}</Suspense>
    </Canvas>
  );
}
