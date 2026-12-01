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

/** Closest the camera zooms to the ball's centre: close, but still with the whole ball in view. */
export const MIN_ORBIT_RADIUS = 3.5;
/** Furthest it zooms out, keeping it clear of the room's walls (the nearest is 7.5 away). */
export const MAX_ORBIT_RADIUS = 6.5;

/**
 * Fired on `window` the first time in a gesture that the user drags or zooms
 * the camera, so page chrome (the "drag to look around" hint) can respond.
 */
export const ORBIT_INTERACTION_EVENT = "disco-ball:orbit-interaction";

/** Seconds of no touching before the camera resumes its own slow orbit. */
const AUTO_RESUME_DELAY_MS = 2500;
/** Seconds (time constant) for the drift to fade in after a pause, so it never lurches into motion. */
const AUTO_FADE_IN_SECONDS = 2.5;
/** Seconds (time constant) for it to hand control back the instant someone touches the scene. */
const AUTO_FADE_OUT_SECONDS = 0.25;
/** Seconds (time constant) for the tilt to chase its wandering path: the lag is what makes it feel soft. */
const AUTO_PITCH_FOLLOW_SECONDS = 1.2;
/**
 * Resting orbit speed, radians per second. Negative is leftward — the same
 * sweep as dragging right to left across the screen. ~0.1 is one full turn a minute.
 */
const AUTO_YAW_SPEED = -0.1;

/**
 * The speed multiplier and tilt (radians) of the drifting camera at time `t`
 * seconds. Each is a few sine waves of unrelated periods laid on top of one
 * another, so the pattern never visibly repeats and the camera seems to wander
 * rather than loop. The speed never reaches zero (so it never stalls or
 * reverses) and the tilt stays well inside ±MAX_ORBIT_PITCH.
 */
function autoDrift(t: number) {
  const speed = 1 + 0.4 * Math.sin(t * 0.37 + 1.3) + 0.18 * Math.sin(t * 0.83 + 4.1);
  const pitch = 0.05 + 0.2 * Math.sin(t * 0.21) + 0.1 * Math.sin(t * 0.47 + 2.2) + 0.03 * Math.sin(t * 1.13 + 0.6);
  return { speed, pitch };
}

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
  /**
   * Let the camera drift on its own — slowly round the ball, bobbing gently up
   * and down — while nobody is dragging or zooming. It hands over the moment
   * someone does, and eases back in after a pause. Turn off for reduced motion.
   */
  autoOrbit?: boolean;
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
  autoOrbit = false,
  enabled = true,
}: UseSceneOrbitDragOptions = {}) {
  const { camera, gl, invalidate } = useThree();
  const orbitState = useRef({ yaw: baseYaw, pitch: basePitch, radius });
  const targetRadius = useRef(radius);
  const isDragging = useRef(false);
  const lastPointer = useRef({ x: 0, y: 0, time: 0 });
  /** Orbit speed, in radians per millisecond, carried into the coast after release. */
  const velocity = useRef({ yaw: 0, pitch: 0 });
  /** How many pointers are down on the canvas right now. */
  const pointersDown = useRef(0);
  /** When the scene was last touched, for `performance.now()`. */
  const lastTouched = useRef(performance.now());
  /** 0 while someone is steering, easing to 1 as the camera drifts on its own. */
  const autoWeight = useRef(0);
  /** The drift's own clock, so it carries on smoothly through pauses. */
  const autoTime = useRef(0);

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
      pointersDown.current = pointers.size;
      lastTouched.current = performance.now();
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
      lastTouched.current = performance.now();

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
      pointersDown.current = pointers.size;
      lastTouched.current = performance.now();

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
      lastTouched.current = performance.now();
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

    if (autoOrbit) {
      const v = velocity.current;
      const coasting = Math.abs(v.yaw) > 1e-6 || Math.abs(v.pitch) > 1e-6;
      const idle = pointersDown.current === 0 && !coasting && performance.now() - lastTouched.current > AUTO_RESUME_DELAY_MS;
      const fade = idle ? AUTO_FADE_IN_SECONDS : AUTO_FADE_OUT_SECONDS;
      autoWeight.current += ((idle ? 1 : 0) - autoWeight.current) * (1 - Math.exp(-delta / fade));

      if (autoWeight.current > 1e-3) {
        // A tab coming back from the background reports a huge delta: don't let it leap.
        const dt = Math.min(delta, 0.1);
        autoTime.current += dt;
        const drift = autoDrift(autoTime.current);
        const weight = autoWeight.current;
        state.yaw += AUTO_YAW_SPEED * drift.speed * weight * dt;
        // Chase the wandering tilt from wherever the camera is, so a pitch the
        // user left behind eases into the path rather than snapping to it.
        state.pitch += (drift.pitch - state.pitch) * weight * (1 - Math.exp(-dt / AUTO_PITCH_FOLLOW_SECONDS));
        invalidate();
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
