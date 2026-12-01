import { Euler, Matrix4 } from "three";
import discoBallPresetsData from "@/data/discoBallPresets.json";

/** One hand-tuned look for the hero disco ball. */
export interface DiscoBallPreset {
  id: string;
  /** Shown on the dev-only preset switcher. */
  label: string;
  /** Base mirror sharpness. Lower is sharper; the roughness map varies it per tile. */
  roughness: number;
  /** Peak per-tile normal jitter, in radians. Higher scatters the glints more. */
  maxTilt: number;
}

interface DiscoBallPresetsFile {
  rotationSpeed: number;
  presets: DiscoBallPreset[];
}

// The values live in JSON so the look can be retuned without touching component
// code. `resolveJsonModule` gives us the import; this cast applies our types,
// since TypeScript infers JSON structurally and can't validate it against them.
const data = discoBallPresetsData as DiscoBallPresetsFile;

export const DISCO_BALL_PRESETS: DiscoBallPreset[] = data.presets;

/**
 * Radians per second of idle spin, shared by every preset. 0.15 is about
 * 1.4 RPM: real disco ball motors turn at 1–2 RPM, slow enough that the
 * spots drift rather than race.
 */
export const DISCO_BALL_ROTATION_SPEED: number = data.rotationSpeed;

/** Ball radius at MAX_SCENE_ASPECT (wide desktop) — see `src/lib/responsiveScale.ts`. */
export const BALL_RADIUS_MAX = 0.8;
/**
 * Ball radius at MIN_SCENE_ASPECT (narrow portrait) — smaller so the ball
 * doesn't dominate the frame. The wall glow's circle size scales down by
 * this same ratio (BALL_RADIUS_MIN / BALL_RADIUS_MAX) so the sparkles never
 * outgrow the ball they surround.
 */
export const BALL_RADIUS_MIN = 0.6;

// ---------------------------------------------------------------------------
// Tile layout. Shared by the ball's facet textures (DiscoBallScene) and the
// reflected-spot maths (ReflectedSpots), so every spot on the wall comes from
// a tile that really exists on the ball.
// ---------------------------------------------------------------------------

/** Horizontal tile bands from pole to pole. Band 0 sits at the top pole. */
export const RING_COUNT = 40;
/** Tiles in the widest band. Bands nearer the poles get proportionally fewer. */
export const EQUATOR_TILE_COUNT = 84;
/** Floor so the tiny bands capping each pole don't collapse to a sliver. */
export const MIN_TILES_PER_RING = 6;
/** Grout width, as a fraction of each tile's own size. */
export const TILE_GAP_RATIO = 0.12;

/**
 * Deterministic stand-in for `Math.random`. The facet maps are built during
 * render, where a true RNG would be an impure call — and would also reshuffle
 * every tile on each regeneration. Same inputs always yield the same value.
 */
export function pseudoRandom(x: number, y: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Tiles in a given band, scaled by that band's circumference.
 *
 * A sphere's bands shrink toward the poles (circumference ∝ sin θ), so a fixed
 * tile count per band would stretch tiles wide at the equator and squash them
 * at the poles. Scaling the count by sin θ keeps every tile roughly square —
 * the same way a real disco ball is built.
 */
export function ringTileCount(ringIndex: number): number {
  const theta = (ringIndex + 0.5) * (Math.PI / RING_COUNT);
  return Math.max(MIN_TILES_PER_RING, Math.round(EQUATOR_TILE_COUNT * Math.sin(theta)));
}

/** What has happened to one tile over the ball's life. */
export interface TileCondition {
  /** Which corner has chipped away (0–3, clockwise from top-left), or -1 for none. */
  chippedCorner: number;
  /** 0 for a clean mirror, up to 1 for a badly tarnished one. */
  dullness: number;
}

/** About 1 in 30 has lost a corner. */
const CHIPPED_TILE_CHANCE = 0.033;
/** About 1 in 14 has dulled or tarnished. */
const DULL_TILE_CHANCE = 0.07;

/**
 * Wear on a given tile. Deterministic, so the ball's facet texture and the
 * reflected spots agree tile for tile: a chipped or dull tile on the ball
 * casts a dimmer spot on the wall.
 */
export function tileCondition(ring: number, col: number): TileCondition {
  const chipped = pseudoRandom(ring + 3, col + 131) < CHIPPED_TILE_CHANCE;
  const dull = pseudoRandom(ring + 19, col + 211) < DULL_TILE_CHANCE;
  return {
    chippedCorner: chipped ? Math.floor(pseudoRandom(ring + 57, col + 23) * 4) : -1,
    dullness: dull ? 0.5 + 0.5 * pseudoRandom(ring + 37, col + 89) : 0,
  };
}

/**
 * How much of the light a tile in this condition sends on, as a factor of a
 * clean tile's: a chip loses some mirror area, tarnish scatters light away.
 */
export function tileReflectivityFactor(condition: TileCondition): number {
  let factor = 1 - 0.65 * condition.dullness;
  if (condition.chippedCorner >= 0) factor *= 0.75;
  return factor;
}

// ---------------------------------------------------------------------------
// Room
// ---------------------------------------------------------------------------

/**
 * The room around the ball, as an axis-aligned box in scene units. The ball
 * hangs at the origin; the camera orbits it at a radius of 6, so every wall
 * stays a little beyond it. Nothing draws the walls themselves: they're
 * implied by where the reflected spots fall and how they stretch across them.
 *
 * `back` is the wall behind the ball from the camera's resting spot at
 * z = -6, and `front` the one behind the camera. The hanging wire runs up to
 * `ceiling`.
 */
export const ROOM = {
  halfWidth: 7.5,
  floor: -3.6,
  ceiling: 4.4,
  back: 8,
  front: -9,
};

// ---------------------------------------------------------------------------
// Pin spots: the spotlights aimed at the ball. Their reflections off each
// tile are the spots on the walls, and they also light the ball's own glints,
// so both read this list.
// ---------------------------------------------------------------------------

export interface PinSpot {
  /** World position. Every pin spot aims at the ball, at the origin. */
  position: [number, number, number];
  /** Colour of the gel in front of the lamp. White for an ungelled lamp. */
  gel: string;
  /** Strength in candela (lights are physically scaled, falling off with distance²). */
  intensity: number;
}

/**
 * The main pin spot, hung high above the ball the way a club rigs one, and
 * aimed down at it. Warm white.
 *
 * It sits close to the ball's vertical spin axis. Spinning the ball then just
 * carries each reflected ray around that axis, so the spots drift sideways
 * across the walls. A light far off that axis puts the pivot points of the
 * pattern (the reflection of the top pole tile, and the grazing reflections
 * at the ball's terminator) in view, and the spots swirl around them instead.
 * It leans toward the camera's resting spot (z = -6) to keep its glints on
 * the side the camera first sees.
 */
const MAIN_PIN_SPOT: PinSpot = { position: [-0.8, 6, -1.2], gel: "#ffffff", intensity: 40 };

/**
 * A faint second pin spot, to fill the dark circle under the ball.
 *
 * A ball lit from above can't throw light straight back down: that would take
 * a tile at its widest point turned edge-on to the lamp, which catches almost
 * nothing. So each lamp leaves a dark circle on the floor under the ball,
 * directly opposite itself. This one hangs on the other side, so its spots
 * fill the main lamp's circle. At a third of the main lamp's strength, its
 * spots are a dim layer behind the main ones.
 *
 * Switched off for now (see `USE_FILL_PIN_SPOT`): the extra layer of spots
 * made the walls feel busier, and the dark circle is what a real ball under
 * one pin spot shows.
 */
const FILL_PIN_SPOT: PinSpot = { position: [1.6, 5.6, 2.2], gel: "#ffffff", intensity: 13 };

/** Set true to hang the fill pin spot again. */
const USE_FILL_PIN_SPOT = false;

/**
 * Every pin spot aimed at the ball. Each casts its own layer of spots and its
 * own glints, so everything that reads this list handles one or several.
 */
export const PIN_SPOTS: PinSpot[] = USE_FILL_PIN_SPOT ? [MAIN_PIN_SPOT, FILL_PIN_SPOT] : [MAIN_PIN_SPOT];

/** The halogen lamp's own colour at full power: slightly warm white. */
export const LAMP_HOT_COLOR = "#fff1de";

// ---------------------------------------------------------------------------
// Hanging and sway
// ---------------------------------------------------------------------------

/** Height of the ceiling-mounted motor the ball hangs from. Its chain starts just below it. */
export const MOTOR_HEIGHT = 0.14;

/** Where the chain meets the motor: the point the ball swings about. */
export const SWAY_PIVOT_Y = ROOM.ceiling - MOTOR_HEIGHT;

/**
 * Peak swing either way, in radians, about the x and z axes. The motor's
 * slight imbalance keeps a running ball swaying a little; at this size the
 * ball itself barely moves, but its spots on the far walls visibly wobble.
 */
export const SWAY_AMPLITUDE: [number, number] = [0.007, 0.005];

/**
 * Swing periods, in seconds, about x and z. A pendulum this long swings about
 * every 4 s; the two differ slightly, so the swing slowly turns from a line
 * into an ellipse and back instead of repeating exactly.
 */
export const SWAY_PERIOD: [number, number] = [4.1, 4.6];

/**
 * The ball's movement this frame, written by the ball and read by the spots,
 * so both always place every tile in the same spot.
 */
export interface BallMotion {
  /** Spin about the vertical axis, in radians. */
  spin: number;
  /** Swing about the x and z axes through `SWAY_PIVOT_Y`, in radians. */
  swayX: number;
  swayZ: number;
}

// ---------------------------------------------------------------------------
// Switching the light
// ---------------------------------------------------------------------------

/** Seconds (time constant) for the pin spots to come up when switched on. */
const LAMP_RISE_SECONDS = 0.1;
/**
 * Seconds (time constant) for them to die away when switched off. A halogen
 * filament glows on for a moment as it cools, so off is slower than on.
 */
const LAMP_DECAY_SECONDS = 0.35;

/** The orange a halogen filament cools through as it dims. */
export const LAMP_COOL_COLOR = "#ff8a3d";

/**
 * Moves the pin spots' level (0 off, 1 full) one frame toward on or off.
 * The ball's lights, the spots and their colour all step with this, so they
 * dim and warm together.
 */
export function stepLampLevel(level: number, isOn: boolean, delta: number): number {
  const target = isOn ? 1 : 0;
  const seconds = isOn ? LAMP_RISE_SECONDS : LAMP_DECAY_SECONDS;
  const next = level + (target - level) * (1 - Math.exp(-delta / seconds));
  return Math.abs(target - next) < 0.001 ? target : next;
}

// ---------------------------------------------------------------------------
// The ball's pose
// ---------------------------------------------------------------------------

/** The ball's spin and sway this frame, as plain numbers for per-tile loops. */
export interface BallPose {
  /** Spin about the vertical axis. */
  cosSpin: number;
  sinSpin: number;
  /** The sway rotation as a column-major 4×4 (three's `Matrix4.elements`); only its 3×3 part is used. */
  sway: ArrayLike<number>;
  /** Where the ball's centre has swung to. */
  centerX: number;
  centerY: number;
  centerZ: number;
}

const swayEuler = new Euler();
const swayMatrix = new Matrix4();
const pose: BallPose = { cosSpin: 1, sinSpin: 0, sway: swayMatrix.elements, centerX: 0, centerY: 0, centerZ: 0 };

/**
 * The ball's pose for a frame's motion: spin about its own vertical axis,
 * then the sway about the pivot above it. Matches the groups DiscoBall
 * nests the ball in, so anything placed with it lands on the drawn ball.
 * Returns one shared object, overwritten on every call.
 */
export function poseBall(motion: BallMotion): BallPose {
  pose.cosSpin = Math.cos(motion.spin);
  pose.sinSpin = Math.sin(motion.spin);
  const m = swayMatrix.makeRotationFromEuler(swayEuler.set(motion.swayX, 0, motion.swayZ)).elements;
  // The centre hangs SWAY_PIVOT_Y below the pivot, carried round it by the sway.
  pose.centerX = m[4] * -SWAY_PIVOT_Y;
  pose.centerY = SWAY_PIVOT_Y + m[5] * -SWAY_PIVOT_Y;
  pose.centerZ = m[6] * -SWAY_PIVOT_Y;
  return pose;
}

// ---------------------------------------------------------------------------
// Glints: the tilt the facet normal map gives each tile
// ---------------------------------------------------------------------------

/**
 * How strongly the material applies the facet normal map (three's
 * `normalScale`). Shared with the star glints, which recreate each tile's
 * tilted normal to find the tiles flashing the pin spot at the camera.
 */
export const FACET_NORMAL_SCALE = 1.8;

/**
 * A tile's tilt in the facet normal map, as the unit tangent-space normal
 * painted into it. Both the normal map and the star glints read this, so a
 * star always sits on a tile the renderer is really lighting up.
 */
export function tileGlintTilt(ring: number, col: number, maxTilt: number): [number, number, number] {
  const tiltX = (pseudoRandom(ring, col) - 0.5) * 2 * maxTilt;
  const tiltY = (pseudoRandom(ring + 41, col + 17) - 0.5) * 2 * maxTilt;
  const len = Math.sqrt(tiltX * tiltX + tiltY * tiltY + 1);
  return [tiltX / len, tiltY / len, 1 / len];
}
