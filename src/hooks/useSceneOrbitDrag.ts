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

/** Closest the camera zooms to the ball's centre: near enough to see single tiles. */
export const MIN_ORBIT_RADIUS = 2;
/** Furthest it zooms out, keeping it clear of the room's walls (the nearest is 7.5 away). */
export const MAX_ORBIT_RADIUS = 6.5;

/**
 * Fired on `window` the first time in a gesture that the user drags or zooms
 * the camera, so page chrome (the "drag to look around" hint) can respond.
 */
export const ORBIT_INTERACTION_EVENT = "disco-ball:orbit-interaction";

/** Below this angular speed (radians per frame) a coasting orbit stops. */
const MIN_COAST_SPEED = 1e-4;
/** Seconds (time constant) for the camera to ease to a new zoom distance. */
const ZOOM_EASE_SECONDS = 0.12;
/** Zoom per pixel of wheel travel. Pinch-to-zoom on a trackpad arrives as a ctrl+wheel, in much smaller steps. */
const WHEEL_ZOOM_RATE = 0.0015;
const TRACKPAD_PINCH_ZOOM_RATE = 0.01;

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

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * Orbits the active camera around the ball on click-and-drag: all the way
 * round horizontally, and up or down to ±MAX_ORBIT_PITCH. Wherever the drag
 * leaves the camera, it stays, so the whole room can be explored. A flick
 * keeps the camera coasting briefly after release. The wheel, a trackpad
 * pinch, or a two-finger pinch on touch zooms in and out.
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
  const targetRadius = useRef(radius);
  const isDragging = useRef(false);
  const lastPointer = useRef({ x: 0, y: 0, time: 0 });
  /** Orbit speed, in radians per millisecond, carried into the coast after release. */
  const velocity = useRef({ yaw: 0, pitch: 0 });

  useEffect(() => {
    if (!enabled) return;

    const canvas = gl.domElement;
    canvas.classList.add("scene-orbit-draggable");

    /** Every pointer down on the canvas, by id, so two fingers can pinch. */
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch: { distance: number; radius: number } | null = null;
    let announced = false;

    const announce = () => {
      if (announced) return;
      announced = true;
      window.dispatchEvent(new Event(ORBIT_INTERACTION_EVENT));
    };

    const pinchDistance = () => {
      const [a, b] = [...pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };

    const startSingleDrag = (x: number, y: number, time: number) => {
      isDragging.current = true;
      velocity.current = { yaw: 0, pitch: 0 };
      canvas.classList.add("scene-orbit-dragging");
      lastPointer.current = { x, y, time };
    };

    const onPointerDown = (event: PointerEvent) => {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      announced = false;
      if (pointers.size === 1) {
        startSingleDrag(event.clientX, event.clientY, event.timeStamp);
      } else if (pointers.size === 2) {
        // A second finger turns the drag into a pinch.
        isDragging.current = false;
        velocity.current = { yaw: 0, pitch: 0 };
        pinch = { distance: Math.max(1, pinchDistance()), radius: targetRadius.current };
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      const pointer = pointers.get(event.pointerId);
      if (!pointer) return;
      pointer.x = event.clientX;
      pointer.y = event.clientY;

      if (pinch && pointers.size >= 2) {
        targetRadius.current = clamp(
          (pinch.radius * pinch.distance) / Math.max(1, pinchDistance()),
          MIN_ORBIT_RADIUS,
          MAX_ORBIT_RADIUS,
        );
        announce();
        invalidate();
        return;
      }
      if (!isDragging.current) return;

      const state = orbitState.current;
      const dYaw = (event.clientX - lastPointer.current.x) * sensitivity;
      const dPitch = (event.clientY - lastPointer.current.y) * sensitivity;

      state.yaw += dYaw;
      state.pitch = clamp(state.pitch + dPitch, -MAX_ORBIT_PITCH, MAX_ORBIT_PITCH);

      // Smooth the speed over recent moves, so the coast follows the flick
      // rather than whichever single event happened to come last.
      const dt = Math.max(1, event.timeStamp - lastPointer.current.time);
      velocity.current.yaw = velocity.current.yaw * 0.5 + (dYaw / dt) * 0.5;
      velocity.current.pitch = velocity.current.pitch * 0.5 + (dPitch / dt) * 0.5;

      lastPointer.current = { x: event.clientX, y: event.clientY, time: event.timeStamp };
      if (dYaw !== 0 || dPitch !== 0) announce();
      // With `frameloop="demand"` (reduced motion) nothing renders unless asked.
      invalidate();
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;

      if (pointers.size === 1 && pinch) {
        // One finger lifted from a pinch: carry on dragging with the other,
        // from where it is now, so the view doesn't jump.
        pinch = null;
        const [rest] = pointers.values();
        startSingleDrag(rest.x, rest.y, event.timeStamp);
        velocity.current = { yaw: 0, pitch: 0 };
        return;
      }
      if (pointers.size > 0) return;

      pinch = null;
      if (!isDragging.current) return;
      isDragging.current = false;
      canvas.classList.remove("scene-orbit-dragging");
      // A pause before letting go means the pointer had stopped: no coast.
      if (event.timeStamp - lastPointer.current.time > 80) velocity.current = { yaw: 0, pitch: 0 };
      invalidate();
    };

    const onWheel = (event: WheelEvent) => {
      // Also stops a trackpad pinch from zooming the whole page.
      event.preventDefault();
      // Line- and page-based wheels report far smaller numbers than pixel ones.
      const pixels = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
      const rate = event.ctrlKey ? TRACKPAD_PINCH_ZOOM_RATE : WHEEL_ZOOM_RATE;
      targetRadius.current = clamp(targetRadius.current * Math.exp(pixels * rate), MIN_ORBIT_RADIUS, MAX_ORBIT_RADIUS);
      window.dispatchEvent(new Event(ORBIT_INTERACTION_EVENT));
      invalidate();
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    // A fast drag can carry the pointer past the canvas edge mid-gesture, so
    // move/up are tracked on the window — otherwise the release would go
    // unseen and the drag would stay stuck on.
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);

    return () => {
      canvas.classList.remove("scene-orbit-draggable", "scene-orbit-dragging");
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [gl, invalidate, sensitivity, enabled]);

  useFrame((_, delta) => {
    const state = orbitState.current;

    if (!isDragging.current && coastDamping > 0) {
      const v = velocity.current;
      const frameMs = delta * 1000;
      if (Math.abs(v.yaw) * frameMs > MIN_COAST_SPEED || Math.abs(v.pitch) * frameMs > MIN_COAST_SPEED) {
        state.yaw += v.yaw * frameMs;
        state.pitch = clamp(state.pitch + v.pitch * frameMs, -MAX_ORBIT_PITCH, MAX_ORBIT_PITCH);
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

    // Ease toward the zoom distance, so wheel clicks glide rather than jump.
    const zoomGap = targetRadius.current - state.radius;
    if (Math.abs(zoomGap) > 1e-4) {
      state.radius += zoomGap * (1 - Math.exp(-delta / ZOOM_EASE_SECONDS));
      invalidate();
    } else {
      state.radius = targetRadius.current;
    }

    camera.position.x = state.radius * Math.sin(state.yaw) * Math.cos(state.pitch);
    camera.position.y = state.radius * Math.sin(state.pitch);
    camera.position.z = state.radius * Math.cos(state.yaw) * Math.cos(state.pitch);
    camera.lookAt(0, 0, 0);
  });
}
