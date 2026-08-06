"use client";

import { useEffect, useRef } from "react";
import type { ThreeEvent } from "@react-three/fiber";
import type { Group } from "three";

interface UseDragRotateOptions {
  /** Radians of rotation applied per pixel of pointer travel. */
  sensitivity?: number;
  /**
   * When set, vertical drags also tilt the group on X, clamped to ±this many
   * radians. Omit to lock the group to horizontal (Y-axis) spin only.
   */
  maxTilt?: number;
}

/**
 * Click-and-drag rotation for an R3F `<group>`.
 *
 * Rotation is written straight to the Three.js object rather than React state:
 * a drag fires many events per second, and re-rendering the tree on each one
 * would stall the frame loop.
 *
 * Callers should skip their own `useFrame` auto-rotation while `isDragging` is
 * true, so the two don't fight over the same rotation value.
 */
export function useDragRotate({ sensitivity = 0.004, maxTilt }: UseDragRotateOptions = {}) {
  const groupRef = useRef<Group>(null);
  const isDragging = useRef(false);
  const lastPointer = useRef({ x: 0, y: 0 });

  // A pointer released outside the canvas never fires `onPointerUp` on the mesh,
  // which would leave the drag flag stuck on and permanently freeze the
  // auto-rotation. Listening on the window guarantees we see every release.
  useEffect(() => {
    const endDrag = () => {
      isDragging.current = false;
    };
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    return () => {
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
    };
  }, []);

  const onPointerDown = (event: ThreeEvent<PointerEvent>) => {
    isDragging.current = true;
    lastPointer.current = { x: event.clientX, y: event.clientY };
  };

  const onPointerMove = (event: ThreeEvent<PointerEvent>) => {
    const group = groupRef.current;
    if (!isDragging.current || !group) return;

    group.rotation.y += (event.clientX - lastPointer.current.x) * sensitivity;

    if (maxTilt !== undefined) {
      const nextTilt = group.rotation.x + (event.clientY - lastPointer.current.y) * sensitivity;
      group.rotation.x = Math.max(-maxTilt, Math.min(maxTilt, nextTilt));
    }

    lastPointer.current = { x: event.clientX, y: event.clientY };
  };

  return {
    groupRef,
    /** Read inside `useFrame` to pause auto-rotation mid-drag. */
    isDragging,
    /** Spread onto the `<group>` that should respond to dragging. */
    dragHandlers: { onPointerDown, onPointerMove },
  };
}
