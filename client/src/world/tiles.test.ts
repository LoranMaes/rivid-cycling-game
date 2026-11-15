import { describe, expect, it } from "vitest";
import { tileTriangles } from "./tiles";

/** A flat-ish grid of `cells` by `cells` squares, each `size` metres, two triangles per square. */
function grid(cells: number, size: number): { positions: Float32Array; indices: Uint32Array } {
  const side = cells + 1;
  const positions = new Float32Array(side * side * 3);
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) positions.set([i * size, (i + j) * 0.1, j * size], (j * side + i) * 3);
  }
  const indices: number[] = [];
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * side + i;
      indices.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
    }
  }
  return { positions, indices: Uint32Array.from(indices) };
}

const triangleKeys = (indices: Uint32Array): string[] => {
  const keys: string[] = [];
  for (let i = 0; i < indices.length; i += 3) keys.push(`${indices[i]},${indices[i + 1]},${indices[i + 2]}`);
  return keys.sort();
};

describe("tileTriangles", () => {
  it("keeps a small mesh as one tile", () => {
    const { positions, indices } = grid(4, 10);
    const tiling = tileTriangles(positions, indices, { maxTriangles: 100, minSizeM: 1 });
    expect(tiling.tiles).toHaveLength(1);
    expect(tiling.tiles[0]).toMatchObject({ start: 0, count: indices.length });
  });

  it("splits a large mesh into tiles no larger than the limit, losing no triangle", () => {
    const { positions, indices } = grid(40, 10);
    const tiling = tileTriangles(positions, indices, { maxTriangles: 500, minSizeM: 1 });
    expect(tiling.tiles.length).toBeGreaterThan(4);
    for (const tile of tiling.tiles) expect(tile.count / 3).toBeLessThanOrEqual(500);
    expect(triangleKeys(tiling.indices)).toEqual(triangleKeys(indices));
    // The tiles follow one another and cover every index.
    let next = 0;
    for (const tile of tiling.tiles) {
      expect(tile.start).toBe(next);
      next += tile.count;
    }
    expect(next).toBe(indices.length);
  });

  it("gives each tile a sphere that holds all of its corners", () => {
    const { positions, indices } = grid(40, 10);
    const tiling = tileTriangles(positions, indices, { maxTriangles: 500, minSizeM: 1 });
    for (const tile of tiling.tiles) {
      for (let k = tile.start; k < tile.start + tile.count; k++) {
        const v = (tiling.indices[k] ?? 0) * 3;
        const distance = Math.hypot(
          (positions[v] ?? 0) - tile.centre[0],
          (positions[v + 1] ?? 0) - tile.centre[1],
          (positions[v + 2] ?? 0) - tile.centre[2],
        );
        expect(distance).toBeLessThanOrEqual(tile.radius + 1e-3);
      }
      // And it is a tile, not the whole mesh.
      expect(tile.radius).toBeLessThan(250);
    }
  });

  it("stops splitting at the smallest tile size", () => {
    const { positions, indices } = grid(40, 10);
    const tiling = tileTriangles(positions, indices, { maxTriangles: 10, minSizeM: 200 });
    // 400 m across with 200 m tiles at the smallest: at most a handful, however low the limit.
    expect(tiling.tiles.length).toBeLessThanOrEqual(9);
  });
});
