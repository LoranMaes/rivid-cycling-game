// Cuts the island's one big mesh into tiles, so the renderer can skip the ones out of view.
//
// The triangles are dense along the roads and sparse elsewhere, so tiles are found by splitting:
// a square of ground is cut in four for as long as it holds too many triangles. That gives small
// tiles where there is a lot to draw and a few large ones for the rest of the island.

export interface Tile {
  /** Where this tile's indices begin in the reordered index list, and how many there are. */
  start: number;
  count: number;
  /** A sphere that holds every corner of the tile's triangles. */
  centre: [x: number, y: number, z: number];
  radius: number;
}

export interface Tiling {
  /** The mesh's indices, reordered so that each tile's triangles sit together. */
  indices: Uint32Array;
  tiles: Tile[];
}

export interface TilingOptions {
  /** A square with more triangles than this is split, unless that would make tiles smaller than `minSizeM`. */
  maxTriangles?: number;
  minSizeM?: number;
}

/**
 * @param positions x, y, z per vertex (y up)
 * @param indices three per triangle
 */
export function tileTriangles(positions: Float32Array, indices: Uint32Array, options: TilingOptions = {}): Tiling {
  const { maxTriangles = 30_000, minSizeM = 250 } = options;
  const triangleCount = Math.floor(indices.length / 3);
  const at = (vertex: number, axis: number): number => positions[vertex * 3 + axis] ?? 0;

  // Each triangle belongs to the square its middle falls in.
  const middleX = new Float32Array(triangleCount);
  const middleZ = new Float32Array(triangleCount);
  let minX = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let t = 0; t < triangleCount; t++) {
    const [a = 0, b = 0, c = 0] = indices.subarray(t * 3, t * 3 + 3);
    const x = (at(a, 0) + at(b, 0) + at(c, 0)) / 3;
    const z = (at(a, 2) + at(b, 2) + at(c, 2)) / 3;
    middleX[t] = x;
    middleZ[t] = z;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }

  const out = new Uint32Array(triangleCount * 3);
  const tiles: Tile[] = [];
  let written = 0;

  function emit(triangles: Uint32Array): void {
    const start = written;
    const low = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
    const high = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (const t of triangles) {
      for (let corner = 0; corner < 3; corner++) {
        const vertex = indices[t * 3 + corner] ?? 0;
        out[written++] = vertex;
        for (let axis = 0; axis < 3; axis++) {
          const value = at(vertex, axis);
          if (value < (low[axis] ?? 0)) low[axis] = value;
          if (value > (high[axis] ?? 0)) high[axis] = value;
        }
      }
    }
    const centre: Tile["centre"] = [
      ((low[0] ?? 0) + (high[0] ?? 0)) / 2,
      ((low[1] ?? 0) + (high[1] ?? 0)) / 2,
      ((low[2] ?? 0) + (high[2] ?? 0)) / 2,
    ];
    let reach = 0;
    for (let k = start; k < written; k++) {
      const vertex = out[k] ?? 0;
      reach = Math.max(reach, (at(vertex, 0) - centre[0]) ** 2 + (at(vertex, 1) - centre[1]) ** 2 + (at(vertex, 2) - centre[2]) ** 2);
    }
    tiles.push({ start, count: written - start, centre, radius: Math.sqrt(reach) });
  }

  function split(triangles: Uint32Array, x0: number, z0: number, size: number): void {
    if (triangles.length === 0) return;
    const half = size / 2;
    if (triangles.length <= maxTriangles || half < minSizeM) {
      emit(triangles);
      return;
    }
    const quadrant = (t: number): number =>
      ((middleX[t] ?? 0) >= x0 + half ? 1 : 0) + ((middleZ[t] ?? 0) >= z0 + half ? 2 : 0);
    const counts = [0, 0, 0, 0];
    for (const t of triangles) counts[quadrant(t)] = (counts[quadrant(t)] ?? 0) + 1;
    const parts = counts.map((count) => new Uint32Array(count));
    const filled = [0, 0, 0, 0];
    for (const t of triangles) {
      const q = quadrant(t);
      const part = parts[q];
      if (part) part[filled[q] ?? 0] = t;
      filled[q] = (filled[q] ?? 0) + 1;
    }
    parts.forEach((part, q) => split(part, x0 + (q & 1 ? half : 0), z0 + (q & 2 ? half : 0), half));
  }

  if (triangleCount > 0) {
    const everything = Uint32Array.from({ length: triangleCount }, (_, t) => t);
    // A hair larger than the mesh, so triangles on the far edges fall inside.
    split(everything, minX, minZ, Math.max(maxX - minX, maxZ - minZ) * 1.0001 + 1e-3);
  }
  return { indices: out, tiles };
}
