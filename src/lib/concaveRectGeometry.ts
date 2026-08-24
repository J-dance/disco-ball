import { BufferGeometry, Float32BufferAttribute } from "three";

export interface ConcaveRectGeometryOptions {
  /** Plane width, in scene units. */
  width: number;
  /** Plane height, in scene units. */
  height: number;
  /** How far the center bows away from the camera, in scene units. */
  depth: number;
  /** Grid subdivisions along X. Detail comes from the tile textures, not the mesh, so this can stay modest. */
  segmentsX?: number;
  /** Grid subdivisions along Y. */
  segmentsY?: number;
}

/**
 * A rectangular plane that bows away from the camera like the inside of a
 * dish, built as a custom vertex grid rather than `PlaneGeometry` (which is
 * flat) or `SphereGeometry` (which spends most of its vertices off-screen
 * behind the rectangle the viewport actually shows).
 *
 * The curve is parabolic — z falls off with distance² from center — rather
 * than spherical, since a paraboloid stays well-defined for any width/height
 * ratio. A sphere's curvature would have to be unevenly clipped to fit a
 * wide-screen aspect, distorting the edges.
 */
export function createConcaveRectGeometry({
  width,
  height,
  depth,
  segmentsX = 24,
  segmentsY = 18,
}: ConcaveRectGeometryOptions): BufferGeometry {
  const vertexCountX = segmentsX + 1;
  const vertexCountY = segmentsY + 1;
  const halfWidth = width / 2;
  const halfHeight = height / 2;

  const positions: number[] = [];
  const uvs: number[] = [];

  // Normalizing against the larger of the two half-extents (rather than each
  // axis's own half-extent) gives both axes the same physical curvature rate.
  // Normalizing per-axis instead would force whichever axis is shorter to
  // reach full depth over a much smaller physical span — on a narrow portrait
  // viewport that makes the sides curve in sharply, crowding the foreground.
  const halfExtent = Math.max(halfWidth, halfHeight);

  for (let row = 0; row < vertexCountY; row++) {
    const v = row / segmentsY;
    const y = (v - 0.5) * height;
    const ny = y / halfExtent;

    for (let col = 0; col < vertexCountX; col++) {
      const u = col / segmentsX;
      const x = (u - 0.5) * width;
      const nx = x / halfExtent;

      const z = -depth * (nx * nx + ny * ny);

      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const indices: number[] = [];
  for (let row = 0; row < segmentsY; row++) {
    for (let col = 0; col < segmentsX; col++) {
      const a = row * vertexCountX + col;
      const b = a + 1;
      const c = a + vertexCountX;
      const d = c + 1;
      // Winding order matters here: (a,b,c)/(b,d,c) is what makes the front
      // face normal point toward +z, i.e. toward the camera.
      indices.push(a, b, c, b, d, c);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();

  return geometry;
}
