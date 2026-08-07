"use client";

import { Environment } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import { CanvasTexture, Vector2, type Mesh } from "three";
import { DiscoWallGlow } from "@/components/canvas/DiscoWallGlow";
import { SceneCanvas } from "@/components/canvas/SceneCanvas";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { DISCO_BALL_PRESETS, DISCO_BALL_ROTATION_SPEED } from "@/lib/discoBall";

const BALL_RADIUS = 0.8;
const STRING_LENGTH = 2.2;

/** Horizontal tile bands from pole to pole. */
const RING_COUNT = 26;
/** Tiles in the widest band. Bands nearer the poles get proportionally fewer. */
const EQUATOR_TILE_COUNT = 54;
/** Floor so the tiny bands capping each pole don't collapse to a sliver. */
const MIN_TILES_PER_RING = 6;
/** Grout width, as a fraction of each tile's own size. */
const TILE_GAP_RATIO = 0.12;
const TEXTURE_SIZE = 1024;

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
  /** Shared with DiscoWallGlow so the wall's reflected pattern never drifts out of sync with the ball. */
  rotationRef: MutableRefObject<number>;
}

function DiscoBall({ animate, roughness, maxTilt, rotationSpeed, rotationRef }: DiscoBallProps) {
  const groupRef = useRef<any>(null);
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
    if (!groupRef.current) return;
    if (animate) rotationRef.current += delta * rotationSpeed;
    groupRef.current.rotation.y = rotationRef.current;
  });

  return (
    <group ref={groupRef} position={[0, 0, 0]}>
      <mesh>
        <sphereGeometry args={[BALL_RADIUS, 96, 96]} />
        <meshStandardMaterial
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

const cameraStateRef = { pitch: 0, yaw: Math.PI, radius: 6, panX: 0, panY: 0 };

function PanController() {
  const { camera, gl } = useThree();
  const dragRef = useRef({ isDragging: false, startX: 0, startY: 0 });

  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      if (!e.shiftKey) return;
      dragRef.current = { isDragging: true, startX: e.clientX, startY: e.clientY };
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!dragRef.current.isDragging) return;
      const deltaX = e.clientX - dragRef.current.startX;
      const deltaY = e.clientY - dragRef.current.startY;
      cameraStateRef.panX += deltaX * 0.01;
      cameraStateRef.panY -= deltaY * 0.01;
    };

    const handleMouseUp = () => {
      dragRef.current.isDragging = false;
    };

    gl.domElement.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      gl.domElement.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [gl]);

  useFrame(() => {
    const { pitch, yaw, radius, panX, panY } = cameraStateRef;
    const basePosX = radius * Math.sin(yaw) * Math.cos(pitch);
    const basePosY = radius * Math.sin(pitch);
    const basePosZ = radius * Math.cos(yaw) * Math.cos(pitch);

    camera.position.x = basePosX + panX;
    camera.position.y = basePosY + panY;
    camera.position.z = basePosZ;
    camera.lookAt(panX, panY, 0);
  });

  return null;
}

function RotationController() {
  const { camera, gl } = useThree();
  const dragRef = useRef({ isDragging: false, startX: 0, startY: 0 });

  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      dragRef.current = { isDragging: true, startX: e.clientX, startY: e.clientY };
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!dragRef.current.isDragging) return;
      const deltaX = e.clientX - dragRef.current.startX;
      const deltaY = e.clientY - dragRef.current.startY;
      cameraStateRef.yaw += deltaX * 0.005;
      cameraStateRef.pitch += deltaY * 0.005;
      cameraStateRef.pitch = Math.max(-Math.PI / 2.5, Math.min(Math.PI / 2.5, cameraStateRef.pitch));
    };

    const handleMouseUp = () => {
      dragRef.current.isDragging = false;
    };

    gl.domElement.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      gl.domElement.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [gl]);

  useFrame(() => {
    const { pitch, yaw, radius } = cameraStateRef;
    camera.position.x = radius * Math.sin(yaw) * Math.cos(pitch);
    camera.position.y = 0.4 + radius * Math.sin(pitch);
    camera.position.z = radius * Math.cos(yaw) * Math.cos(pitch);
    camera.lookAt(0, -0.3, 0);
  });

  return null;
}

function ZoomController() {
  const { camera, gl } = useThree();
  const zoomRef = useRef(0);

  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomRef.current += e.deltaY * 0.01;
      }
    };

    gl.domElement.addEventListener("wheel", handleWheel, { passive: false });
    return () => gl.domElement.removeEventListener("wheel", handleWheel);
  }, [gl]);

  useFrame(() => {
    if (Math.abs(zoomRef.current) > 0.01) {
      cameraStateRef.radius = Math.max(1, cameraStateRef.radius - zoomRef.current);
      zoomRef.current *= 0.9;
    }
  });

  return null;
}

function HangingString() {
  const mesh = useRef<Mesh>(null);
  // Sit the cylinder's midpoint half its length above the ball's crown so its
  // bottom end meets the surface. The -0.3 mirrors the ball's Y offset.
  const topY = BALL_RADIUS - 0.3 + STRING_LENGTH / 2;

  return (
    <mesh ref={mesh} position={[0, topY, 0]}>
      <cylinderGeometry args={[0.008, 0.008, STRING_LENGTH, 32]} />
      <meshStandardMaterial color="#c0c0c0" roughness={0.3} metalness={0.8} />
    </mesh>
  );
}

interface DiscoBallSceneProps {
  roughness?: number;
  maxTilt?: number;
  rotationSpeed?: number;
  hdriPath?: string;
}

export function DiscoBallScene({
  roughness = DEFAULT_PRESET.roughness,
  maxTilt = DEFAULT_PRESET.maxTilt,
  rotationSpeed = DISCO_BALL_ROTATION_SPEED,
  hdriPath = DEFAULT_PRESET.hdriPath,
}: DiscoBallSceneProps) {
  const reducedMotion = useReducedMotion();
  const rotationRef = useRef(0);

  return (
    <div className="h-full w-full" style={{ display: 'contents' }}>
      <SceneCanvas
        style={{ width: '100vw', height: '100vh', display: 'block' }}
        camera={{ position: [0, 0.4, 6], fov: 42 }}
        frameloop={reducedMotion ? "demand" : "always"}
        fallback={null}
      >
        {/* The ball is fully metallic, so it shows almost no diffuse shading —
            nearly everything visible is a reflection. These lights exist to be
            reflected as glints; the HDRI supplies the broader colour wash. */}
        <PanController />
        <RotationController />
        <ZoomController />
        <ambientLight intensity={0.3} />
        <directionalLight position={[3, 4, 4]} intensity={1.4} />
        <pointLight position={[-3.5, 1.5, 2.5]} intensity={2.4} color="#bcd4ff" />
        <pointLight position={[3, -1, 3]} intensity={2.1} color="#ffe8c2" />
        <DiscoWallGlow rotationRef={rotationRef} animate={!reducedMotion} />
        <HangingString />
        <DiscoBall
          animate={!reducedMotion}
          roughness={roughness}
          maxTilt={maxTilt}
          rotationSpeed={rotationSpeed}
          rotationRef={rotationRef}
        />
        {/* No `background` prop: the HDRI lights the ball but stays invisible,
            keeping the page's flat dark backdrop. */}
        <Environment files={hdriPath} />
      </SceneCanvas>
    </div>
  );
}
