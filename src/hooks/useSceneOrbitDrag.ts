"use client";

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";

/**
 * Furthest the camera tilts above or below the ball, in radians (~28°). At the
 * default radius of 6 that keeps it about 2.8 units up or down — inside the
 * room's floor and ceiling — while still looking far enough up or down to
 * show the spots crossing them.
 */
export const MAX_ORBIT_PITCH = 0.49;

/** Below this angular speed (radians per frame) a coasting orbit stops. */
const MIN_COAST_SPEED = 1e-4;

interface UseSceneOrbitDragOptions {
  baseYaw?: number;
  basePitch?: number;
  radius?: number;
  /** Radians of camera orbit per pixel of pointer travel. */
  sensitivity?: number;
  /**
   * Fraction of its speed a released orbit keeps each frame (at 60 fps), so a
   * flick coasts to a stop. 0 stops it dead on release.
   */
  coastDamping?: number;
  /** Set false to skip attaching the drag listeners entirely — the camera still holds its resting pose. */
  enabled?: boolean;
}

/**
 * Orbits the active camera around the ball on click-and-drag: all the way
 * round horizontally, and up or down to ±MAX_ORBIT_PITCH. Wherever the drag
 * leaves the camera, it stays, so the whole room can be explored. A flick
 * keeps the camera coasting briefly after release.
 *
 * Because the camera always `lookAt`s the origin, where the ball hangs, the
 * ball stays centred and the walls behind it change as the camera goes round.
 *
 * Listens on `gl.domElement` rather than a mesh's pointer events, so the drag
 * responds anywhere over the canvas instead of only when the gesture starts
 * on a specific object.
 */
export function useSceneOrbitDrag({
  baseYaw = Math.PI,
  basePitch = 0,
  radius = 6,
  sensitivity = 0.005,
  coastDamping = 0.92,
  enabled = true,
}: UseSceneOrbitDragOptions = {}) {
  const { camera, gl, invalidate } = useThree();
  const orbitState = useRef({ yaw: baseYaw, pitch: basePitch, radius });
  const isDragging = useRef(false);
  const lastPointer = useRef({ x: 0, y: 0, time: 0 });
  /** Orbit speed, in radians per millisecond, carried into the coast after release. */
  const velocity = useRef({ yaw: 0, pitch: 0 });

  useEffect(() => {
    if (!enabled) return;

    const canvas = gl.domElement;
    canvas.classList.add("scene-orbit-draggable");

    const clampPitch = (pitch: number) => Math.max(-MAX_ORBIT_PITCH, Math.min(MAX_ORBIT_PITCH, pitch));

    const onPointerDown = (event: PointerEvent) => {
      isDragging.current = true;
      velocity.current = { yaw: 0, pitch: 0 };
      canvas.classList.add("scene-orbit-dragging");
      lastPointer.current = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!isDragging.current) return;
      const state = orbitState.current;
      const dYaw = (event.clientX - lastPointer.current.x) * sensitivity;
      const dPitch = (event.clientY - lastPointer.current.y) * sensitivity;

      state.yaw += dYaw;
      state.pitch = clampPitch(state.pitch + dPitch);

      // Smooth the speed over recent moves, so the coast follows the flick
      // rather than whichever single event happened to come last.
      const dt = Math.max(1, event.timeStamp - lastPointer.current.time);
      velocity.current.yaw = velocity.current.yaw * 0.5 + (dYaw / dt) * 0.5;
      velocity.current.pitch = velocity.current.pitch * 0.5 + (dPitch / dt) * 0.5;

      lastPointer.current = { x: event.clientX, y: event.clientY, time: event.timeStamp };
      // With `frameloop="demand"` (reduced motion) nothing renders unless asked.
      invalidate();
    };

    const endDrag = (event: PointerEvent) => {
      if (!isDragging.current) return;
      isDragging.current = false;
      canvas.classList.remove("scene-orbit-dragging");
      // A pause before letting go means the pointer had stopped: no coast.
      if (event.timeStamp - lastPointer.current.time > 80) velocity.current = { yaw: 0, pitch: 0 };
      invalidate();
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    // A fast drag can carry the pointer past the canvas edge mid-gesture, so
    // move/up are tracked on the window — otherwise the release would go
    // unseen and isDragging would stay stuck true.
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);

    return () => {
      canvas.classList.remove("scene-orbit-draggable", "scene-orbit-dragging");
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
    };
  }, [gl, invalidate, sensitivity, enabled]);

  useFrame((_, delta) => {
    const state = orbitState.current;

    if (!isDragging.current && coastDamping > 0) {
      const v = velocity.current;
      const frameMs = delta * 1000;
      if (Math.abs(v.yaw) * frameMs > MIN_COAST_SPEED || Math.abs(v.pitch) * frameMs > MIN_COAST_SPEED) {
        state.yaw += v.yaw * frameMs;
        state.pitch = Math.max(-MAX_ORBIT_PITCH, Math.min(MAX_ORBIT_PITCH, state.pitch + v.pitch * frameMs));
        // Scale the per-frame damping by frame time, so the coast lasts as
        // long at 30 fps as at 120.
        const keep = Math.pow(coastDamping, delta * 60);
        v.yaw *= keep;
        v.pitch *= keep;
        invalidate();
      } else {
        v.yaw = 0;
        v.pitch = 0;
      }
    }

    camera.position.x = state.radius * Math.sin(state.yaw) * Math.cos(state.pitch);
    camera.position.y = state.radius * Math.sin(state.pitch);
    camera.position.z = state.radius * Math.cos(state.yaw) * Math.cos(state.pitch);
    camera.lookAt(0, 0, 0);
  });
}
