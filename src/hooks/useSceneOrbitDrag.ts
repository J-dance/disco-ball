"use client";

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";

/** Peak camera orbit offset from the resting yaw/pitch, in radians (~10°). */
export const SCENE_ROTATION_LIMIT = Math.PI / 18;

interface UseSceneOrbitDragOptions {
  baseYaw?: number;
  basePitch?: number;
  radius?: number;
  /** Radians of camera orbit per pixel of pointer travel. */
  sensitivity?: number;
  /** Per-frame ease-back factor applied once spring-back starts — larger settles faster. */
  springBackRate?: number;
  /** Milliseconds to hold the released tilt before easing back to rest. */
  springBackDelay?: number;
  /** Set false to skip attaching the drag listeners entirely — the camera still holds its resting pose. */
  enabled?: boolean;
}

/**
 * Orbits the active camera around the origin on click-and-drag, clamped to
 * ±SCENE_ROTATION_LIMIT from its resting yaw/pitch. After the pointer is
 * released, the tilt holds for `springBackDelay` ms before easing to rest.
 *
 * Because the camera always `lookAt`s the origin, this reads as the whole
 * scene rotating in place about its center — nothing in the scene graph
 * itself needs to move.
 *
 * Listens on `gl.domElement` rather than a mesh's pointer events, so the drag
 * responds anywhere over the canvas instead of only when the gesture starts
 * on a specific object.
 */
export function useSceneOrbitDrag({
  baseYaw = Math.PI,
  basePitch = 0,
  radius = 6,
  sensitivity = 0.004,
  springBackRate = 0.08,
  springBackDelay = 400,
  enabled = true,
}: UseSceneOrbitDragOptions = {}) {
  const { camera, gl } = useThree();
  const orbitState = useRef({ yaw: baseYaw, pitch: basePitch, radius });
  const isDragging = useRef(false);
  const lastPointer = useRef({ x: 0, y: 0 });
  /** Timestamp (ms) of the last pointer release — null while dragging or before the first drag. */
  const releasedAt = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) return;

    const canvas = gl.domElement;
    canvas.classList.add("scene-orbit-draggable");

    const onPointerDown = (event: PointerEvent) => {
      isDragging.current = true;
      canvas.classList.add("scene-orbit-dragging");
      lastPointer.current = { x: event.clientX, y: event.clientY };
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!isDragging.current) return;
      const dx = event.clientX - lastPointer.current.x;
      const dy = event.clientY - lastPointer.current.y;
      const state = orbitState.current;

      state.yaw = Math.max(
        baseYaw - SCENE_ROTATION_LIMIT,
        Math.min(baseYaw + SCENE_ROTATION_LIMIT, state.yaw + dx * sensitivity),
      );
      state.pitch = Math.max(
        basePitch - SCENE_ROTATION_LIMIT,
        Math.min(basePitch + SCENE_ROTATION_LIMIT, state.pitch + dy * sensitivity),
      );

      lastPointer.current = { x: event.clientX, y: event.clientY };
    };

    const endDrag = () => {
      isDragging.current = false;
      canvas.classList.remove("scene-orbit-dragging");
      releasedAt.current = performance.now();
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
  }, [gl, baseYaw, basePitch, sensitivity, enabled]);

  useFrame(() => {
    const state = orbitState.current;

    const heldLongEnough = releasedAt.current !== null && performance.now() - releasedAt.current >= springBackDelay;
    if (!isDragging.current && heldLongEnough) {
      state.yaw += (baseYaw - state.yaw) * springBackRate;
      state.pitch += (basePitch - state.pitch) * springBackRate;
    }

    camera.position.x = state.radius * Math.sin(state.yaw) * Math.cos(state.pitch);
    camera.position.y = state.radius * Math.sin(state.pitch);
    camera.position.z = state.radius * Math.cos(state.yaw) * Math.cos(state.pitch);
    camera.lookAt(0, 0, 0);
  });
}
