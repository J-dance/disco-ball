"use client";

import { Environment, useEnvironment } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import {
  CanvasTexture,
  Color,
  Object3D,
  Vector2,
  type Group,
  type InstancedMesh,
  type MeshStandardMaterial,
} from "three";
import { OrbitHint } from "@/components/OrbitHint";
import { ReflectedSpots } from "@/components/canvas/ReflectedSpots";
import { RoomWalls } from "@/components/canvas/RoomWalls";
import { SceneCanvas } from "@/components/canvas/SceneCanvas";
import { SceneEffects } from "@/components/canvas/SceneEffects";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { usePerformanceMonitor } from "@/hooks/usePerformanceMonitor";
import { useSceneOrbitDrag } from "@/hooks/useSceneOrbitDrag";
import { useViewportAspect } from "@/hooks/useViewportAspect";
import {
  BALL_RADIUS_MAX,
  BALL_RADIUS_MIN,
  DISCO_BALL_PRESETS,
  DISCO_BALL_ROTATION_SPEED,
  KEY_LIGHT_COLOR,
  KEY_LIGHT_COOL_COLOR,
  KEY_LIGHT_POSITION,
  MOTOR_HEIGHT,
  RING_COUNT,
  ROOM,
  SWAY_AMPLITUDE,
  SWAY_PERIOD,
  SWAY_PIVOT_Y,
  TILE_GAP_RATIO,
  pseudoRandom,
  ringTileCount,
  stepKeyLightLevel,
  tileCondition,
  type BallMotion,
} from "@/lib/discoBall";
import { lerp, sceneScaleFactor } from "@/lib/responsiveScale";
import { PALETTE } from "@/lib/theme";
/** Matches `body` in index.css, so the canvas edge never shows against the page. */
const PAGE_BACKGROUND = "#111015";
/** Key spotlight strength, in candela (lights are physically scaled, falling off with distance²). */
const KEY_LIGHT_INTENSITY = 40;
/**
 * How strongly the tiles mirror the HDRI with the lights on. This sets how
 * much the ball sparkles: higher gives more tiles hot enough to bloom.
 */
const BALL_ENV_INTENSITY = 2.3;

// The facet maps wrap a sphere: u spans 360° of longitude and v only 180° of
// latitude, so a 2:1 canvas keeps tiles square in texels. 2048 wide leaves
// each equator tile ~24 px, enough for crisp grout at the higher tile count.
const TEXTURE_WIDTH = 2048;
const TEXTURE_HEIGHT = 1024;

const DEFAULT_PRESET = DISCO_BALL_PRESETS[0];

/** Grout between tiles, and the backing a chipped corner leaves bare. */
const GROUT_COLOR = "#3a3a3d";
const GROUT_NORMAL = "#8080ff";
const GROUT_ROUGHNESS = "#c8c8c8";
/** Width, in texels, of the darker band round each tile where its glass edge shows. */
const EDGE_WIDTH = 2;

/** A grey of the given brightness with mirror glass's faint green-blue cast. */
function mirrorTint(brightness: number): string {
  return `rgb(${Math.round(brightness * 0.95)}, ${Math.round(brightness)}, ${Math.round(brightness * 0.98)})`;
}

/**
 * Knocks a triangular chip out of one corner of a tile, showing the grout
 * backing beneath. `size` (0–1) varies the chip from a nick to a third of the tile.
 */
function paintChip(
  ctxColor: CanvasRenderingContext2D,
  ctxNormal: CanvasRenderingContext2D,
  ctxRoughness: CanvasRenderingContext2D,
  corner: number,
  px: number,
  py: number,
  w: number,
  h: number,
  size: number,
) {
  const cw = w * (0.25 + 0.3 * size);
  const ch = h * (0.25 + 0.3 * (1 - size));
  // Corners clockwise from top-left; each chip runs along the tile's two edges.
  const x = corner === 1 || corner === 2 ? px + w : px;
  const y = corner >= 2 ? py + h : py;
  const dx = corner === 1 || corner === 2 ? -cw : cw;
  const dy = corner >= 2 ? -ch : ch;
  for (const [ctx, fill] of [
    [ctxColor, GROUT_COLOR],
    [ctxNormal, GROUT_NORMAL],
    [ctxRoughness, GROUT_ROUGHNESS],
  ] as const) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx, y);
    ctx.lineTo(x, y + dy);
    ctx.closePath();
    ctx.fill();
  }
}

/**
 * Paints the three textures that fake the mirrored surface onto a plain sphere.
 *
 * The mesh itself stays perfectly smooth; the mirror-tile look comes entirely
 * from these maps. Real per-tile geometry was tried and rejected — tilting an
 * actual 3D tile visibly skews its silhouette, and a single shared roughness
 * across every tile killed the sparkle.
 *
 * - `normalMap` tilts each tile's surface direction so neighbours catch light
 *   from different angles. This is what produces the scattered glints.
 * - `roughnessMap` varies mirror sharpness per tile, so tiles light up at
 *   different moments instead of the whole ball flashing in unison.
 * - `map` varies base brightness per tile, adding subtle depth.
 *
 * Tiles also carry wear (`tileCondition`): a few are chipped and some are
 * tarnished. The reflected spots read the same wear, so a worn tile on the
 * ball casts a dimmer spot on the wall.
 */
function createFacetMaps(maxTilt: number) {
  const canvasColor = document.createElement("canvas");
  const canvasNormal = document.createElement("canvas");
  const canvasRoughness = document.createElement("canvas");
  [canvasColor, canvasNormal, canvasRoughness].forEach((c) => {
    c.width = TEXTURE_WIDTH;
    c.height = TEXTURE_HEIGHT;
  });
  const ctxColor = canvasColor.getContext("2d");
  const ctxNormal = canvasNormal.getContext("2d");
  const ctxRoughness = canvasRoughness.getContext("2d");
  if (!ctxColor || !ctxNormal || !ctxRoughness) {
    return { map: null, normalMap: null, roughnessMap: null };
  }

  // Fill the grout between tiles first; tiles are then painted on top.
  // #8080ff is the neutral normal (pointing straight out of the surface).
  ctxColor.fillStyle = GROUT_COLOR;
  ctxColor.fillRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
  ctxNormal.fillStyle = GROUT_NORMAL;
  ctxNormal.fillRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
  ctxRoughness.fillStyle = GROUT_ROUGHNESS;
  ctxRoughness.fillRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);

  const rowHeight = TEXTURE_HEIGHT / RING_COUNT;

  for (let ring = 0; ring < RING_COUNT; ring++) {
    // Each band spans the full texture width, so fewer tiles means wider ones —
    // which is exactly what counteracts the sphere narrowing toward the poles.
    const count = ringTileCount(ring);
    const colWidth = TEXTURE_WIDTH / count;
    const rowY = ring * rowHeight;
    const gapY = rowHeight * TILE_GAP_RATIO;
    const gapX = colWidth * TILE_GAP_RATIO;
    const h = rowHeight - gapY * 2;

    for (let col = 0; col < count; col++) {
      const px = col * colWidth + gapX;
      const py = rowY + gapY;
      const w = colWidth - gapX * 2;

      const condition = tileCondition(ring, col);

      // Jitter this tile's surface normal, then normalise to a unit vector so
      // the lighting maths stays correct. Encoding maps the -1..1 range onto
      // 0..255, which is the convention shaders expect from a normal map.
      const tiltX = (pseudoRandom(ring, col) - 0.5) * 2 * maxTilt;
      const tiltY = (pseudoRandom(ring + 41, col + 17) - 0.5) * 2 * maxTilt;
      const len = Math.sqrt(tiltX * tiltX + tiltY * tiltY + 1);
      const nx = tiltX / len;
      const ny = tiltY / len;
      const nz = 1 / len;
      ctxNormal.fillStyle = `rgb(${Math.round((nx * 0.5 + 0.5) * 255)}, ${Math.round((ny * 0.5 + 0.5) * 255)}, ${Math.round((nz * 0.5 + 0.5) * 255)})`;
      ctxNormal.fillRect(px, py, w, h);

      // Mirror glass has a faint green-blue cast, strongest where light runs
      // through the glass's edge; tarnished tiles are darker and greyer.
      const brightness = (205 + pseudoRandom(ring + 5, col + 5) * 50) * (1 - 0.3 * condition.dullness);
      ctxColor.fillStyle = mirrorTint(brightness);
      ctxColor.fillRect(px, py, w, h);
      ctxColor.strokeStyle = mirrorTint(brightness * 0.72);
      ctxColor.lineWidth = EDGE_WIDTH;
      ctxColor.strokeRect(px + EDGE_WIDTH / 2, py + EDGE_WIDTH / 2, w - EDGE_WIDTH, h - EDGE_WIDTH);

      // Low values keep tiles mirror-like; the spread is what staggers the
      // glints. Tarnish scatters the reflection, so dull tiles are far rougher.
      const rough = 15 + pseudoRandom(ring + 9, col + 9) * 35 + condition.dullness * 110;
      ctxRoughness.fillStyle = `rgb(${rough}, ${rough}, ${rough})`;
      ctxRoughness.fillRect(px, py, w, h);

      if (condition.chippedCorner >= 0) {
        paintChip(ctxColor, ctxNormal, ctxRoughness, condition.chippedCorner, px, py, w, h, pseudoRandom(ring + 61, col + 43));
      }
    }
  }

  return {
    map: new CanvasTexture(canvasColor),
    normalMap: new CanvasTexture(canvasNormal),
    roughnessMap: new CanvasTexture(canvasRoughness),
  };
}

interface DiscoBallProps {
  animate: boolean;
  roughness: number;
  maxTilt: number;
  rotationSpeed: number;
  isOn: boolean;
  radius: number;
  /** Written here every frame and read by ReflectedSpots, so the spots on the walls never drift out of sync with the ball. */
  motionRef: MutableRefObject<BallMotion>;
}

/**
 * Seconds (time constant) for the motor to bring the ball up to speed, and
 * for the ball to coast down once switched off. A heavy ball on a small
 * motor takes its time either way, and longer to stop than to start.
 */
const SPIN_UP_SECONDS = 1.2;
const SPIN_DOWN_SECONDS = 2.6;

/** Size of the steel cap fixed to the ball's crown, where the chain hooks on. */
const CROWN_CAP_RADIUS = 0.035;
const CROWN_CAP_HEIGHT = 0.03;

function DiscoBall({ animate, roughness, maxTilt, rotationSpeed, isOn, radius, motionRef }: DiscoBallProps) {
  const swayRef = useRef<Group>(null);
  const spinRef = useRef<Group>(null);
  const materialRef = useRef<MeshStandardMaterial>(null);
  const speedRef = useRef(0);
  const swayTimeRef = useRef(0);
  const facetMaps = useMemo(() => createFacetMaps(maxTilt), [maxTilt]);

  // Canvas textures hold GPU memory that garbage collection won't reclaim,
  // so they have to be released whenever `maxTilt` regenerates them.
  useEffect(() => {
    return () => {
      facetMaps.map?.dispose();
      facetMaps.normalMap?.dispose();
      facetMaps.roughnessMap?.dispose();
    };
  }, [facetMaps]);

  useFrame((_, delta) => {
    if (!swayRef.current || !spinRef.current || !materialRef.current) return;
    const motion = motionRef.current;

    // The motor eases the spin up and down rather than snapping it.
    const targetSpeed = animate ? rotationSpeed : 0;
    const seconds = targetSpeed > speedRef.current ? SPIN_UP_SECONDS : SPIN_DOWN_SECONDS;
    speedRef.current += (targetSpeed - speedRef.current) * (1 - Math.exp(-delta / seconds));
    motion.spin += delta * speedRef.current;

    // The motor's slight imbalance is what keeps the ball swaying, so the
    // swing grows and settles with the spin.
    const swayLevel = rotationSpeed > 0 ? speedRef.current / rotationSpeed : 0;
    swayTimeRef.current += delta;
    const t = swayTimeRef.current;
    motion.swayX = SWAY_AMPLITUDE[0] * swayLevel * Math.sin((2 * Math.PI * t) / SWAY_PERIOD[0]);
    motion.swayZ = SWAY_AMPLITUDE[1] * swayLevel * Math.sin((2 * Math.PI * t) / SWAY_PERIOD[1] + 1.3);

    swayRef.current.rotation.set(motion.swayX, 0, motion.swayZ);
    spinRef.current.rotation.y = motion.spin;

    // Reduce shine when OFF by lowering envMapIntensity
    const targetIntensity = isOn ? BALL_ENV_INTENSITY : 0.3;
    const material = materialRef.current;
    material.envMapIntensity += (targetIntensity - material.envMapIntensity) * 0.1;
  });

  return (
    // Swings about the point where the chain meets the motor. The inner group
    // moves everything back down, so world positions read as usual at rest.
    <group ref={swayRef} position={[0, SWAY_PIVOT_Y, 0]}>
      <group position={[0, -SWAY_PIVOT_Y, 0]}>
        <Chain top={SWAY_PIVOT_Y} bottom={radius + CROWN_CAP_HEIGHT} />
        <group ref={spinRef}>
          <mesh>
            <sphereGeometry args={[radius, 96, 96]} />
            <meshStandardMaterial
              ref={materialRef}
              color={0xffffff}
              map={facetMaps.map}
              metalness={1}
              roughness={roughness}
              roughnessMap={facetMaps.roughnessMap}
              normalMap={facetMaps.normalMap}
              normalScale={new Vector2(1.8, 1.8)}
              envMapIntensity={BALL_ENV_INTENSITY}
            />
          </mesh>
          {/* It sinks a little into the ball so no gap shows against the
              curve of the tiles. */}
          <mesh position={[0, radius + CROWN_CAP_HEIGHT / 2 - 0.006, 0]}>
            <cylinderGeometry args={[CROWN_CAP_RADIUS * 0.6, CROWN_CAP_RADIUS, CROWN_CAP_HEIGHT, 20]} />
            <meshStandardMaterial color="#b9b9be" metalness={1} roughness={0.35} envMapIntensity={1.2} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

/** One chain link: an oval ring of steel wire. */
const LINK_RADIUS = 0.011;
const LINK_WIRE = 0.0026;
/** Links are stretched along the chain into ovals this much longer than wide. */
const LINK_STRETCH = 1.6;
/** Centre-to-centre spacing, so each link passes through the next one's eye. */
const LINK_PITCH = 2 * (LINK_RADIUS * LINK_STRETCH - LINK_WIRE);
const STEEL_COLOR = "#a7a7ad";

interface ChainProps {
  /** Heights the chain runs between, in scene units. */
  top: number;
  bottom: number;
}

/**
 * The steel chain the ball hangs from: one instanced ring per link, each
 * turned a quarter turn from the last, as real chain hangs.
 */
function Chain({ top, bottom }: ChainProps) {
  const meshRef = useRef<InstancedMesh>(null);
  const count = Math.max(1, Math.round((top - bottom) / LINK_PITCH));

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const link = new Object3D();
    for (let i = 0; i < count; i++) {
      link.position.set(0, top - LINK_PITCH * (i + 0.5), 0);
      link.rotation.set(0, i % 2 === 0 ? 0 : Math.PI / 2, 0);
      link.scale.set(1, LINK_STRETCH, 1);
      link.updateMatrix();
      mesh.setMatrixAt(i, link.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [count, top]);

  // Keyed on the count: an instanced mesh's capacity is fixed when it's made,
  // so a resize that changes the ball's radius needs a fresh one.
  return (
    <instancedMesh key={count} ref={meshRef} args={[undefined, undefined, count]}>
      <torusGeometry args={[LINK_RADIUS, LINK_WIRE, 6, 14]} />
      <meshStandardMaterial color={STEEL_COLOR} metalness={1} roughness={0.3} envMapIntensity={1.4} />
    </instancedMesh>
  );
}

/**
 * The motor that turns the ball, fixed to the ceiling: a mounting plate, the
 * motor housing, and a short shaft down to the chain.
 */
function CeilingMotor() {
  const plateHeight = 0.015;
  const shaftHeight = 0.03;
  const bodyHeight = MOTOR_HEIGHT - plateHeight - shaftHeight;
  return (
    <group position={[0, ROOM.ceiling, 0]}>
      <mesh position={[0, -plateHeight / 2, 0]}>
        <cylinderGeometry args={[0.11, 0.11, plateHeight, 32]} />
        <meshStandardMaterial color="#1d1c21" metalness={0.4} roughness={0.6} envMapIntensity={0.6} />
      </mesh>
      <mesh position={[0, -plateHeight - bodyHeight / 2, 0]}>
        <cylinderGeometry args={[0.065, 0.07, bodyHeight, 32]} />
        <meshStandardMaterial color="#26252b" metalness={0.5} roughness={0.45} envMapIntensity={0.8} />
      </mesh>
      <mesh position={[0, -plateHeight - bodyHeight - shaftHeight / 2, 0]}>
        <cylinderGeometry args={[0.008, 0.008, shaftHeight, 12]} />
        <meshStandardMaterial color={STEEL_COLOR} metalness={1} roughness={0.3} envMapIntensity={1.4} />
      </mesh>
    </group>
  );
}

function CameraPositioner() {
  // Drag anywhere on the canvas to orbit the camera around the ball and look
  // round the whole room — see useSceneOrbitDrag. The page never scrolls, so
  // touch gets the same drag as the mouse.
  useSceneOrbitDrag();

  return null;
}

function PerformanceMonitor() {
  usePerformanceMonitor();
  return null;
}

interface DiscoBallSceneProps {
  roughness?: number;
  maxTilt?: number;
  rotationSpeed?: number;
  hdriPath?: string;
  hasScrolled?: boolean;
  isLightOn?: boolean;
  onLightChange?: (isOn: boolean) => void;
  /** Fired once the WebGL canvas has been created and the scene's first frame is ready to paint — lets callers hold off revealing the ball until there's something to show. */
  onReady?: () => void;
}

interface LightsProps {
  isOn: boolean;
}

// Allocated once rather than per frame: the key light's colour is mixed between them.
const KEY_COLOR_HOT = new Color(KEY_LIGHT_COLOR);
const KEY_COLOR_COOL = new Color(KEY_LIGHT_COOL_COLOR);

function Lights({ isOn }: LightsProps) {
  const ambientRef = useRef<any>(null);
  const directionalRef = useRef<any>(null);
  const pointRef = useRef<any>(null);
  const keyRef = useRef<any>(null);
  const keyLevelRef = useRef(isOn ? 1 : 0);

  useFrame((_, delta) => {
    if (!ambientRef.current || !directionalRef.current || !pointRef.current || !keyRef.current) return;

    // Smoothly tween intensity based on switch state
    const targetIntensity = isOn ? 1.0 : 0.01;
    const targetAmbient = isOn ? 0.3 : 0.01;
    const currentAmbient = ambientRef.current.intensity;
    const currentDirectional = directionalRef.current.intensity;
    const currentPoint = pointRef.current.intensity;

    // Tween over ~300ms for smooth fade
    ambientRef.current.intensity += (targetAmbient - currentAmbient) * 0.1;
    directionalRef.current.intensity += (targetIntensity - currentDirectional) * 0.1;
    pointRef.current.intensity += ((isOn ? 1.2 : 0.01) - currentPoint) * 0.1;
    // The pin spot dims like a halogen bulb: it glows orange for a moment as
    // the filament cools. ReflectedSpots steps the same level, so the spots
    // on the walls dim and warm in step with the glints on the ball.
    keyLevelRef.current = stepKeyLightLevel(keyLevelRef.current, isOn, delta);
    keyRef.current.intensity = KEY_LIGHT_INTENSITY * keyLevelRef.current;
    keyRef.current.color.lerpColors(KEY_COLOR_COOL, KEY_COLOR_HOT, Math.sqrt(keyLevelRef.current));
  });

  return (
    <>
      <ambientLight ref={ambientRef} intensity={0.3} />
      <directionalLight ref={directionalRef} position={[3, 4, 4]} intensity={1.0} />
      <pointLight ref={pointRef} position={[-3.5, 1.5, 2.5]} intensity={1.2} color="#bcd4ff" />
      {/* The pin spot aimed at the ball. Its reflections are the spots on
          the walls (ReflectedSpots); here it lights the matching glints on
          the ball itself. Its target defaults to the origin, where the ball hangs. */}
      <spotLight
        ref={keyRef}
        position={KEY_LIGHT_POSITION}
        color={KEY_LIGHT_COLOR}
        intensity={KEY_LIGHT_INTENSITY}
        angle={0.22}
        penumbra={0.5}
        decay={2}
      />
    </>
  );
}

export function DiscoBallScene({
  roughness = DEFAULT_PRESET.roughness,
  maxTilt = DEFAULT_PRESET.maxTilt,
  rotationSpeed = DISCO_BALL_ROTATION_SPEED,
  hdriPath = DEFAULT_PRESET.hdriPath,
  hasScrolled = false,
  isLightOn: externalIsLightOn,
  onLightChange,
  onReady,
}: DiscoBallSceneProps) {
  const reducedMotion = useReducedMotion();
  const aspect = useViewportAspect();
  const ballRadius = lerp(BALL_RADIUS_MIN, BALL_RADIUS_MAX, sceneScaleFactor(aspect));
  const motionRef = useRef<BallMotion>({ spin: 0, swayX: 0, swayZ: 0 });
  const [loadHdri, setLoadHdri] = useState(false);
  const [internalIsOn, setInternalIsOn] = useState(true);

  const isOn = externalIsLightOn !== undefined ? externalIsLightOn : internalIsOn;
  const setIsOn = externalIsLightOn !== undefined ? (onLightChange || (() => {})) : setInternalIsOn;

  // Prime drei's loader cache for both HDRIs up front — Environment only
  // parses + PMREM-generates a file the first time it's requested, so without
  // this the first switch to the dark HDRI stalls while that happens live.
  useEffect(() => {
    useEnvironment.preload({ files: hdriPath });
    useEnvironment.preload({ files: "/hdris/dark2.hdr" });
  }, [hdriPath]);

  useEffect(() => {
    const timer = setTimeout(() => setLoadHdri(true), 100);
    return () => clearTimeout(timer);
  }, []);


  return (
    <div className="h-full w-full" style={{ display: 'contents' }}>
      <SceneCanvas
        aria-hidden="true"
        style={{ width: '100vw', height: '100vh', display: 'block' }}
        camera={{ position: [0, 0, 6], fov: 42 }}
        frameloop={reducedMotion ? "demand" : "always"}
        fallback={null}
        onCreated={() => onReady?.()}
      >
        {/* The ball is fully metallic, so it shows almost no diffuse shading —
            nearly everything visible is a reflection. These lights exist to be
            reflected as glints; the HDRI supplies the broader colour wash. */}
        <PerformanceMonitor />
        <CameraPositioner />
        <Lights isOn={isOn} />
        <RoomWalls />
        <CeilingMotor />
        <DiscoBall
          animate={!reducedMotion && isOn}
          isOn={isOn}
          roughness={roughness}
          maxTilt={maxTilt}
          rotationSpeed={rotationSpeed}
          radius={ballRadius}
          motionRef={motionRef}
        />
        {/* After the ball, so it reads this frame's motion rather than the last one's. */}
        <ReflectedSpots motionRef={motionRef} ballRadius={ballRadius} isOn={isOn} />
        {/* HDRI swapping with pre-loaded files for instant transitions */}
        {loadHdri && <Environment files={isOn ? hdriPath : '/hdris/dark2.hdr'} />}
        {/* Bloom can't glow over a transparent canvas — its halo has no alpha
            to land on — so the scene paints the page's backdrop colour itself. */}
        <color attach="background" args={[PAGE_BACKGROUND]} />
        <SceneEffects />
      </SceneCanvas>

      <OrbitHint />

      {/* Light on/off toggle — mirrors the Logo button's fixed position, size,
          and rounded-border treatment on the opposite corner so both read as
          one consistent set of chrome around the scene. Hidden when scrolling starts. */}
      {/* Kept mounted but `inert`/hidden once scrolling starts, rather than
          unmounted, so a focused toggle never vanishes from under the user. */}
      <button
        onClick={() => setIsOn(!isOn)}
        aria-label="Scene lights"
        aria-pressed={isOn}
        inert={hasScrolled}
        className="neon-flicker-hover fixed right-4 top-4 z-50 flex h-9 w-9 items-center justify-center rounded-lg border transition-all duration-300 hover:shadow-lg sm:right-6 sm:top-6 sm:h-10 sm:w-10"
        style={{
          borderColor: PALETTE.neonGold,
          boxShadow: `0 0 10px ${PALETTE.neonGold}, inset 0 0 6px ${PALETTE.neonGold}30, 0 0 20px ${PALETTE.neonGold}40`,
          visibility: hasScrolled ? "hidden" : "visible",
        }}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          className="h-4 w-4 sm:h-[18px] sm:w-[18px]"
          style={{
            color: isOn ? PALETTE.neonGold : `${PALETTE.neonGold}50`,
            filter: isOn ? `drop-shadow(0 0 6px ${PALETTE.neonGold})` : "none",
            transition: "color 300ms, filter 300ms",
          }}
        >
          <path
            d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.53.4.85 1.02.85 1.68V16a.5.5 0 0 0 .5.5h4.5a.5.5 0 0 0 .5-.5v-.52c0-.66.32-1.28.85-1.68A6 6 0 0 0 12 3Z"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill={isOn ? "currentColor" : "none"}
            fillOpacity={isOn ? 0.18 : 0}
          />
        </svg>
      </button>
    </div>
  );
}
