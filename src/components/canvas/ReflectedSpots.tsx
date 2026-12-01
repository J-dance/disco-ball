"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import {
  AdditiveBlending,
  BufferAttribute,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  ShaderMaterial,
} from "three";
import {
  EQUATOR_TILE_COUNT,
  KEY_LIGHT_COLOR,
  KEY_LIGHT_COOL_COLOR,
  KEY_LIGHT_POSITION,
  RING_COUNT,
  ROOM,
  SWAY_PIVOT_Y,
  TILE_GAP_RATIO,
  pseudoRandom,
  ringTileCount,
  stepKeyLightLevel,
  tileCondition,
  tileReflectivityFactor,
  type BallMotion,
} from "@/lib/discoBall";

/**
 * Random per-tile tilt, in radians, applied on top of each tile's ideal
 * direction. Real tiles are glued flat to the ball, so this is small: just
 * enough that the rows of spots waver instead of marching in ruler-straight
 * lines. Raising it scatters the pattern toward pure randomness.
 */
const TILE_TILT_JITTER = 0.035;

/**
 * Half the angle the key light's bulb takes up, as seen from the ball. A true
 * point light would make every spot a sharp image of its tile; a real bulb has
 * size, so spots grow softer and wider the farther they travel.
 */
const SOURCE_HALF_ANGLE = 0.005;

/**
 * Spots hitting a wall at a shallow angle smear into long ellipses. This caps
 * how far, so a spot grazing the floor doesn't turn into a streak across it.
 */
const MAX_STRETCH = 4;

/**
 * Spot radius, in scene units, that renders at full `SPOT_PEAK` brightness.
 * Brightness scales by (REFERENCE_RADIUS / radius)²: a tile reflects a fixed
 * amount of light, so a spot spread over more wall is dimmer per pixel.
 */
const REFERENCE_RADIUS = 0.11;

/** Peak spot brightness, in linear light. Above 1.0 is what makes bloom pick them up. */
const SPOT_PEAK = 1.5;

/**
 * Spots fade in as their tile turns to face the light, over this much of
 * cos(incidence). Without it, spots would pop on and off at the edge of the
 * lit hemisphere.
 */
const TERMINATOR_SOFTNESS = 0.08;

/**
 * Lowest per-tile reflectivity. Each tile gets a value between this and 1, so
 * spots vary in brightness the way real, slightly dull or warped mirrors do,
 * instead of every spot shining identically.
 */
const MIN_REFLECTIVITY = 0.6;

/**
 * How unevenly the spots fade when the light switches, as a share of the fade.
 * The dimmest spots go first and come back last, the way the eye loses faint
 * spots before bright ones as a lamp dims, instead of the wall going dark at once.
 */
const FADE_STAGGER = 0.45;

/** Quad size relative to the spot, leaving room for the soft edge. */
const QUAD_PAD = 1.25;

interface TileData {
  count: number;
  /** Unit vector from the ball's centre to each tile's centre, in the ball's own (unrotated) space. */
  centers: Float32Array;
  /** Each tile's facing direction — `centers` plus its small random tilt. */
  normals: Float32Array;
  /** How much of the light each tile's mirror sends on, 0–1. */
  reflectivity: Float32Array;
  /** 0–1: how early in a switch-off this tile's spot goes out. Dimmer spots go first. */
  fadeOrder: Float32Array;
}

/**
 * Lays out one entry per tile, matching the facet texture exactly.
 *
 * The facet maps are painted onto a `SphereGeometry`, so this follows three's
 * sphere mapping: texture column u maps to longitude φ = u·2π, row v to
 * latitude θ = v·π from the top pole, and a point sits at
 * (−cos φ sin θ, cos θ, sin φ sin θ).
 */
function createTileData(): TileData {
  let count = 0;
  for (let ring = 0; ring < RING_COUNT; ring++) count += ringTileCount(ring);

  const centers = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const reflectivity = new Float32Array(count);
  const fadeOrder = new Float32Array(count);
  let i = 0;

  for (let ring = 0; ring < RING_COUNT; ring++) {
    const tilesInRing = ringTileCount(ring);
    const theta = ((ring + 0.5) / RING_COUNT) * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    for (let col = 0; col < tilesInRing; col++) {
      const phi = ((col + 0.5) / tilesInRing) * Math.PI * 2;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);

      const cx = -cosP * sinT;
      const cy = cosT;
      const cz = sinP * sinT;

      // Tilt along the tile's own surface axes: east–west (tangent) and
      // north–south (bitangent). Seeds are distinct from the facet maps'.
      const tiltT = (pseudoRandom(ring + 71, col + 3) - 0.5) * 2 * TILE_TILT_JITTER;
      const tiltB = (pseudoRandom(ring + 13, col + 59) - 0.5) * 2 * TILE_TILT_JITTER;
      const tx = sinP;
      const tz = cosP;
      const bx = -cosP * cosT;
      const by = -sinT;
      const bz = sinP * cosT;

      let nx = cx + tiltT * tx + tiltB * bx;
      let ny = cy + tiltB * by;
      let nz = cz + tiltT * tz + tiltB * bz;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;

      centers.set([cx, cy, cz], i * 3);
      normals.set([nx, ny, nz], i * 3);
      // Same wear as the facet texture: chipped and tarnished tiles cast dimmer spots.
      const wear = tileReflectivityFactor(tileCondition(ring, col));
      reflectivity[i] = (MIN_REFLECTIVITY + (1 - MIN_REFLECTIVITY) * pseudoRandom(ring + 29, col + 83)) * wear;
      fadeOrder[i] = 0.6 * (1 - reflectivity[i]) + 0.4 * pseudoRandom(ring + 47, col + 151);
      i++;
    }
  }

  return { count, centers, normals, reflectivity, fadeOrder };
}

const vertexShader = /* glsl */ `
  attribute vec3 iCenter;
  attribute vec3 iAxisU;
  attribute vec3 iAxisV;
  attribute float iIntensity;
  attribute float iFadeOrder;

  uniform float uFade;

  varying vec2 vLocal;
  varying float vIntensity;

  void main() {
    // Each spot fades over its own slice of the switch, staggered by its order.
    float stagger = ${FADE_STAGGER.toFixed(3)};
    float fade = clamp((uFade - iFadeOrder * stagger) / (1.0 - stagger), 0.0, 1.0);
    vIntensity = iIntensity * fade;

    // Unlit tiles cast no spot: move the quad outside clip space so it costs
    // no fragments at all.
    if (vIntensity <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vLocal = position.xy * ${QUAD_PAD.toFixed(3)};
    vec3 world = iCenter + iAxisU * vLocal.x + iAxisV * vLocal.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;

  varying vec2 vLocal;
  varying float vIntensity;

  // A softened, slightly squared-off disc. A mirror tile is square, so its
  // reflection keeps a hint of corners; the bulb's size rounds them off.
  float spot(vec2 p, float scale) {
    vec2 a = abs(p) / scale;
    float d = pow(pow(a.x, 2.6) + pow(a.y, 2.6), 1.0 / 2.6);
    return 1.0 - smoothstep(0.5, 1.0, d);
  }

  void main() {
    // Each channel gets a slightly different size, so spots carry a faint
    // warm fringe at their edge, the way light split by the mirror glass does.
    vec3 shape = vec3(spot(vLocal, 1.0), spot(vLocal, 0.975), spot(vLocal, 0.95));
    vec3 light = uColor * shape * vIntensity * ${SPOT_PEAK.toFixed(3)};
    gl_FragColor = vec4(light, 1.0);
  }
`;

interface ReflectedSpotsProps {
  /** The ball's spin and sway this frame, written by DiscoBall, so spots never drift out of sync with it. */
  motionRef: MutableRefObject<BallMotion>;
  ballRadius: number;
  isOn: boolean;
}

/**
 * The spots of light a disco ball throws around a room, computed from the
 * ball rather than faked.
 *
 * Each frame, for every tile: spin it to the ball's current angle, reflect
 * the key light off it, and follow that ray out until it hits a wall of
 * `ROOM`. One spot is drawn where it lands, as one instance of a single
 * shared quad, so the whole field is one draw call.
 *
 * Getting this from geometry is what makes it read as real: spots near the
 * poles circle slowly while those from the equator sweep fast, spots stretch
 * as they cross a wall at a shallow angle, and they bend in perspective as
 * they slide onto the floor and ceiling.
 */
// Allocated once rather than per frame.
const SPOT_COLOR_HOT = new Color(KEY_LIGHT_COLOR);
const SPOT_COLOR_COOL = new Color(KEY_LIGHT_COOL_COLOR);
const swayEuler = new Euler();
const swayMatrix = new Matrix4();

export function ReflectedSpots({ motionRef, ballRadius, isOn }: ReflectedSpotsProps) {
  const invalidate = useThree((state) => state.invalidate);
  const tiles = useMemo(createTileData, []);
  const fadeRef = useRef(isOn ? 1 : 0);

  const { geometry, attributes } = useMemo(() => {
    const geo = new InstancedBufferGeometry();
    geo.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.instanceCount = tiles.count;

    const make = (size: number) => {
      const attr = new InstancedBufferAttribute(new Float32Array(tiles.count * size), size);
      attr.setUsage(DynamicDrawUsage);
      return attr;
    };
    const attrs = { center: make(3), axisU: make(3), axisV: make(3), intensity: make(1) };
    geo.setAttribute("iCenter", attrs.center);
    geo.setAttribute("iAxisU", attrs.axisU);
    geo.setAttribute("iAxisV", attrs.axisV);
    geo.setAttribute("iIntensity", attrs.intensity);
    geo.setAttribute("iFadeOrder", new InstancedBufferAttribute(tiles.fadeOrder, 1));
    return { geometry: geo, attributes: attrs };
  }, [tiles]);

  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          uColor: { value: new Color().lerpColors(SPOT_COLOR_COOL, SPOT_COLOR_HOT, Math.sqrt(fadeRef.current)) },
          uFade: { value: fadeRef.current },
        },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        // A spot's quad faces whichever way its in-wall axes happen to wind,
        // which on the back wall and ceiling is away from the camera.
        side: DoubleSide,
      }),
    [],
  );

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);

  // With `frameloop="demand"` (reduced motion) nothing renders unless asked,
  // so the light switch has to kick off the fade itself.
  useEffect(() => invalidate(), [isOn, invalidate]);

  useFrame((_, delta) => {
    // Same steps as the key light itself (see Lights), so spots and glints
    // dim and warm together.
    fadeRef.current = stepKeyLightLevel(fadeRef.current, isOn, delta);
    if (fadeRef.current !== (isOn ? 1 : 0)) invalidate();
    material.uniforms.uFade.value = fadeRef.current;
    material.uniforms.uColor.value.lerpColors(SPOT_COLOR_COOL, SPOT_COLOR_HOT, Math.sqrt(fadeRef.current));
    // Fully faded: skip the draw call and the per-tile work entirely.
    material.visible = fadeRef.current > 0;
    if (!material.visible) return;

    const [lightX, lightY, lightZ] = KEY_LIGHT_POSITION;
    const motion = motionRef.current;
    const cosA = Math.cos(motion.spin);
    const sinA = Math.sin(motion.spin);
    // The sway swings the whole ball about the pivot above it, the same
    // rotation DiscoBall gives its sway group. Read as a 3×3 (column-major),
    // with the ball's centre carried round the pivot by it.
    const m = swayMatrix.makeRotationFromEuler(swayEuler.set(motion.swayX, 0, motion.swayZ)).elements;
    const ballX = m[4] * -SWAY_PIVOT_Y;
    const ballY = SWAY_PIVOT_Y + m[5] * -SWAY_PIVOT_Y;
    const ballZ = m[6] * -SWAY_PIVOT_Y;
    // Half the edge of one tile's mirror, without its grout.
    const halfTile = ((Math.PI * ballRadius) / EQUATOR_TILE_COUNT) * (1 - 2 * TILE_GAP_RATIO);

    const { centers, normals, reflectivity, count } = tiles;
    const outCenter = attributes.center.array as Float32Array;
    const outU = attributes.axisU.array as Float32Array;
    const outV = attributes.axisV.array as Float32Array;
    const outIntensity = attributes.intensity.array as Float32Array;

    for (let i = 0; i < count; i++) {
      const k = i * 3;

      // Spin into place (the ball's rotation.y), then swing with the sway.
      const sx = (centers[k] * cosA + centers[k + 2] * sinA) * ballRadius;
      const sy = centers[k + 1] * ballRadius;
      const sz = (-centers[k] * sinA + centers[k + 2] * cosA) * ballRadius;
      const snx = normals[k] * cosA + normals[k + 2] * sinA;
      const sny = normals[k + 1];
      const snz = -normals[k] * sinA + normals[k + 2] * cosA;
      const px = ballX + m[0] * sx + m[4] * sy + m[8] * sz;
      const py = ballY + m[1] * sx + m[5] * sy + m[9] * sz;
      const pz = ballZ + m[2] * sx + m[6] * sy + m[10] * sz;
      const nx = m[0] * snx + m[4] * sny + m[8] * snz;
      const ny = m[1] * snx + m[5] * sny + m[9] * snz;
      const nz = m[2] * snx + m[6] * sny + m[10] * snz;

      // Direction from this tile to the light.
      let lx = lightX - px;
      let ly = lightY - py;
      let lz = lightZ - pz;
      const lightDistance = Math.hypot(lx, ly, lz);
      lx /= lightDistance;
      ly /= lightDistance;
      lz /= lightDistance;

      const cosIncidence = nx * lx + ny * ly + nz * lz;
      if (cosIncidence <= 0) {
        outIntensity[i] = 0;
        continue;
      }

      // Mirror reflection of the incoming light about the tile's normal.
      const rx = 2 * cosIncidence * nx - lx;
      const ry = 2 * cosIncidence * ny - ly;
      const rz = 2 * cosIncidence * nz - lz;

      // Nearest wall along the reflected ray. `axis` is the wall's normal axis
      // (0 = x, 1 = y, 2 = z); the ray's own component on it is how squarely it hits.
      let t = Infinity;
      let axis = 2;
      if (rx !== 0) {
        const tx = ((rx > 0 ? ROOM.halfWidth : -ROOM.halfWidth) - px) / rx;
        if (tx < t) { t = tx; axis = 0; }
      }
      if (ry !== 0) {
        const ty = ((ry > 0 ? ROOM.ceiling : ROOM.floor) - py) / ry;
        if (ty < t) { t = ty; axis = 1; }
      }
      if (rz !== 0) {
        const tz = ((rz > 0 ? ROOM.back : ROOM.front) - pz) / rz;
        if (tz < t) { t = tz; axis = 2; }
      }
      if (!Number.isFinite(t)) {
        outIntensity[i] = 0;
        continue;
      }

      const hitX = px + rx * t;
      const hitY = py + ry * t;
      const hitZ = pz + rz * t;

      // A bulb of finite size reflected in a small flat mirror: the beam
      // widens as if it came from the bulb's mirror image, behind the tile,
      // plus the blur from the bulb's own size.
      const radius = (halfTile * (lightDistance + t)) / lightDistance + t * SOURCE_HALF_ANGLE;

      const cosHit = Math.abs(axis === 0 ? rx : axis === 1 ? ry : rz);
      const stretch = Math.min(MAX_STRETCH, 1 / Math.max(cosHit, 1e-3));

      // Spot axes, lying in the wall: U along the ray's direction of travel
      // across the wall (the way the spot smears), V across it.
      let ux = axis === 0 ? 0 : rx;
      let uy = axis === 1 ? 0 : ry;
      let uz = axis === 2 ? 0 : rz;
      const uLen = Math.hypot(ux, uy, uz);
      if (uLen < 1e-5) {
        // Ray hits the wall dead-on: any in-wall direction works.
        ux = axis === 0 ? 0 : 1;
        uy = axis === 0 ? 1 : 0;
        uz = 0;
      } else {
        ux /= uLen;
        uy /= uLen;
        uz /= uLen;
      }
      // V = wall normal × U. The normal is a unit axis, so the cross product
      // reduces to a swizzle.
      let vx: number, vy: number, vz: number;
      if (axis === 0) { vx = 0; vy = -uz; vz = uy; }
      else if (axis === 1) { vx = uz; vy = 0; vz = -ux; }
      else { vx = -uy; vy = ux; vz = 0; }

      const major = radius * stretch;
      outCenter[k] = hitX;
      outCenter[k + 1] = hitY;
      outCenter[k + 2] = hitZ;
      outU[k] = ux * major;
      outU[k + 1] = uy * major;
      outU[k + 2] = uz * major;
      outV[k] = vx * radius;
      outV[k + 1] = vy * radius;
      outV[k + 2] = vz * radius;

      // The tile catches less light as it turns away; that light is then
      // spread over the spot's area on the wall.
      const terminator = Math.min(1, cosIncidence / TERMINATOR_SOFTNESS);
      const spread = (REFERENCE_RADIUS * REFERENCE_RADIUS) / (radius * major);
      outIntensity[i] = terminator * reflectivity[i] * Math.min(1.5, spread);
    }

    attributes.center.needsUpdate = true;
    attributes.axisU.needsUpdate = true;
    attributes.axisV.needsUpdate = true;
    attributes.intensity.needsUpdate = true;
  });

  return <mesh geometry={geometry} material={material} frustumCulled={false} />;
}
