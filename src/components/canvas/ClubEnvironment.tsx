"use client";

import { Environment, Lightformer } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { AdditiveBlending, Color, Object3D, PlaneGeometry, ShaderMaterial, Vector3 } from "three";
import { ROOM } from "@/lib/discoBall";

/** A light fitting in the room, as the ball reflects it and as it glows on its surface. */
interface Fixture {
  /** Centre of the glowing fitting, on or just inside a wall or the ceiling. */
  position: [number, number, number];
  /** Width and height of the fitting itself. */
  size: [number, number];
  color: string;
  /** Brightness of the fitting in the ball's reflections (linear, so above 1 blooms). */
  glow: number;
  /** Width and height of the pool of light it throws on its own surface. */
  poolSize: [number, number];
  /** Peak brightness of that pool, in linear light. 0 for none. */
  poolGlow: number;
  /** Unit normal of the surface it's on, pointing into the room. */
  facing: [number, number, number];
}

/** Warm brass-shaded wall lights: the one colour in the room besides the pin spot. */
const SCONCE_COLOR = "#ffcf8f";
/** Champagne cove light, hidden along the ceiling's edges. */
const COVE_COLOR = "#ffe2b8";
/** Gold backlight behind the bar. */
const BAR_COLOR = "#ffb768";

function sconce(position: [number, number, number], facing: [number, number, number]): Fixture {
  return { position, size: [0.28, 0.42], color: SCONCE_COLOR, glow: 7, poolSize: [1.4, 3.2], poolGlow: 0.08, facing };
}

/**
 * The room's lighting besides the pin spot: a warm, low-key lounge. Brass
 * sconces in a row down each side wall, cove light along the ceiling's
 * edges, and a gold glow behind the bar. With the lights on, these are what
 * the tiles mirror between glints, so the ball reads as polished silver
 * warmed with gold.
 */
const LOUNGE_FIXTURES: Fixture[] = [
  ...[-5, 0, 5].map((z) => sconce([ROOM.halfWidth - 0.05, 0.9, z], [-1, 0, 0])),
  ...[-5, 0, 5].map((z) => sconce([-ROOM.halfWidth + 0.05, 0.9, z], [1, 0, 0])),
  ...[-3.5, 3.5].map((x) => sconce([x, 0.9, ROOM.front + 0.05], [0, 0, 1])),
  // Cove light washing the ceiling along both long walls.
  ...[-1, 1].map(
    (side): Fixture => ({
      position: [side * (ROOM.halfWidth - 0.8), ROOM.ceiling - 0.05, (ROOM.back + ROOM.front) / 2],
      size: [0.5, ROOM.back - ROOM.front - 2],
      color: COVE_COLOR,
      glow: 1.6,
      poolSize: [2.2, ROOM.back - ROOM.front - 1],
      poolGlow: 0.035,
      facing: [0, -1, 0],
    }),
  ),
  // Gold backlight along the base of the wall behind the ball.
  { position: [0, -2.6, ROOM.back - 0.05], size: [8, 0.35], color: BAR_COLOR, glow: 2.2, poolSize: [12, 2.6], poolGlow: 0.09, facing: [0, 0, -1] },
];

/**
 * With the lights off, the room keeps only a dim work light by the door and
 * an exit sign, so the ball still shows faint shape instead of going black.
 */
const WORK_FIXTURES: Fixture[] = [
  { position: [4.5, 3.2, ROOM.front + 0.05], size: [2.4, 0.9], color: "#ffd9a0", glow: 2.5, poolSize: [0, 0], poolGlow: 0, facing: [0, 0, 1] },
  { position: [-ROOM.halfWidth + 0.05, 2.4, -5.5], size: [0.6, 0.22], color: "#3dff7a", glow: 2, poolSize: [0, 0], poolGlow: 0, facing: [1, 0, 0] },
];

/**
 * Warm charcoal room: the base every tile mirrors when no fitting or glint
 * lands on it. Brighter than the real walls look, so the ball reads as
 * silver between glints rather than a dark sphere.
 */
const ROOM_BOUNCE_COLOR = "#57504a";
const ROOM_BOUNCE_ON = 1.6;
/**
 * How bright each part of the room is in the ball's reflections, relative to
 * the walls. A lit ceiling and a dark floor give the ball a light-to-dark
 * gradient from crown to base, which is what makes polished metal look
 * polished; an even grey all round makes it look matte.
 */
const CEILING_BOUNCE = 1.8;
const WALL_BOUNCE = 0.8;
const FLOOR_BOUNCE = 0.2;
const ROOM_BOUNCE_OFF = 0.22;

/** Per-second rate the pools of light ease on and off at. */
const POOL_FADE_RATE = 6;
/** Pools sit this far off their surface, so the walls never cover them. */
const POOL_OFFSET = 0.03;

function RoomBounce({ intensity }: { intensity: number }) {
  const w = ROOM.halfWidth * 2;
  const h = ROOM.ceiling - ROOM.floor;
  const d = ROOM.back - ROOM.front;
  const midY = (ROOM.ceiling + ROOM.floor) / 2;
  const midZ = (ROOM.back + ROOM.front) / 2;
  return (
    <>
      <Lightformer position={[0, midY, ROOM.back]} scale={[w, h, 1]} color={ROOM_BOUNCE_COLOR} intensity={intensity * WALL_BOUNCE} />
      <Lightformer position={[0, midY, ROOM.front]} scale={[w, h, 1]} color={ROOM_BOUNCE_COLOR} intensity={intensity * WALL_BOUNCE} />
      <Lightformer position={[ROOM.halfWidth, midY, midZ]} scale={[d, h, 1]} color={ROOM_BOUNCE_COLOR} intensity={intensity * WALL_BOUNCE} />
      <Lightformer position={[-ROOM.halfWidth, midY, midZ]} scale={[d, h, 1]} color={ROOM_BOUNCE_COLOR} intensity={intensity * WALL_BOUNCE} />
      <Lightformer position={[0, ROOM.floor, midZ]} scale={[w, d, 1]} color={ROOM_BOUNCE_COLOR} intensity={intensity * FLOOR_BOUNCE} />
      <Lightformer position={[0, ROOM.ceiling, midZ]} scale={[w, d, 1]} color={ROOM_BOUNCE_COLOR} intensity={intensity * CEILING_BOUNCE} />
    </>
  );
}

/** Turns a plane (which faces +z) to lie on a surface and face into the room. */
function poseOnSurface(position: [number, number, number], facing: [number, number, number], offset: number) {
  const normal = new Vector3(...facing);
  const pose = new Object3D();
  pose.position.set(...position).addScaledVector(normal, offset);
  // Along the floor or ceiling, `up` has to be a direction other than the normal itself.
  if (Math.abs(normal.y) > 0.5) pose.up.set(0, 0, 1);
  pose.lookAt(pose.position.clone().add(normal));
  return pose;
}

function FixturePanels({ fixtures }: { fixtures: Fixture[] }) {
  return (
    <>
      {fixtures.map((fixture, i) => {
        const pose = poseOnSurface(fixture.position, fixture.facing, 0);
        return (
          <Lightformer
            key={i}
            position={pose.position}
            rotation={pose.rotation}
            scale={[fixture.size[0], fixture.size[1], 1]}
            color={fixture.color}
            intensity={fixture.glow}
          />
        );
      })}
    </>
  );
}

const poolVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv * 2.0 - 1.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const poolFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uLevel;
  varying vec2 vUv;
  void main() {
    // A soft oval pool, brightest at the fitting and fading to nothing at the quad's edge.
    float r2 = dot(vUv, vUv);
    float pool = exp(-r2 * 3.0) * (1.0 - smoothstep(0.7, 1.0, sqrt(r2)));
    gl_FragColor = vec4(uColor * pool * uLevel, 1.0);
  }
`;

/**
 * The pool of light each fitting throws on its own surface. Drawn as soft
 * additive pools rather than real lights: a light strong enough to warm a
 * wall would also put a large glint on the mirror ball, which already shows
 * each fitting in its reflections.
 */
function LightPools({ isOn }: { isOn: boolean }) {
  const levelRef = useRef(isOn ? 1 : 0);
  const geometry = useMemo(() => new PlaneGeometry(2, 2), []);
  const placed = useMemo(
    () =>
      LOUNGE_FIXTURES.filter((fixture) => fixture.poolGlow > 0).map((fixture) => {
        const pose = poseOnSurface(fixture.position, fixture.facing, POOL_OFFSET);
        pose.scale.set(fixture.poolSize[0] / 2, fixture.poolSize[1] / 2, 1);
        const material = new ShaderMaterial({
          vertexShader: poolVertexShader,
          fragmentShader: poolFragmentShader,
          uniforms: {
            uColor: { value: new Color(fixture.color).multiplyScalar(fixture.poolGlow) },
            uLevel: { value: levelRef.current },
          },
          transparent: true,
          depthWrite: false,
          blending: AdditiveBlending,
        });
        return { pose, material };
      }),
    [],
  );

  useEffect(
    () => () => {
      geometry.dispose();
      placed.forEach(({ material }) => material.dispose());
    },
    [geometry, placed],
  );

  useFrame((_, delta) => {
    const target = isOn ? 1 : 0;
    levelRef.current += (target - levelRef.current) * (1 - Math.exp(-delta * POOL_FADE_RATE));
    placed.forEach(({ material }) => {
      material.uniforms.uLevel.value = levelRef.current;
      material.visible = levelRef.current > 0.002;
    });
  });

  return (
    <>
      {placed.map(({ pose, material }, i) => (
        <mesh
          key={i}
          geometry={geometry}
          material={material}
          position={pose.position}
          quaternion={pose.quaternion}
          scale={pose.scale}
        />
      ))}
    </>
  );
}

interface ClubEnvironmentProps {
  isOn: boolean;
}

/**
 * What the mirror ball reflects, built from glowing panels (drei
 * `Lightformer`s) instead of an HDRI photo, plus the pools of light the
 * fittings throw on the walls and ceiling, so the room matches what the ball
 * shows.
 *
 * Each state gets its own `Environment`, keyed so a switch builds the new one
 * fresh: an environment made from panels is rendered once, when it mounts,
 * which keeps it free per frame.
 */
export function ClubEnvironment({ isOn }: ClubEnvironmentProps) {
  return (
    <>
      {isOn ? (
        <Environment key="lounge" resolution={256}>
          <RoomBounce intensity={ROOM_BOUNCE_ON} />
          <FixturePanels fixtures={LOUNGE_FIXTURES} />
        </Environment>
      ) : (
        <Environment key="work" resolution={128}>
          <RoomBounce intensity={ROOM_BOUNCE_OFF} />
          <FixturePanels fixtures={WORK_FIXTURES} />
        </Environment>
      )}
      <LightPools isOn={isOn} />
    </>
  );
}
