// Sorts scattered things (rocks, edge blocks) into square cells of ground, so that only the ones
// near the rider need to be handed to the graphics card.

export interface Chunk {
  /** The cell's corner with the lowest coordinates. */
  x: number;
  z: number;
  /** Where this cell's members begin in `order`, and how many there are. */
  start: number;
  count: number;
}

export interface Chunked {
  cellM: number;
  /** Item numbers, reordered so that each cell's members sit together. */
  order: Uint32Array;
  chunks: Chunk[];
}

export function chunkByCell(count: number, x: (i: number) => number, z: (i: number) => number, cellM: number): Chunked {
  const cells = new Map<string, { x: number; z: number; members: number[] }>();
  for (let i = 0; i < count; i++) {
    const cx = Math.floor(x(i) / cellM);
    const cz = Math.floor(z(i) / cellM);
    const key = `${cx},${cz}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { x: cx * cellM, z: cz * cellM, members: [] };
      cells.set(key, cell);
    }
    cell.members.push(i);
  }
  const order = new Uint32Array(count);
  const chunks: Chunk[] = [];
  let next = 0;
  for (const cell of cells.values()) {
    order.set(cell.members, next);
    chunks.push({ x: cell.x, z: cell.z, start: next, count: cell.members.length });
    next += cell.members.length;
  }
  return { cellM, order, chunks };
}

/** The cells any part of which lies within `radiusM` of a point. */
export function chunksNear(chunked: Chunked, x: number, z: number, radiusM: number): Chunk[] {
  const { cellM } = chunked;
  return chunked.chunks.filter((chunk) => {
    const dx = Math.max(chunk.x - x, 0, x - (chunk.x + cellM));
    const dz = Math.max(chunk.z - z, 0, z - (chunk.z + cellM));
    return dx * dx + dz * dz <= radiusM * radiusM;
  });
}
