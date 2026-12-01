"use client";

import { useThree, useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import { AdditiveBlending, type Mesh, type ShaderMaterial } from "three";
import { createConcaveRectGeometry } from "@/lib/concaveRectGeometry";
import { BALL_RADIUS_MAX, BALL_RADIUS_MIN } from "@/lib/discoBall";
import { lerp, sceneScaleFactor } from "@/lib/responsiveScale";

/** Distance from the camera's default orbit position to the wall, in scene units — matches the old partial-sphere's radius so the backdrop sits where it used to. */
const WALL_DISTANCE_FROM_CAMERA = 8;
/** Must match the `camera` fov prop on SceneCanvas — the wall's fill size is derived from it. */
const CAMERA_FOV_DEGREES = 42;
/**
 * Extra size beyond an exact viewport fit, so normal zoom/pan doesn't reveal an edge.
 * Increased from ~1.3 to 1.8 because the calculated wall size (based on FOV and distance)
 * has a small margin of error — the viewport math assumes perfect camera alignment, but
 * the camera orbits dynamically and aspect ratio calculations vary slightly. 1.8 ensures
 * the sparkle pattern covers the entire visible area with safety margin.
 */
const WALL_OVERSCAN = 1.8;
/**
 * Bowl curvature as a fraction of the wall's height.
 * Defines how deep the concave wall curves inward (toward the camera).
 *
 * How adjusting affects the visual:
 * - Higher values (e.g., 1.0–1.2) = deeper bowl, more pronounced inward curve
 *   Creates a more immersive, surrounding effect; the wall wraps around more.
 * - Lower values (e.g., 0.4–0.6) = shallower bowl, flatter backdrop
 *   Feels more like a flat screen; less enveloping spatial sensation.
 * - Value of 0 = completely flat plane (no curvature at all)
 *
 * Current value 0.8 balances depth perception with not being too extreme.
 * Adjust based on how immersive you want the glow wall to feel around the disco ball.
 */
const WALL_DEPTH_RATIO = 0.5;

/** Horizontal span (in shader UV-space units) that circle X positions are seeded into and scrolled/wrapped across. */
const CIRCLE_FIELD_WIDTH = 2.4;
/** Vertical span (in shader UV-space units) that circle Y positions are seeded into. */
const CIRCLE_FIELD_HEIGHT = 0.8;
/** Amplitude of each circle's horizontal bobbing motion, before its per-circle `motionVariation` multiplier. */
const BOB_AMPLITUDE_X = 0.05;
/** Amplitude of each circle's vertical bobbing motion, before its per-circle `motionVariation` multiplier. */
const BOB_AMPLITUDE_Y = 0.012;
/**
 * Fraction of a grid cell's remaining half-size (after reserving room for the circle's max
 * radius and max bob amplitude) that grid-layout jitter is allowed to use. Keeping this below
 * 1.0 leaves a safety margin so a circle can never drift into a neighboring cell.
 */
const GRID_JITTER_FRACTION = 0.65;
/** Extra flat margin (UV units) subtracted from a grid cell's available space, on top of radius and bob amplitude. */
const GRID_CELL_MARGIN = 0.002;
/**
 * How many candidate positions a "poisson" layout tries per circle before giving up and
 * accepting the closest miss. At denser layers (more circles per unit area, e.g. LAYER1) a
 * small handful of circles may still land slightly under the target spacing even at this cap —
 * the miss is small relative to circle radius and gets hidden by the soft glow blending.
 */
const POISSON_MAX_ATTEMPTS = 100;
/** Extra flat margin (UV units) added on top of the radius/bob-based minimum spacing in a "poisson" layout. */
const POISSON_DISTANCE_MARGIN = 0.002;
/**
 * How much extra spacing, beyond the hard no-overlap floor, a "poisson" layout's per-circle
 * target can randomly demand — e.g. 0.35 means a circle's target ranges from 1x to 1.35x the
 * floor. Without this, nearly every circle settles for the first candidate that just barely
 * clears the floor, which in a dense field produces suspiciously uniform spacing (classic
 * blue-noise regularity). Randomizing the target per circle mixes in tighter and looser gaps
 * for a more organic look, while never lowering the floor itself.
 */
const POISSON_SPACING_JITTER = 0.35;

interface GlowLayerConfig {
  /**
   * Total number of glow circles rendered in this layer.
   * More circles = denser pattern, but costs more per-frame GPU computation.
   * Visually denser, more active-looking glow.
   */
  circleCount: number;

  /**
   * Scales how fast circles scroll horizontally as the disco ball rotates.
   * The scroll position is `-uRotation * speedMultiplier + baseX[i]`.
   * Higher = faster horizontal drift tied to ball rotation.
   * Visual effect: creates parallax illusion; layer scrolls quicker across the backdrop.
   * Typical range: 0.5–0.8. Over 1.0 scrolls almost as fast as the ball itself.
   */
  speedMultiplier: number;

  /**
   * Base glow circle radius (in normalized UV space, 0–1 range).
   * Applied to all circles; then multiplied by individual `sizeVariation` per circle.
   * Directly controls the "sparkle size" — larger = bigger glowing orbs.
   * Typical: 0.005–0.01. Values around 0.006 feel like distant twinkling lights.
   */
  baseRadius: number;

  /**
   * [min, max] multiplier range for each circle's radius (relative to baseRadius).
   * E.g., [0.6, 1.0] means circles vary from 60% to 100% of baseRadius.
   * Creates size variety so the glow doesn't look monotonous — some sparkles are dimmer/smaller.
   * Wider range = more visual variation and visual interest in the pattern.
   */
  sizeVariationRange: [number, number];

  /**
   * [min, max] opacity/brightness range for each circle (0.0 = invisible, 1.0 = full brightness).
   * E.g., [0.25, 0.65] means circles vary from 25% to 65% opacity.
   * Visual effect: some sparkles are dim, some are bright, creating depth and twinkling effect.
   * Higher ranges create more dramatic brightness contrast and visual pop.
   */
  opacityRange: [number, number];

  /**
   * [min, max] amplitude range for per-circle time-based deviation (bobbing motion).
   * Each circle has `motionVariation[i]` sampled from this range, then multiplied into:
   *   - Horizontal bob: sin(uTime * 0.8 + i * 0.5) * 0.05 * motionVariation[i]
   *   - Vertical bob: cos(uTime * 0.6 + i * 0.7) * 0.012 * motionVariation[i]
   * [0.1, 1.0] means circles vary from 10% to 100% of the bobbing amplitude.
   * Visual effect: creates organic, subtle floating motion independent of scroll.
   * Lower values (e.g., [0.1, 0.3]) = gentle breathing; higher = more jittery movement.
   */
  motionVariationRange: [number, number];

  /**
   * [scaleX, scaleY] multipliers for the seeded hash that generates each circle's properties.
   * Per-circle seed is: `i * seedScale[0] + seedOffset[0]` and `i * seedScale[1] + seedOffset[1]`.
   * Different seedScale per layer ensures the two layers have distinct, non-overlapping patterns.
   * Distinct per layer so the two layers don't share a pattern and stack coherently.
   * Typical range: 0.1–0.4. Higher scale = more variation between consecutive circles.
   */
  seedScale: [number, number];

  /**
   * [offsetX, offsetY] base offset for the circle seeding.
   * Ensures Layer 1 and Layer 2 generate entirely different circle distributions.
   * E.g., LAYER1 uses seedOffset [0, 0], LAYER2 uses [100, 100] so they don't collide.
   * Distinct per layer ensures the two layers don't share a pattern.
   */
  seedOffset: [number, number];

  /**
   * How initial circle positions are placed within the field:
   * - "random": each circle's position is an independent seeded-random point (the original
   *   behavior). Circles can cluster or overlap — that irregularity reads as organic twinkle.
   * - "grid": circles are assigned to cells of a jittered grid sized so no two circles can
   *   ever overlap, even accounting for radius and bobbing motion. Reads as more uniform/even,
   *   but the underlying cell structure can look organized/gridded at a glance.
   * - "poisson": each circle's position is seeded-random, but rejected and retried if it lands
   *   too close to an already-placed circle (accounting for radius and bobbing motion). Reads
   *   as organic, evenly-spaced scatter (blue noise) without the grid's structured look.
   */
  layout: "random" | "grid" | "poisson";
}

/**
 * LAYER 1: Background, dimmer glow layer
 * This layer scrolls slower (speedMultiplier 0.5) to create depth.
 * Circles are smaller on average (0.6–1.0 size range) and dimmer (0.25–0.65 opacity).
 * Visual effect: distant, twinkling background lights that feel far away.
 * Creates a sense of layered depth — these sparkles appear behind the foreground glow.
 */
const LAYER1: GlowLayerConfig = {
  circleCount: 98,
  speedMultiplier: 0.4, // Slower scroll = feels more distant
  baseRadius: 0.007,
  sizeVariationRange: [0.8, 1.0], // Smaller overall, dim range
  opacityRange: [0.25, 0.65], // Dimmer, more subdued — background effect
  motionVariationRange: [0.1, 1.0],
  seedScale: [0.1, 0.3],
  seedOffset: [0, 0],
  layout: "poisson",
};

/**
 * LAYER 2: Foreground, brighter glow layer
 * This layer scrolls faster (speedMultiplier 0.68) to create parallax effect.
 * Circles are larger (0.6–1.2 size range) and much brighter (0.7–1.0 opacity).
 * Visual effect: prominent, vibrant foreground sparkles that pop visually.
 * Creates the "hero" glow effect — these are the stars you notice first.
 * The combination of LAYER1 + LAYER2 with different speeds creates parallax depth cues.
 */
const LAYER2: GlowLayerConfig = {
  circleCount: 82, // Fewer circles than LAYER1 but brighter = more impactful
  speedMultiplier: 0.5, // Faster scroll than LAYER1 = parallax illusion
  baseRadius: 0.008, // Same base as LAYER1, but size/opacity variation makes it appear closer
  sizeVariationRange: [0.9, 1.1], // Slightly larger range, less constrained
  opacityRange: [0.7, 0.85], // Brighter, more opaque — foreground effect
  motionVariationRange: [0.1, 1.0],
  seedScale: [0.15, 0.35], // Different seed scale than LAYER1 to avoid pattern overlap
  seedOffset: [100, 100], // Offset prevents circles from stacking atop LAYER1
  layout: "poisson",
};

/**
 * LAYER 3: Uniform glow layer, for experimenting with a flatter, more even look.
 * Size, opacity, and motion ranges are all pinned to tight bands so circles read as
 * near-identical instead of varied — the opposite intent of LAYER1/LAYER2's twinkle-field look.
 * circleCount is deliberately LAYER1 + LAYER2 combined, so this layer alone matches the
 * density of the other two stacked together.
 */
const LAYER3: GlowLayerConfig = {
  circleCount: LAYER1.circleCount + LAYER2.circleCount,
  speedMultiplier: 0.45,
  baseRadius: 0.0085,
  sizeVariationRange: [0.98, 1.02], // Nearly no size variation — circles read as equal-sized
  opacityRange: [0.55, 0.6], // Narrow band — uniform brightness, no dim/bright outliers
  motionVariationRange: [0.48, 0.52], // Very narrow band — bobbing amplitude (and thus apparent speed) barely differs between circles
  seedScale: [0.12, 0.32], // Distinct from LAYER1/LAYER2 to avoid pattern overlap
  seedOffset: [200, 200],
  layout: "poisson", // Rejection-sampled scatter guarantees circles never overlap, without the grid's structured look
};

/** Matches the GLSL `random()` this shader used to run per-pixel — now run once per circle, on the CPU, instead. */
function pseudoRandom(x: number, y: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Picks rows/cols for a jittered grid that holds `circleCount` cells across a field of the
 * given aspect ratio, keeping individual cells as close to square as the field allows.
 */
function computeGridDimensions(circleCount: number, fieldWidth: number, fieldHeight: number): { rows: number; cols: number } {
  const fieldAspect = fieldWidth / fieldHeight;
  const rows = Math.max(1, Math.round(Math.sqrt(circleCount / fieldAspect)));
  const cols = Math.max(1, Math.ceil(circleCount / rows));
  return { rows, cols };
}

interface LayerStatics {
  randY: Float32Array;
  baseX: Float32Array;
  motionVariation: Float32Array;
  /** Packed [radius0, opacity0, radius1, opacity1, ...] — neither changes over time, so this uploads to the GPU once. */
  radiusOpacity: Float32Array;
  /** Time-based twinkle pulse for each circle, updated every frame. */
  twinklePulse: Float32Array;
}

/**
 * Every value here used to be recomputed from scratch on every pixel, for
 * every circle, every frame — five `random()` calls (each a `sin` + `fract`)
 * that don't actually depend on pixel position, only on the circle's index.
 * Computing them once here and uploading the result as uniforms turns a
 * per-pixel cost into a per-circle one.
 *
 * This function bakes the config's size/opacity/motion ranges into per-circle
 * deterministic values. All variation comes from seeding `pseudoRandom()` with
 * different offsets; the same seedScale and seedOffset always produce the same pattern.
 */
function createLayerStatics(config: GlowLayerConfig): LayerStatics {
  const { circleCount, baseRadius, sizeVariationRange, opacityRange, motionVariationRange, seedScale, seedOffset, layout } = config;
  const [sizeMin, sizeMax] = sizeVariationRange;
  const [opacityMin, opacityMax] = opacityRange;
  const [motionMin, motionMax] = motionVariationRange;

  // Each circle gets a stable Y position distributed vertically
  const randY = new Float32Array(circleCount);
  // Each circle gets a stable X position for its horizontal scroll start
  const baseX = new Float32Array(circleCount);
  // Each circle gets a unique motion amplitude; some bob more, some less
  const motionVariation = new Float32Array(circleCount);
  // Packed array: [radius0, opacity0, radius1, opacity1, ...]
  // Neither radius nor opacity changes after init, so this data never updates
  const radiusOpacity = new Float32Array(circleCount * 2);
  // Time-based twinkle pulse: updated every frame to create brightness oscillation
  const twinklePulse = new Float32Array(circleCount);

  // Grid layout: precompute cell dimensions and the max jitter that still guarantees
  // a circle (accounting for its largest possible radius and bob amplitude) stays inside
  // its own cell, so circles from adjacent cells can never touch.
  const grid =
    layout === "grid"
      ? (() => {
          const { rows, cols } = computeGridDimensions(circleCount, CIRCLE_FIELD_WIDTH, CIRCLE_FIELD_HEIGHT);
          const cellWidth = CIRCLE_FIELD_WIDTH / cols;
          const cellHeight = CIRCLE_FIELD_HEIGHT / rows;
          const maxRadius = baseRadius * sizeMax;
          const maxJitterX = Math.max(0, cellWidth / 2 - maxRadius - BOB_AMPLITUDE_X * motionMax - GRID_CELL_MARGIN) * GRID_JITTER_FRACTION;
          const maxJitterY = Math.max(0, cellHeight / 2 - maxRadius - BOB_AMPLITUDE_Y * motionMax - GRID_CELL_MARGIN) * GRID_JITTER_FRACTION;
          return { rows, cols, cellWidth, cellHeight, maxJitterX, maxJitterY };
        })()
      : null;

  // Poisson (rejection-sampled) layout: two circles must never be able to close the gap between
  // their centers to less than the sum of their max radii plus how far bobbing could move each
  // of them toward the other. Using a single scalar for the whole layer is safe here because
  // radius/motion variation is tight — every circle's worst case is close to every other's.
  const minPoissonDistance =
    layout === "poisson"
      ? 2 * (baseRadius * sizeMax + Math.hypot(BOB_AMPLITUDE_X, BOB_AMPLITUDE_Y) * motionMax) + POISSON_DISTANCE_MARGIN
      : 0;

  for (let i = 0; i < circleCount; i++) {
    // Create a unique seed pair for this circle, derived from its index
    // seedScale controls spacing between circle seeds; seedOffset offsets the whole range
    const seedX = i * seedScale[0] + seedOffset[0];
    const seedY = i * seedScale[1] + seedOffset[1];

    if (grid) {
      // Assign this circle to the next cell in reading order, then jitter within it —
      // jitter is bounded (see maxJitterX/Y above) so it can never cross into a neighboring cell.
      const col = i % grid.cols;
      const row = Math.floor(i / grid.cols);
      const cellCenterX = -CIRCLE_FIELD_WIDTH / 2 + grid.cellWidth * (col + 0.5);
      const cellCenterY = -CIRCLE_FIELD_HEIGHT / 2 + grid.cellHeight * (row + 0.5);
      randY[i] = cellCenterY + (pseudoRandom(seedX + 0.5, seedY + 0.5) * 2 - 1) * grid.maxJitterY;
      baseX[i] = cellCenterX + (pseudoRandom(seedX + 2.5, seedY + 2.5) * 2 - 1) * grid.maxJitterX;
    } else if (layout === "poisson") {
      // Each circle gets its own target spacing, randomized between 1x and (1 + POISSON_SPACING_JITTER)x
      // the hard no-overlap floor. This is always >= the floor, so it never weakens the overlap
      // guarantee — it only makes some circles hold out for extra room (bigger gaps) and others
      // settle immediately (tighter gaps), instead of every circle converging on the same spacing.
      const spacingRand = pseudoRandom(seedX + 8.5, seedY + 8.5);
      const targetDistance = minPoissonDistance * (1 + spacingRand * POISSON_SPACING_JITTER);

      // Try candidate positions, each seeded independently by attempt index, until one clears
      // targetDistance from every already-placed circle (indices 0..i-1) — or give up after
      // POISSON_MAX_ATTEMPTS and keep the best (least-overlapping) candidate seen, so the loop
      // always terminates even if the field is nearly full.
      let bestX = 0;
      let bestY = 0;
      let bestMinDistSq = -1;
      for (let attempt = 0; attempt < POISSON_MAX_ATTEMPTS; attempt++) {
        const attemptSeedX = seedX + attempt * 13.7;
        const attemptSeedY = seedY + attempt * 13.7;
        const candidateY = pseudoRandom(attemptSeedX + 0.5, attemptSeedY + 0.5) * CIRCLE_FIELD_HEIGHT - CIRCLE_FIELD_HEIGHT / 2;
        const candidateX = pseudoRandom(attemptSeedX + 2.5, attemptSeedY + 2.5) * CIRCLE_FIELD_WIDTH - CIRCLE_FIELD_WIDTH / 2;

        let nearestDistSq = Infinity;
        for (let j = 0; j < i; j++) {
          const dx = candidateX - baseX[j];
          const dy = candidateY - randY[j];
          const distSq = dx * dx + dy * dy;
          if (distSq < nearestDistSq) nearestDistSq = distSq;
        }

        if (nearestDistSq > bestMinDistSq) {
          bestMinDistSq = nearestDistSq;
          bestX = candidateX;
          bestY = candidateY;
        }
        if (nearestDistSq >= targetDistance * targetDistance) break;
      }
      baseX[i] = bestX;
      randY[i] = bestY;
    } else {
      // randY: vertical position, ranges [-CIRCLE_FIELD_HEIGHT/2, CIRCLE_FIELD_HEIGHT/2] to cover the wall vertically
      // Visual effect: distributes circles up and down the backdrop
      randY[i] = pseudoRandom(seedX + 0.5, seedY + 0.5) * CIRCLE_FIELD_HEIGHT - CIRCLE_FIELD_HEIGHT / 2;

      // baseX: starting X position before scroll animation
      // Ranges [-CIRCLE_FIELD_WIDTH/2, CIRCLE_FIELD_WIDTH/2] to create a scrolling window that wraps
      // Visual effect: determines where each circle appears before it scrolls
      baseX[i] = pseudoRandom(seedX + 2.5, seedY + 2.5) * CIRCLE_FIELD_WIDTH - CIRCLE_FIELD_WIDTH / 2;
    }

    // motionVariation: amplitude multiplier for this circle's bobbing motion
    // sampled from motionVariationRange (e.g., [0.1, 1.0])
    // Visual effect: makes some circles float gently, others jitter more
    motionVariation[i] = pseudoRandom(seedX + 5.5, seedY + 5.5) * (motionMax - motionMin) + motionMin;

    // sizeVariation: multiplier applied to baseRadius for this specific circle
    // sampled from sizeVariationRange (e.g., [0.6, 1.0] for LAYER1, [0.6, 1.2] for LAYER2)
    // Visual effect: creates size variety; smaller sparkles feel more distant
    const sizeVariation = pseudoRandom(seedX + 3.5, seedY + 3.5) * (sizeMax - sizeMin) + sizeMin;
    radiusOpacity[i * 2] = baseRadius * sizeVariation;

    // Opacity: individual brightness for this circle
    // sampled from opacityRange (e.g., [0.25, 0.65] for LAYER1, [0.7, 1.0] for LAYER2)
    // Visual effect: dimmer circles appear more distant; brighter circles pop
    radiusOpacity[i * 2 + 1] = pseudoRandom(seedX + 4.5, seedY + 4.5) * (opacityMax - opacityMin) + opacityMin;

    // Initialize twinkle pulse (will be updated each frame)
    twinklePulse[i] = 0;
  }

  return { randY, baseX, motionVariation, radiusOpacity, twinklePulse };
}

/**
 * The one part of each circle's position that's genuinely animated every frame.
 * Updates `centers` in place so the same Float32Array can be reused as the uniform value.
 *
 * Visual effect breakdown:
 * - Horizontal scroll: tied to uRotation * speedMultiplier + baseX, wrapped to [-1.2, 1.2]
 *   Different speedMultiplier per layer creates parallax (depth illusion).
 * - Vertical bob: a soft cos/sin bobbing motion independent of scroll speed.
 *   Creates organic "floating" effect on top of the scroll animation.
 * - Each circle's bobbing is modulated by its motionVariation, so some bob more than others.
 */
function updateLayerCenters(
  centers: Float32Array,
  statics: LayerStatics,
  config: GlowLayerConfig,
  uRotation: number,
  uTime: number,
) {
  const { circleCount, speedMultiplier } = config;
  const { randY, baseX, motionVariation, twinklePulse } = statics;

  for (let i = 0; i < circleCount; i++) {
    // Horizontal scroll tied to ball rotation (uRotation) with layer-specific speed
    // speedMultiplier controls parallax: lower values scroll slower (feel more distant),
    // higher values scroll faster (feel closer). LAYER1 is 0.5, LAYER2 is 0.68.
    const raw = -uRotation * speedMultiplier + baseX[i];
    // Wrap the position to [-CIRCLE_FIELD_WIDTH/2, CIRCLE_FIELD_WIDTH/2] so circles loop seamlessly as they scroll
    const offset = raw - CIRCLE_FIELD_WIDTH * Math.floor(raw / CIRCLE_FIELD_WIDTH) - CIRCLE_FIELD_WIDTH / 2;

    // Horizontal bobbing: gentle, slow side-to-side floating
    // sin(uTime * 0.8 + i * 0.5) creates unique phase per circle so they don't all bob in sync
    // BOB_AMPLITUDE_X is the amplitude; motionVariation[i] scales it (some circles bob less)
    // Visual effect: organic, random-looking motion layered atop the scroll
    const timeDevX = Math.sin(uTime * 0.8 + i * 0.5) * BOB_AMPLITUDE_X * motionVariation[i];

    // Vertical bobbing: subtle up-and-down floating (smaller amplitude than horizontal)
    // cos() gives a different phase from sin(), creating complex motion that doesn't repeat
    // BOB_AMPLITUDE_Y is the amplitude; motionVariation[i] scales it
    // Visual effect: circles seem to "breathe" or drift naturally in 3D space
    const timeDevY = Math.cos(uTime * 0.6 + i * 0.7) * BOB_AMPLITUDE_Y * motionVariation[i];

    // Brightness twinkle: sharp flash with long quiet periods
    // Period controls the time between flashes (higher = longer between flashes)
    // flashWidth controls how fast the flash happens (0.05 = very sharp, 0.2 = slower)
    const period = 2.5; // seconds between flashes
    const flashWidth = 0.08; // fraction of period (0-1) that the flash occupies
    const phase = (uTime / period + i * 0.1) % 1.0; // unique phase per circle
    if (phase < flashWidth) {
      // Only brighten during the flash window using a sharp sine pulse
      twinklePulse[i] = 0.18 * Math.sin((phase / flashWidth) * Math.PI);
    } else {
      // Stay dim between flashes
      twinklePulse[i] = -0.08;
    }

    // Final position: scroll + bobbing
    // The scroll anchors each circle's motion to the ball rotation (parallax effect)
    // The bobbing adds organic flutter on top (natural, living feel)
    centers[i * 2] = offset + timeDevX;
    centers[i * 2 + 1] = randY[i] + timeDevY;
  }
}

/**
 * Peak brightness of a wall spot, in linear light. Above 1.0 pushes the spot
 * cores into bloom's range (see SceneEffects); 1.0 leaves them un-bloomed.
 */
const SPOT_INTENSITY = 1.4;

const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = `
  varying vec2 vUv;

  // Wall's actual width/height ratio, so pos.x scales correctly on any viewport
  // (portrait mobile has a much narrower aspect than desktop landscape).
  uniform float uAspect;

  // Scales every circle's radius down in step with the disco ball's own
  // radius, so the sparkles stay proportional to the ball on narrow viewports.
  uniform float uRadiusScale;

  // Circle data for each layer
  uniform vec2 uCenters1[${LAYER1.circleCount}];     // X, Y position of each circle in LAYER1
  uniform vec2 uRadiusOpacity1[${LAYER1.circleCount}]; // [radius, opacity] packed for each circle
  uniform float uTwinklePulse1[${LAYER1.circleCount}]; // Brightness pulse for each circle in LAYER1
  uniform vec2 uCenters2[${LAYER2.circleCount}];     // X, Y position of each circle in LAYER2
  uniform vec2 uRadiusOpacity2[${LAYER2.circleCount}]; // [radius, opacity] packed for each circle
  uniform float uTwinklePulse2[${LAYER2.circleCount}]; // Brightness pulse for each circle in LAYER2
  uniform vec2 uCenters3[${LAYER3.circleCount}];     // X, Y position of each circle in LAYER3
  uniform vec2 uRadiusOpacity3[${LAYER3.circleCount}]; // [radius, opacity] packed for each circle
  uniform float uTwinklePulse3[${LAYER3.circleCount}]; // Brightness pulse for each circle in LAYER3

  /**
   * Renders a single glowing circle with soft, blurred edges.
   *
   * How the blur works:
   * - Calculate the distance (d) from the pixel to the circle's center
   * - Use smoothstep() to create a smooth gradient around the radius
   * - smoothstep(edge1, edge0, x) returns: 0 when x > edge1, 1 when x < edge0, smooth curve between
   *
   * The 0.006 offsets create a transition zone:
   *   - radius + 0.006: outer threshold (where glow fades to 0)
   *   - radius - 0.006: inner threshold (where glow is fully 1)
   *   - Between them (0.012 units wide): smooth falloff gradient
   *
   * This ~0.006 pixel margin creates the soft, hazy glow edge instead of a hard cutoff.
   * Smaller values (0.002) = sharper edges; larger values (0.01+) = hazier, softer glow.
   */
  float circle(vec2 pos, vec2 center, float radius) {
    float d = length(pos - center);
    // smoothstep creates a smooth interpolation from 1.0 (inside) to 0.0 (outside)
    // The difference between the two thresholds determines blur width
    return smoothstep(radius + 0.005, radius - 0.005, d);
  }

  void main() {
    // Convert UV coordinates (0–1) to NDC space centered at origin (-0.5 to 0.5)
    vec2 pos = vUv - 0.5;
    // Stretch X to account for the wall's actual aspect ratio
    pos.x *= uAspect;

    float glow = 0.0;

    // Layer 1: Accumulate all background circles
    // Each circle contributes: (soft-edged circle) * (its opacity value) * (twinkle modulation)
    // Opacity darkens or brightens the circle independently of its size
    for (int i = 0; i < ${LAYER1.circleCount}; i++) {
      // circle() returns 0–1 based on distance to circle edge (soft falloff)
      // uRadiusOpacity1[i].x = the circle's radius (size of the sparkle)
      // uRadiusOpacity1[i].y = the circle's opacity (brightness, from opacityRange)
      // uTwinklePulse1[i] = time-based brightness modulation for twinkling effect
      // Clamp twinkle to ±30% of base opacity so it stays within configured range
      float opacityBase1 = uRadiusOpacity1[i].y;
      float twinked1 = opacityBase1 * (1.0 + uTwinklePulse1[i]);
      float finalOpacity1 = clamp(twinked1, opacityBase1 * 0.7, opacityBase1 * 1.3);
      glow += circle(pos, uCenters1[i], uRadiusOpacity1[i].x * uRadiusScale) * finalOpacity1;
    }

    // Layer 2: Accumulate all foreground circles
    // Same logic as Layer 1, but with different circles, sizes, and opacities
    // The two layers stack additively due to the outer loop accumulation
    for (int i = 0; i < ${LAYER2.circleCount}; i++) {
      float opacityBase2 = uRadiusOpacity2[i].y;
      float twinked2 = opacityBase2 * (1.0 + uTwinklePulse2[i]);
      float finalOpacity2 = clamp(twinked2, opacityBase2 * 0.7, opacityBase2 * 1.3);
      glow += circle(pos, uCenters2[i], uRadiusOpacity2[i].x * uRadiusScale) * finalOpacity2;
    }

    // Layer 3 disabled — only LAYER1/LAYER2 wanted right now.
    // // Layer 3: Accumulate all uniform circles
    // // Same logic again, but with the tight size/opacity ranges that give LAYER3 its flat, even look
    // for (int i = 0; i < ${LAYER3.circleCount}; i++) {
    //   float opacityBase3 = uRadiusOpacity3[i].y;
    //   float twinked3 = opacityBase3 * (1.0 + uTwinklePulse3[i]);
    //   float finalOpacity3 = clamp(twinked3, opacityBase3 * 0.7, opacityBase3 * 1.3);
    //   glow += circle(pos, uCenters3[i], uRadiusOpacity3[i].x * uRadiusScale) * finalOpacity3;
    // }

    // Clamp total glow to 0–1 range so overlapping circles don't exceed max brightness
    glow = clamp(glow, 0.0, 1.0);

    // Output: white light modulated by glow intensity
    // gl_FragColor = (1, 1, 1) * glow for color, with glow as alpha (transparency)
    // Creates the effect of bright sparkles (high glow) fading to transparent (low glow)
    //
    // The post-processing composer treats this output as linear light and
    // gamma-encodes it at the very end. The glow values were tuned as
    // on-screen brightness, so decode them to linear first — otherwise the
    // soft edges get brightened and every spot reads as a fat, blurry blob.
    // SPOT_INTENSITY then lifts the spot cores just past white, so bloom
    // gives them a faint halo the way a real reflected beam has.
    float light = pow(glow, 2.2) * ${SPOT_INTENSITY.toFixed(2)};
    gl_FragColor = vec4(vec3(light), glow);
  }
`;

interface DiscoWallGlowProps {
  rotationRef: MutableRefObject<number>;
  animate: boolean;
}

export function DiscoWallGlow({ rotationRef, animate }: DiscoWallGlowProps) {
  const meshRef = useRef<Mesh>(null);
  const materialRef = useRef<ShaderMaterial>(null);
  const timeRef = useRef(0);
  const { viewport } = useThree();

  // Computed once per aspect ratio, not reactive to camera zoom/pan —
  // WALL_OVERSCAN's margin is what keeps the backdrop covering the frame
  // through normal interaction, rather than re-triangulating every frame.
  const geometry = useMemo(() => {
    const fovRadians = (CAMERA_FOV_DEGREES * Math.PI) / 180;
    const fillHeight = 2 * WALL_DISTANCE_FROM_CAMERA * Math.tan(fovRadians / 2) * WALL_OVERSCAN;
    const fillWidth = fillHeight * viewport.aspect;
    return createConcaveRectGeometry({
      width: fillWidth,
      height: fillHeight,
      depth: fillHeight * WALL_DEPTH_RATIO,
    });
  }, [viewport.aspect]);

  useEffect(() => {
    return () => geometry.dispose();
  }, [geometry]);

  const layer1Statics = useMemo(() => createLayerStatics(LAYER1), []);
  const layer2Statics = useMemo(() => createLayerStatics(LAYER2), []);
  const layer3Statics = useMemo(() => createLayerStatics(LAYER3), []);

  const uniforms = useMemo(
    () => ({
      uAspect: { value: 1 }, // corrected every frame in useFrame below
      uRadiusScale: { value: 1 }, // corrected every frame in useFrame below
      uCenters1: { value: new Float32Array(LAYER1.circleCount * 2) },
      uRadiusOpacity1: { value: layer1Statics.radiusOpacity },
      uTwinklePulse1: { value: layer1Statics.twinklePulse },
      uCenters2: { value: new Float32Array(LAYER2.circleCount * 2) },
      uRadiusOpacity2: { value: layer2Statics.radiusOpacity },
      uTwinklePulse2: { value: layer2Statics.twinklePulse },
      uCenters3: { value: new Float32Array(LAYER3.circleCount * 2) },
      uRadiusOpacity3: { value: layer3Statics.radiusOpacity },
      uTwinklePulse3: { value: layer3Statics.twinklePulse },
    }),
    [layer1Statics, layer2Statics, layer3Statics],
  );

  useFrame((_, delta) => {
    const material = materialRef.current;
    if (!material) return;

    timeRef.current += delta;

    material.uniforms.uAspect.value = viewport.aspect;
    material.uniforms.uRadiusScale.value = lerp(BALL_RADIUS_MIN / BALL_RADIUS_MAX, 1, sceneScaleFactor(viewport.aspect));
    updateLayerCenters(material.uniforms.uCenters1.value, layer1Statics, LAYER1, rotationRef.current, timeRef.current);
    updateLayerCenters(material.uniforms.uCenters2.value, layer2Statics, LAYER2, rotationRef.current, timeRef.current);
    // Layer 3 disabled — only LAYER1/LAYER2 wanted right now.
    // updateLayerCenters(material.uniforms.uCenters3.value, layer3Statics, LAYER3, rotationRef.current, timeRef.current);
  });

  return animate ? (
    <mesh ref={meshRef} position={[0, 0, WALL_DISTANCE_FROM_CAMERA]} scale={[-1, 1, 1]}>
      {/* Position the wall WALL_DISTANCE_FROM_CAMERA units in front of the origin,
          so it sits 8 units beyond where the camera orbits (radius 6). This ensures
          the wall stays centered in the viewport and fully covers the background
          regardless of camera yaw/pitch. */}
      <primitive object={geometry} />
      <shaderMaterial
        ref={materialRef}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        uniforms={uniforms}
        transparent
        blending={AdditiveBlending}
        side={2}
      />
    </mesh>
  ) : null;
}
