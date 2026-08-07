"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type MutableRefObject } from "react";
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, Vector2, Vector3, type Mesh, type ShaderMaterial } from "three";

function createPartialSphereGeometry(
  radius: number,
  phiStart: number,
  phiLength: number,
  thetaStart: number,
  thetaLength: number,
  widthSegments: number,
  heightSegments: number
) {
  const vertices: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];

  // Generate vertices on spherical surface
  for (let y = 0; y <= heightSegments; y++) {
    const theta = thetaStart + (y / heightSegments) * thetaLength;
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);

    for (let x = 0; x <= widthSegments; x++) {
      const phi = phiStart + (x / widthSegments) * phiLength;
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);

      // Position on sphere
      const vx = radius * cosPhi * sinTheta;
      const vy = radius * cosTheta;
      const vz = radius * sinPhi * sinTheta;

      vertices.push(vx, vy, vz);
      uvs.push(x / widthSegments, y / heightSegments);
    }
  }

  // Create indices (triangles)
  for (let y = 0; y < heightSegments; y++) {
    for (let x = 0; x < widthSegments; x++) {
      const a = y * (widthSegments + 1) + x;
      const b = y * (widthSegments + 1) + x + 1;
      const c = (y + 1) * (widthSegments + 1) + x;
      const d = (y + 1) * (widthSegments + 1) + x + 1;

      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(vertices), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1));
  geometry.computeVertexNormals();

  return geometry;
}

const ANIMATION_LAYERS = {
  layer1: {
    circleCount: 80,
    speedMultiplier: 0.50,
    baseRadius: 0.005775,
    sizeVariationRange: [0.6, 1.0],
    opacityRange: [0.25, 0.65],
    motionVariationRange: [0.1, 1.0],
  },
  layer2: {
    circleCount: 60,
    speedMultiplier: 0.68,
    baseRadius: 0.005775,
    sizeVariationRange: [0.6, 1.2],
    opacityRange: [0.7, 1.0],
    motionVariationRange: [0.1, 1.0],
  },
};

const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uRotation;

  float random(vec2 st) {
    return fract(sin(dot(st.xy, vec2(12.9898, 78.233))) * 43758.5453);
  }

  float circle(vec2 pos, vec2 center, float radius) {
    float d = length(pos - center);
    return smoothstep(radius + 0.006, radius - 0.006, d);
  }

  void main() {
    vec2 pos = vUv - 0.5;
    pos.x *= 2.0;

    float glow = 0.0;

    // Layer 1: Slower, more faded
    for(int i = 0; i < 80; i++) {
      vec2 seed = vec2(float(i) * 0.1, float(i) * 0.3);

      float randY = random(seed + vec2(0.5)) * 0.8 - 0.4;
      float baseX = random(seed + vec2(2.5)) * 2.4 - 1.2;
      float offset = mod(-uRotation * 0.50 + baseX, 2.4) - 1.2;

      float motionVariation = random(seed + vec2(5.5)) * 0.9 + 0.1;
      float timeDevX = sin(uTime * 0.8 + float(i) * 0.5) * 0.05 * motionVariation;
      float timeDevY = cos(uTime * 0.6 + float(i) * 0.7) * 0.012 * motionVariation;

      float sizeVariation = random(seed + vec2(3.5)) * 0.4 + 0.6;
      float radius = 0.005775 * sizeVariation;

      float opacityVariation = random(seed + vec2(4.5)) * 0.4 + 0.25;

      vec2 center = vec2(offset + timeDevX, randY + timeDevY);
      glow += circle(pos, center, radius) * opacityVariation;
    }

    // Layer 2: Faster, crisper, fewer circles
    for(int i = 0; i < 60; i++) {
      vec2 seed = vec2(float(i) * 0.15 + 100.0, float(i) * 0.35 + 100.0);

      float randY = random(seed + vec2(0.5)) * 0.8 - 0.4;
      float baseX = random(seed + vec2(2.5)) * 2.4 - 1.2;
      float offset = mod(-uRotation * 0.68 + baseX, 2.4) - 1.2;

      float motionVariation = random(seed + vec2(5.5)) * 0.9 + 0.1;
      float timeDevX = sin(uTime * 0.8 + float(i) * 0.5) * 0.05 * motionVariation;
      float timeDevY = cos(uTime * 0.6 + float(i) * 0.7) * 0.012 * motionVariation;

      float sizeVariation = random(seed + vec2(3.5)) * 0.6 + 0.6;
      float radius = 0.005775 * sizeVariation;

      float opacityVariation = random(seed + vec2(4.5)) * 0.3 + 0.7;

      vec2 center = vec2(offset + timeDevX, randY + timeDevY);
      glow += circle(pos, center, radius) * opacityVariation;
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

  const geometry = useMemo(
    () => createPartialSphereGeometry(8, -Math.PI / 3, Math.PI * 2 / 3, 0, Math.PI, 32, 32),
    [],
  );

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uRotation: { value: 0 },
    }),
    [],
  );

  useFrame((_, delta) => {
    const material = materialRef.current;
    if (!material) return;

    material.uniforms.uRotation.value = rotationRef.current;
    material.uniforms.uTime.value += delta;
  });

  return (
    <mesh ref={meshRef} position={[0, 0, 2]} rotation={[Math.PI / 2, Math.PI / 2 + Math.PI, Math.PI / 2]}>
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
