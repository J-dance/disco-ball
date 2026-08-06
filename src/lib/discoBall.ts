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
