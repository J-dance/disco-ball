"use client";

import { useEffect, useMemo } from "react";
import { BackSide, BoxGeometry, MeshLambertMaterial } from "three";
import { ROOM } from "@/lib/discoBall";

/**
 * Matte, dark paint. The walls take only the scene's real lights: a faint
 * ambient fill, plus whatever the pin spots throw past the ball. The colour
 * on them comes from the reflected spots and the club's wash glows
 * (ClubEnvironment), which are drawn on top.
 */
const WALL_COLOR = "#3b3632";
/** A shade darker than the walls, like a worn club floor, so the floor/wall edge reads. */
const FLOOR_COLOR = "#2a2521";

/**
 * Faint, dark walls around the ball, so turning the camera shows where the
 * room's corners and edges are instead of an endless field of spots.
 *
 * One box, seen from inside (`BackSide`), sized to `ROOM`, which is the same
 * box the reflected spots are cast onto. Lambert rather than a standard
 * material: even a rough standard surface picks up a bright sheen from the
 * environment at grazing angles, which washed the floor and side walls out to grey.
 *
 * The spots lie exactly on these surfaces, so the walls are pushed back a
 * hair in the depth buffer (`polygonOffset`) to keep the spots from
 * flickering against them.
 */
export function RoomWalls() {
  const geometry = useMemo(() => {
    const width = ROOM.halfWidth * 2;
    const height = ROOM.ceiling - ROOM.floor;
    const depth = ROOM.back - ROOM.front;
    const box = new BoxGeometry(width, height, depth);
    box.translate(0, (ROOM.ceiling + ROOM.floor) / 2, (ROOM.back + ROOM.front) / 2);
    return box;
  }, []);

  // BoxGeometry's face groups run +x, -x, +y, -y, +z, -z, so the floor is index 3.
  const materials = useMemo(() => {
    const make = (color: string) =>
      new MeshLambertMaterial({
        color,
        side: BackSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 4,
      });
    const wall = make(WALL_COLOR);
    const floor = make(FLOOR_COLOR);
    return [wall, wall, wall, floor, wall, wall];
  }, []);

  useEffect(
    () => () => {
      geometry.dispose();
      new Set(materials).forEach((m) => m.dispose());
    },
    [geometry, materials],
  );

  return <mesh geometry={geometry} material={materials} />;
}
