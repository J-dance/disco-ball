"use client";

import { Environment, useEnvironment } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { CanvasTexture, Color, Vector2, type Mesh, Texture } from "three";
import { DiscoWallGlow } from "@/components/canvas/DiscoWallGlow";
import { SceneCanvas } from "@/components/canvas/SceneCanvas";
import { SceneEffects } from "@/components/canvas/SceneEffects";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { usePerformanceMonitor } from "@/hooks/usePerformanceMonitor";
import { useSceneOrbitDrag } from "@/hooks/useSceneOrbitDrag";
import { useViewportAspect } from "@/hooks/useViewportAspect";
import { BALL_RADIUS_MAX, BALL_RADIUS_MIN, DISCO_BALL_PRESETS, DISCO_BALL_ROTATION_SPEED } from "@/lib/discoBall";
import { lerp, sceneScaleFactor } from "@/lib/responsiveScale";
import { PALETTE } from "@/lib/theme";
const STRING_LENGTH = 2.2;
/** Matches `body` in index.css, so the canvas edge never shows against the page. */
const PAGE_BACKGROUND = "#111015";

/** Horizontal tile bands from pole to pole. */
const RING_COUNT = 26;
/** Tiles in the widest band. Bands nearer the poles get proportionally fewer. */
const EQUATOR_TILE_COUNT = 54;
/** Floor so the tiny bands capping each pole don't collapse to a sliver. */
const MIN_TILES_PER_RING = 6;
/** Grout width, as a fraction of each tile's own size. */
const TILE_GAP_RATIO = 0.12;
const TEXTURE_SIZE = 512;

const DEFAULT_PRESET = DISCO_BALL_PRESETS[0];

/**
 * Deterministic stand-in for `Math.random`. The facet maps are built during
 * render, where a true RNG would be an impure call — and would also reshuffle
 * every tile on each regeneration. Same inputs always yield the same value.
 */
function pseudoRandom(x: number, y: number): number {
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
function ringTileCount(ringIndex: number): number {
  const theta = (ringIndex + 0.5) * (Math.PI / RING_COUNT);
  return Math.max(MIN_TILES_PER_RING, Math.round(EQUATOR_TILE_COUNT * Math.sin(theta)));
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
 */
function createFacetMaps(maxTilt: number) {
  const canvasColor = document.createElement("canvas");
  const canvasNormal = document.createElement("canvas");
  const canvasRoughness = document.createElement("canvas");
  [canvasColor, canvasNormal, canvasRoughness].forEach((c) => {
    c.width = TEXTURE_SIZE;
    c.height = TEXTURE_SIZE;
  });
  const ctxColor = canvasColor.getContext("2d");
  const ctxNormal = canvasNormal.getContext("2d");
  const ctxRoughness = canvasRoughness.getContext("2d");
  if (!ctxColor || !ctxNormal || !ctxRoughness) {
    return { map: null, normalMap: null, roughnessMap: null };
  }

  // Fill the grout between tiles first; tiles are then painted on top.
  // #8080ff is the neutral normal (pointing straight out of the surface).
  ctxColor.fillStyle = "#3a3a3d";
  ctxColor.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  ctxNormal.fillStyle = "#8080ff";
  ctxNormal.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  ctxRoughness.fillStyle = "#c8c8c8";
  ctxRoughness.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);

  const rowHeight = TEXTURE_SIZE / RING_COUNT;

  for (let ring = 0; ring < RING_COUNT; ring++) {
    // Each band spans the full texture width, so fewer tiles means wider ones —
    // which is exactly what counteracts the sphere narrowing toward the poles.
    const count = ringTileCount(ring);
    const colWidth = TEXTURE_SIZE / count;
    const rowY = ring * rowHeight;
    const gapY = rowHeight * TILE_GAP_RATIO;
    const gapX = colWidth * TILE_GAP_RATIO;
    const h = rowHeight - gapY * 2;

    for (let col = 0; col < count; col++) {
      const px = col * colWidth + gapX;
      const py = rowY + gapY;
      const w = colWidth - gapX * 2;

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

      const brightness = 205 + pseudoRandom(ring + 5, col + 5) * 50;
      ctxColor.fillStyle = `rgb(${brightness}, ${brightness}, ${brightness + 3})`;
      ctxColor.fillRect(px, py, w, h);

      // Low values keep tiles mirror-like; the spread is what staggers the glints.
      const rough = 15 + pseudoRandom(ring + 9, col + 9) * 35;
      ctxRoughness.fillStyle = `rgb(${rough}, ${rough}, ${rough})`;
      ctxRoughness.fillRect(px, py, w, h);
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
  /** Shared with DiscoWallGlow so the wall's reflected pattern never drifts out of sync with the ball. */
  rotationRef: MutableRefObject<number>;
}

function DiscoBall({ animate, roughness, maxTilt, rotationSpeed, isOn, radius, rotationRef }: DiscoBallProps) {
  const groupRef = useRef<any>(null);
  const materialRef = useRef<any>(null);
  const currentSpeedRef = useRef(0);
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
    if (!groupRef.current || !materialRef.current) return;

    // Ease the spin rate toward its target instead of snapping, so the ball
    // winds up to speed and spins down rather than starting/stopping instantly.
    const targetSpeed = animate ? rotationSpeed : 0;
    currentSpeedRef.current += (targetSpeed - currentSpeedRef.current) * 0.03;
    rotationRef.current += delta * currentSpeedRef.current;
    groupRef.current.rotation.y = rotationRef.current;

    // Reduce shine when OFF by lowering envMapIntensity
    const targetIntensity = isOn ? 2.8 : 0.3;
    const current = materialRef.current.envMapIntensity;
    materialRef.current.envMapIntensity += (targetIntensity - current) * 0.1;
  });

  return (
    <group ref={groupRef} position={[0, 0, 0]}>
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
          envMapIntensity={2.8}
        />
      </mesh>
    </group>
  );
}

function CameraPositioner() {
  // Drag anywhere on the canvas to orbit the camera around the ball, clamped
  // to ±10° and springing back to rest on release — see useSceneOrbitDrag.
  // Disabled on mobile, where the same gesture is needed for page scroll.
  const isMobile = useIsMobile();
  useSceneOrbitDrag({ enabled: !isMobile });

  return null;
}

function PerformanceMonitor() {
  usePerformanceMonitor();
  return null;
}

function createTwistedNormalMap(): Texture | null {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#8080ff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const turns = 6;
  const lineWidth = 6;
  ctx.strokeStyle = "#9090ff";
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";

  for (let turn = 0; turn < turns; turn++) {
    ctx.beginPath();
    for (let y = 0; y < canvas.height; y++) {
      const spiral = Math.sin((y / canvas.height) * Math.PI * 2 + (turn / turns) * Math.PI * 2);
      const x = canvas.width / 2 + spiral * 35;
      if (y === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  return new CanvasTexture(canvas);
}

interface HangingStringProps {
  isOn: boolean;
  ballRadius: number;
}

// Allocated once rather than per frame — they're only ever read as lerp targets.
const WIRE_COLOR_ON = new Color(0xf5f5f5);
const WIRE_COLOR_OFF = new Color(0x2a2a2a);
const FERRULE_COLOR_ON = new Color(0xd4af37);
const FERRULE_COLOR_OFF = new Color(0x4a4a3a);

function HangingString({ isOn, ballRadius }: HangingStringProps) {
  const groupRef = useRef<any>(null);
  const wireRef = useRef<any>(null);
  const ferruleRef = useRef<any>(null);
  const normalMap = useMemo(() => createTwistedNormalMap(), []);

  useEffect(() => {
    return () => {
      normalMap?.dispose();
    };
  }, [normalMap]);

  useFrame(() => {
    if (!wireRef.current || !ferruleRef.current) return;

    // Darken wire when OFF
    const targetWireColor = isOn ? WIRE_COLOR_ON : WIRE_COLOR_OFF;
    const targetFerruleColor = isOn ? FERRULE_COLOR_ON : FERRULE_COLOR_OFF;
    const targetEmissive = isOn ? 0.3 : 0.05;

    wireRef.current.color.lerp(targetWireColor, 0.1);
    wireRef.current.emissiveIntensity += (targetEmissive - wireRef.current.emissiveIntensity) * 0.1;
    ferruleRef.current.color.lerp(targetFerruleColor, 0.1);
  });

  // Sit the cylinder's midpoint half its length above the ball's crown so its
  // bottom end meets the surface. The -0.3 mirrors the ball's Y offset.
  const topY = ballRadius - 0.3 + STRING_LENGTH / 2;

  return (
    <group ref={groupRef} position={[0, topY, 0]}>
      {/* Thin nylon wire - glossy and reflective */}
      <mesh>
        <cylinderGeometry args={[0.0025, 0.0025, STRING_LENGTH, 16]} />
        <meshStandardMaterial
          ref={wireRef}
          color="#f5f5f5"
          roughness={0.1}
          metalness={0.9}
          envMapIntensity={2.5}
          emissive="#e8e8e8"
          emissiveIntensity={0.3}
        />
      </mesh>

      {/* Metal ferrule connection point at top where string meets ball */}
      <mesh position={[0, STRING_LENGTH / 2 + 0.015, 0]}>
        <cylinderGeometry args={[0.015, 0.014, 0.03, 24]} />
        <meshStandardMaterial
          ref={ferruleRef}
          color="#d4af37"
          roughness={0.15}
          metalness={0.95}
          envMapIntensity={1.8}
        />
      </mesh>
    </group>
  );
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

function Lights({ isOn }: LightsProps) {
  const ambientRef = useRef<any>(null);
  const directionalRef = useRef<any>(null);
  const pointRef = useRef<any>(null);

  useFrame(() => {
    if (!ambientRef.current || !directionalRef.current || !pointRef.current) return;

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
  });

  return (
    <>
      <ambientLight ref={ambientRef} intensity={0.3} />
      <directionalLight ref={directionalRef} position={[3, 4, 4]} intensity={1.0} />
      <pointLight ref={pointRef} position={[-3.5, 1.5, 2.5]} intensity={1.2} color="#bcd4ff" />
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
  const rotationRef = useRef(0);
  const [loadHdri, setLoadHdri] = useState(false);
  const [internalIsOn, setInternalIsOn] = useState(true);
  const [showAnimation, setShowAnimation] = useState(true);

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

  useEffect(() => {
    if (isOn) {
      // Delay animation start by 100ms when turning ON
      const timer = setTimeout(() => setShowAnimation(true), 100);
      return () => clearTimeout(timer);
    } else {
      // Animation stops immediately when turning OFF
      setShowAnimation(false);
    }
  }, [isOn]);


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
        <DiscoWallGlow rotationRef={rotationRef} animate={!reducedMotion && showAnimation} />
        <HangingString isOn={isOn} ballRadius={ballRadius} />
        <DiscoBall
          animate={!reducedMotion && isOn}
          isOn={isOn}
          roughness={roughness}
          maxTilt={maxTilt}
          rotationSpeed={rotationSpeed}
          radius={ballRadius}
          rotationRef={rotationRef}
        />
        {/* HDRI swapping with pre-loaded files for instant transitions */}
        {loadHdri && <Environment files={isOn ? hdriPath : '/hdris/dark2.hdr'} />}
        {/* Bloom can't glow over a transparent canvas — its halo has no alpha
            to land on — so the scene paints the page's backdrop colour itself. */}
        <color attach="background" args={[PAGE_BACKGROUND]} />
        <SceneEffects />
      </SceneCanvas>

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
