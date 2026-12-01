"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import {
  AdditiveBlending,
  BufferAttribute,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  ShaderMaterial,
} from "three";
import {
  FACET_NORMAL_SCALE,
  LAMP_COOL_COLOR,
  LAMP_HOT_COLOR,
  PIN_SPOTS,
  RING_COUNT,
  poseBall,
  ringTileCount,
  stepLampLevel,
  tileGlintTilt,
  type BallMotion,
} from "@/lib/discoBall";

/**
 * How closely, in radians, a tile has to send the pin spot's light at the
 * camera to flash. Wider gives more stars at once: at 0.11 two or three
 * show, each lasting under a second as its tile turns through the angle.
 */
const ACCEPTANCE = 0.11;
/** Stars fainter than this aren't drawn. */
const MIN_WEIGHT = 0.08;
/** Half the length of a full-strength star's rays, in scene units, for a ball of `REFERENCE_BALL_RADIUS`. */
const STAR_SIZE = 0.2;
const REFERENCE_BALL_RADIUS = 0.8;
/**
 * Star brightness at its core, in linear light. Just over 1, so bloom adds
 * only a faint halo instead of a big soft blob.
 */
const STAR_PEAK = 1.6;

interface GlintTileData {
  count: number;
  /** Unit vector from the ball's centre to each tile, in the ball's own space. */
  centers: Float32Array;
  /** Each tile's normal as the facet normal map tilts it: the direction its glint really comes from. */
  glintNormals: Float32Array;
}

/**
 * Every tile's centre and its normal-mapped normal, in the ball's own space.
 *
 * Recreates what three does with the facet normal map on a plain sphere: with
 * no tangents on the geometry, it builds each pixel's tangent frame from how
 * the texture's u and v change across the surface. That frame's two axes are
 * scaled together so the longer is unit length, and u runs a full circle
 * round the ball while v only runs pole to pole, so the u tilt is weakened
 * (to half at the equator). Matching this exactly is what lands each star on
 * a tile the renderer really is lighting up.
 */
function createGlintTiles(maxTilt: number): GlintTileData {
  let count = 0;
  for (let ring = 0; ring < RING_COUNT; ring++) count += ringTileCount(ring);
  const centers = new Float32Array(count * 3);
  const glintNormals = new Float32Array(count * 3);
  let i = 0;

  for (let ring = 0; ring < RING_COUNT; ring++) {
    const tilesInRing = ringTileCount(ring);
    const theta = ((ring + 0.5) / RING_COUNT) * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    // Lengths of the u and v gradients across the surface (u spans 2π of
    // longitude, v spans π of latitude), scaled so the larger is 1.
    const gradU = 1 / (2 * Math.PI * Math.max(sinT, 1e-3));
    const gradV = 1 / Math.PI;
    const larger = Math.max(gradU, gradV);
    const scaleU = (gradU / larger) * FACET_NORMAL_SCALE;
    const scaleV = (gradV / larger) * FACET_NORMAL_SCALE;

    for (let col = 0; col < tilesInRing; col++) {
      const phi = ((col + 0.5) / tilesInRing) * Math.PI * 2;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      // Surface normal, then the directions u (eastward) and v (toward the top pole) run.
      const cx = -cosP * sinT;
      const cy = cosT;
      const cz = sinP * sinT;
      const [tu, tv, tn] = tileGlintTilt(ring, col, maxTilt);
      let nx = sinP * tu * scaleU + cosP * cosT * tv * scaleV + cx * tn;
      let ny = sinT * tv * scaleV + cy * tn;
      let nz = cosP * tu * scaleU - sinP * cosT * tv * scaleV + cz * tn;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      centers.set([cx, cy, cz], i * 3);
      glintNormals.set([nx, ny, nz], i * 3);
      i++;
    }
  }
  return { count, centers, glintNormals };
}

const vertexShader = /* glsl */ `
  attribute vec3 iCenter;
  attribute float iSize;
  attribute float iIntensity;
  attribute vec3 iGel;

  uniform vec3 uLamp;

  varying vec2 vLocal;
  varying float vIntensity;
  varying vec3 vColor;

  void main() {
    vIntensity = iIntensity;
    vColor = uLamp * iGel;
    if (iIntensity <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    // Billboard: grow the quad in view space, so the star always faces the
    // camera with its rays square to the screen, like a lens's star filter.
    vLocal = position.xy;
    vec4 view = viewMatrix * vec4(iCenter, 1.0);
    view.xy += position.xy * iSize;
    gl_Position = projectionMatrix * view;
  }
`;

const fragmentShader = /* glsl */ `
  varying vec2 vLocal;
  varying float vIntensity;
  varying vec3 vColor;

  // One hair-thin ray along x, tapering to nothing at the quad's edge.
  float ray(vec2 p) {
    return exp(-abs(p.y) / 0.012) * pow(max(0.0, 1.0 - abs(p.x)), 4.0);
  }

  void main() {
    vec2 p = vLocal;
    float r2 = dot(p, p);
    float core = exp(-r2 * 90.0) * 1.5;
    float halo = exp(-r2 * 20.0) * 0.1;
    // Four long rays, and four short faint ones on the diagonals.
    float rays = ray(p) + ray(p.yx);
    vec2 d = vec2(p.x + p.y, p.x - p.y) * 0.7071;
    float diagonals = (ray(d * 1.9) + ray(d.yx * 1.9)) * 0.3;
    float star = core + halo + rays + diagonals;
    gl_FragColor = vec4(vColor * star * vIntensity * ${STAR_PEAK.toFixed(3)}, 1.0);
  }
`;

interface GlintStarsProps {
  /** The ball's spin and sway this frame, written by DiscoBall. */
  motionRef: MutableRefObject<BallMotion>;
  ballRadius: number;
  /** The facet normal map's tilt, so the stars match the glints it makes. */
  maxTilt: number;
  isOn: boolean;
}

// Allocated once rather than per frame.
const LAMP_HOT = new Color(LAMP_HOT_COLOR);
const LAMP_COOL = new Color(LAMP_COOL_COLOR);

/**
 * Fine four-point stars on the tiles flashing a pin spot straight at the
 * camera: the sparkle a mirror ball has in photographs and to the eye.
 *
 * Each frame, every tile is posed with the ball, the pin spot is reflected
 * off its normal-mapped surface, and the closer that reflection points at the
 * camera, the brighter and larger its star. As the ball turns, each tile
 * passes through the angle in about a second, so the stars swell and fade on
 * their own, clustered where the ball's highlight is, as on a real ball.
 */
export function GlintStars({ motionRef, ballRadius, maxTilt, isOn }: GlintStarsProps) {
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const tiles = useMemo(() => createGlintTiles(maxTilt), [maxTilt]);
  const levelRef = useRef(isOn ? 1 : 0);

  const { geometry, attributes } = useMemo(() => {
    const instances = tiles.count * PIN_SPOTS.length;
    const geo = new InstancedBufferGeometry();
    geo.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.instanceCount = instances;
    const make = (size: number) => {
      const attr = new InstancedBufferAttribute(new Float32Array(instances * size), size);
      attr.setUsage(DynamicDrawUsage);
      return attr;
    };
    const attrs = { center: make(3), size: make(1), intensity: make(1) };
    geo.setAttribute("iCenter", attrs.center);
    geo.setAttribute("iSize", attrs.size);
    geo.setAttribute("iIntensity", attrs.intensity);
    // Each star takes its lamp's gel colour; instances run lamp by lamp, tile by tile.
    const gels = new Float32Array(instances * 3);
    PIN_SPOTS.forEach((spot, l) => {
      const gel = new Color(spot.gel);
      for (let i = 0; i < tiles.count; i++) gels.set([gel.r, gel.g, gel.b], (l * tiles.count + i) * 3);
    });
    geo.setAttribute("iGel", new InstancedBufferAttribute(gels, 3));
    return { geometry: geo, attributes: attrs };
  }, [tiles]);

  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: { uLamp: { value: new Color().lerpColors(LAMP_COOL, LAMP_HOT, Math.sqrt(levelRef.current)) } },
        transparent: true,
        depthWrite: false,
        // Stars sit on the ball's near side, which nothing covers, and their
        // rays have to reach past its outline rather than be cut off by it.
        depthTest: false,
        blending: AdditiveBlending,
      }),
    [],
  );

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => invalidate(), [isOn, invalidate]);

  useFrame((_, delta) => {
    // Same steps as the pin spots themselves, so the stars die with them.
    levelRef.current = stepLampLevel(levelRef.current, isOn, delta);
    if (levelRef.current !== (isOn ? 1 : 0)) invalidate();
    const level = levelRef.current;
    material.uniforms.uLamp.value.lerpColors(LAMP_COOL, LAMP_HOT, Math.sqrt(level));
    // A star needs a glint far brighter than its surroundings, so stars die
    // well before the lamp does: cubed, they're nearly gone by half power.
    const sparkle = level * level * level;
    material.visible = sparkle > 0.002;
    if (!material.visible) return;

    const { cosSpin, sinSpin, sway: m, centerX, centerY, centerZ } = poseBall(motionRef.current);
    const camX = camera.position.x;
    const camY = camera.position.y;
    const camZ = camera.position.z;
    const size = STAR_SIZE * (ballRadius / REFERENCE_BALL_RADIUS);
    const { centers, glintNormals, count } = tiles;
    const outCenter = attributes.center.array as Float32Array;
    const outSize = attributes.size.array as Float32Array;
    const outIntensity = attributes.intensity.array as Float32Array;
    const invAcceptance2 = 1 / (ACCEPTANCE * ACCEPTANCE);

    for (let i = 0; i < count; i++) {
      const k = i * 3;
      // Pose the tile's centre, surface normal and glint normal with the ball.
      const sx = centers[k] * cosSpin + centers[k + 2] * sinSpin;
      const sy = centers[k + 1];
      const sz = -centers[k] * sinSpin + centers[k + 2] * cosSpin;
      const ux = m[0] * sx + m[4] * sy + m[8] * sz;
      const uy = m[1] * sx + m[5] * sy + m[9] * sz;
      const uz = m[2] * sx + m[6] * sy + m[10] * sz;
      const px = centerX + ux * ballRadius;
      const py = centerY + uy * ballRadius;
      const pz = centerZ + uz * ballRadius;

      // Toward the camera. A tile on the far side, or right at the outline,
      // can't be seen flashing however its glass is tilted.
      let vx = camX - px;
      let vy = camY - py;
      let vz = camZ - pz;
      const viewLength = Math.hypot(vx, vy, vz);
      vx /= viewLength;
      vy /= viewLength;
      vz /= viewLength;
      const facing = ux * vx + uy * vy + uz * vz;

      const gx0 = glintNormals[k] * cosSpin + glintNormals[k + 2] * sinSpin;
      const gy0 = glintNormals[k + 1];
      const gz0 = -glintNormals[k] * sinSpin + glintNormals[k + 2] * cosSpin;
      const gx = m[0] * gx0 + m[4] * gy0 + m[8] * gz0;
      const gy = m[1] * gx0 + m[5] * gy0 + m[9] * gz0;
      const gz = m[2] * gx0 + m[6] * gy0 + m[10] * gz0;

      for (let l = 0; l < PIN_SPOTS.length; l++) {
        const j = l * count + i;
        outIntensity[j] = 0;
        if (facing < 0.05) continue;

        const [lampX, lampY, lampZ] = PIN_SPOTS[l].position;
        let lx = lampX - px;
        let ly = lampY - py;
        let lz = lampZ - pz;
        const lampDistance = Math.hypot(lx, ly, lz);
        lx /= lampDistance;
        ly /= lampDistance;
        lz /= lampDistance;
        // The tile's own face has to catch the lamp, not just its tilted glass.
        const lit = ux * lx + uy * ly + uz * lz;
        const cosIncidence = gx * lx + gy * ly + gz * lz;
        if (lit <= 0 || cosIncidence <= 0) continue;

        // Mirror the lamp about the glint normal and see how near the camera it points.
        const rx = 2 * cosIncidence * gx - lx;
        const ry = 2 * cosIncidence * gy - ly;
        const rz = 2 * cosIncidence * gz - lz;
        const cosAlign = Math.min(1, rx * vx + ry * vy + rz * vz);
        const weight = Math.exp(-2 * (1 - cosAlign) * invAcceptance2);
        if (weight < MIN_WEIGHT) continue;

        const o = j * 3;
        // Just off the glass, so the star centres on the tile, not inside the ball.
        outCenter[o] = px + ux * 0.01;
        outCenter[o + 1] = py + uy * 0.01;
        outCenter[o + 2] = pz + uz * 0.01;
        outSize[j] = size * (0.35 + 0.65 * weight);
        outIntensity[j] = sparkle * weight * Math.min(1, lit / 0.1) * (PIN_SPOTS[l].intensity / 40);
      }
    }

    attributes.center.needsUpdate = true;
    attributes.size.needsUpdate = true;
    attributes.intensity.needsUpdate = true;
  });

  return <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={10} />;
}
