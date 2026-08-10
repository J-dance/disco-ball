import { useEffect, useRef } from 'react';
import { useThree, useFrame } from '@react-three/fiber';

interface PerformanceMetrics {
  fps: number;
  avgFrameTime: number;
  minFrameTime: number;
  maxFrameTime: number;
  drawCalls: number;
  textureCount: number;
  geometryCount: number;
  heapSizeMB: number;
  timestamp: number;
}

export function usePerformanceMonitor() {
  const { gl } = useThree();
  const frameTimesRef = useRef<number[]>([]);
  const lastTimeRef = useRef(performance.now());
  const lastUpdateRef = useRef(performance.now());

  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') return;

    // Initialize metrics object
    (window as any).performanceMetrics = {
      fps: 0,
      avgFrameTime: 0,
      minFrameTime: 0,
      maxFrameTime: 0,
      drawCalls: 0,
      textureCount: 0,
      geometryCount: 0,
      heapSizeMB: 0,
      timestamp: Date.now(),
    };

    return () => {
      delete (window as any).performanceMetrics;
    };
  }, []);

  // Track frame times and update metrics every 500ms
  useFrame(() => {
    const now = performance.now();
    const frameTime = now - lastTimeRef.current;
    lastTimeRef.current = now;

    frameTimesRef.current.push(frameTime);
    if (frameTimesRef.current.length > 60) {
      frameTimesRef.current.shift();
    }

    // Update metrics every 500ms
    if (now - lastUpdateRef.current > 500) {
      const frameTimes = frameTimesRef.current;
      if (frameTimes.length > 0) {
        const avgFrameTime = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
        const fps = Math.round(1000 / avgFrameTime);
        const minFrameTime = Math.min(...frameTimes);
        const maxFrameTime = Math.max(...frameTimes);

        const metrics: PerformanceMetrics = {
          fps,
          avgFrameTime: parseFloat(avgFrameTime.toFixed(2)),
          minFrameTime: parseFloat(minFrameTime.toFixed(2)),
          maxFrameTime: parseFloat(maxFrameTime.toFixed(2)),
          drawCalls: gl.info.render.calls,
          textureCount: gl.info.memory.textures,
          geometryCount: gl.info.memory.geometries,
          heapSizeMB: (performance as any).memory
            ? parseFloat(((performance as any).memory.usedJSHeapSize / 1048576).toFixed(2))
            : 0,
          timestamp: Date.now(),
        };

        (window as any).performanceMetrics = metrics;
      }

      lastUpdateRef.current = now;
    }
  });
}
