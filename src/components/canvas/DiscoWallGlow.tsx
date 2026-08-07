"use client";

import { useThree, useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import { AdditiveBlending, type Mesh, type ShaderMaterial } from "three";
import { createConcaveRectGeometry } from "@/lib/concaveRectGeometry";

/** Distance from the camera's default orbit position to the wall, in scene units — matches the old partial-sphere's radius so the backdrop sits where it used to. */
const WALL_DISTANCE_FROM_CAMERA = 8;
/** Must match the `camera` fov prop on SceneCanvas — the wall's fill size is derived from it. */
const CAMERA_FOV_DEGREES = 42;
/** Extra size beyond an exact viewport fit, so normal zoom/pan doesn't reveal an edge. */
const WALL_OVERSCAN = 1.3;
/** Bowl curvature as a fraction of the wall's height. */
const WALL_DEPTH_RATIO = 0.8;

interface GlowLayerConfig {
  circleCount: number;
  /** Multiplies `uRotation` when driving each circle's horizontal drift — higher scrolls faster. */
  speedMultiplier: number;
  baseRadius: number;
  sizeVariationRange: [number, number];
  opacityRange: [number, number];
  motionVariationRange: [number, number];
  /** Per-circle hash input is `i * seedScale + seedOffset`; distinct per layer so the two layers don't share a pattern. */
  seedScale: [number, number];
  seedOffset: [number, number];
}

const LAYER1: GlowLayerConfig = {
  circleCount: 140,
  speedMultiplier: 0.5,
  baseRadius: 0.005775,
  sizeVariationRange: [0.6, 1.0],
  opacityRange: [0.25, 0.65],
  motionVariationRange: [0.1, 1.0],
  seedScale: [0.1, 0.3],
  seedOffset: [0, 0],
};

const LAYER2: GlowLayerConfig = {
  circleCount: 100,
  speedMultiplier: 0.68,
  baseRadius: 0.005775,
  sizeVariationRange: [0.6, 1.2],
  opacityRange: [0.7, 1.0],
  motionVariationRange: [0.1, 1.0],
  seedScale: [0.15, 0.35],
  seedOffset: [100, 100],
};

/** Matches the GLSL `random()` this shader used to run per-pixel — now run once per circle, on the CPU, instead. */
function pseudoRandom(x: number, y: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

interface LayerStatics {
  randY: Float32Array;
  baseX: Float32Array;
  motionVariation: Float32Array;
  /** Packed [radius0, opacity0, radius1, opacity1, ...] — neither changes over time, so this uploads to the GPU once. */
  radiusOpacity: Float32Array;
}

/**
 * Every value here used to be recomputed from scratch on every pixel, for
 * every circle, every frame — five `random()` calls (each a `sin` + `fract`)
 * that don't actually depend on pixel position, only on the circle's index.
 * Computing them once here and uploading the result as uniforms turns a
 * per-pixel cost into a per-circle one.
 */
function createLayerStatics(config: GlowLayerConfig): LayerStatics {
  const { circleCount, baseRadius, sizeVariationRange, opacityRange, motionVariationRange, seedScale, seedOffset } = config;
  const [sizeMin, sizeMax] = sizeVariationRange;
  const [opacityMin, opacityMax] = opacityRange;
  const [motionMin, motionMax] = motionVariationRange;

  const randY = new Float32Array(circleCount);
  const baseX = new Float32Array(circleCount);
  const motionVariation = new Float32Array(circleCount);
  const radiusOpacity = new Float32Array(circleCount * 2);

  for (let i = 0; i < circleCount; i++) {
    const seedX = i * seedScale[0] + seedOffset[0];
    const seedY = i * seedScale[1] + seedOffset[1];

    randY[i] = pseudoRandom(seedX + 0.5, seedY + 0.5) * 0.8 - 0.4;
    baseX[i] = pseudoRandom(seedX + 2.5, seedY + 2.5) * 2.4 - 1.2;
    motionVariation[i] = pseudoRandom(seedX + 5.5, seedY + 5.5) * (motionMax - motionMin) + motionMin;

    const sizeVariation = pseudoRandom(seedX + 3.5, seedY + 3.5) * (sizeMax - sizeMin) + sizeMin;
    radiusOpacity[i * 2] = baseRadius * sizeVariation;
    radiusOpacity[i * 2 + 1] = pseudoRandom(seedX + 4.5, seedY + 4.5) * (opacityMax - opacityMin) + opacityMin;
  }

  return { randY, baseX, motionVariation, radiusOpacity };
}

/** The one part of each circle's position that's genuinely animated — written into `centers` in place so the same Float32Array can be reused as the uniform's value every frame. */
function updateLayerCenters(
  centers: Float32Array,
  statics: LayerStatics,
  config: GlowLayerConfig,
  uRotation: number,
  uTime: number,
) {
  const { circleCount, speedMultiplier } = config;
  const { randY, baseX, motionVariation } = statics;

  for (let i = 0; i < circleCount; i++) {
    const raw = -uRotation * speedMultiplier + baseX[i];
    const offset = raw - 2.4 * Math.floor(raw / 2.4) - 1.2;

    const timeDevX = Math.sin(uTime * 0.8 + i * 0.5) * 0.05 * motionVariation[i];
    const timeDevY = Math.cos(uTime * 0.6 + i * 0.7) * 0.012 * motionVariation[i];

    centers[i * 2] = offset + timeDevX;
    centers[i * 2 + 1] = randY[i] + timeDevY;
  }
}

const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = `
  varying vec2 vUv;

  uniform vec2 uCenters1[${LAYER1.circleCount}];
  uniform vec2 uRadiusOpacity1[${LAYER1.circleCount}];
  uniform vec2 uCenters2[${LAYER2.circleCount}];
  uniform vec2 uRadiusOpacity2[${LAYER2.circleCount}];

  float circle(vec2 pos, vec2 center, float radius) {
    float d = length(pos - center);
    return smoothstep(radius + 0.006, radius - 0.006, d);
  }

  void main() {
    vec2 pos = vUv - 0.5;
    pos.x *= 2.0;

    float glow = 0.0;

    for (int i = 0; i < ${LAYER1.circleCount}; i++) {
      glow += circle(pos, uCenters1[i], uRadiusOpacity1[i].x) * uRadiusOpacity1[i].y;
    }

    for (int i = 0; i < ${LAYER2.circleCount}; i++) {
      glow += circle(pos, uCenters2[i], uRadiusOpacity2[i].x) * uRadiusOpacity2[i].y;
    }

    glow = clamp(glow, 0.0, 1.0);
    gl_FragColor = vec4(vec3(1.0) * glow, glow);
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

  const uniforms = useMemo(
    () => ({
      uCenters1: { value: new Float32Array(LAYER1.circleCount * 2) },
      uRadiusOpacity1: { value: layer1Statics.radiusOpacity },
      uCenters2: { value: new Float32Array(LAYER2.circleCount * 2) },
      uRadiusOpacity2: { value: layer2Statics.radiusOpacity },
    }),
    [layer1Statics, layer2Statics],
  );

  useFrame((_, delta) => {
    const material = materialRef.current;
    if (!material) return;

    timeRef.current += delta;

    updateLayerCenters(material.uniforms.uCenters1.value, layer1Statics, LAYER1, rotationRef.current, timeRef.current);
    updateLayerCenters(material.uniforms.uCenters2.value, layer2Statics, LAYER2, rotationRef.current, timeRef.current);
  });

  return (
    <mesh ref={meshRef} position={[0, 0, 2]} scale={[-1, 1, 1]}>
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
  );
}
