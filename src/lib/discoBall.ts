import discoBallPresetsData from "@/data/discoBallPresets.json";

/** One hand-tuned look for the hero disco ball. */
export interface DiscoBallPreset {
  id: string;
  /** Shown on the dev-only preset switcher. */
  label: string;
  /** Path under `public/` to the HDRI that lights and is reflected by the ball. */
  hdriPath: string;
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

/** Radians per second of idle spin. Shared by every preset. */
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
export const RING_COUNT = 26;
/** Tiles in the widest band. Bands nearer the poles get proportionally fewer. */
export const EQUATOR_TILE_COUNT = 54;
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

// ---------------------------------------------------------------------------
// Key light: the one spotlight aimed at the ball. Its reflections off each
// tile are the spots on the walls, and it also lights the ball's own glints,
// so both share this position.
// ---------------------------------------------------------------------------

/**
 * World position of the key light. The camera rests at (0, 0, -6) looking
 * toward +z, so this sits above and to the right of the camera's view
 * (screen-right is world -x), on the camera's side of the ball — its
 * reflections then spray back onto the walls the camera can see.
 */
export const KEY_LIGHT_POSITION: [number, number, number] = [-2.6, 3.4, -4.2];

/** Slightly warm white, like a halogen pin spot. */
export const KEY_LIGHT_COLOR = "#fff1de";
