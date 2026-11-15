// Soft shapes for the cockpit: hands, sleeves, rubber hoods, the forged stem.
//
// Such things have no hard edges, and where two parts meet they flow into each other. Building
// them from tubes and boxes shows every seam. Instead each is described as a distance: for any
// point in space, how far it is from the surface (negative inside). Rounded parts are easy to
// write that way and can be melted together, and the surface is then found once, when the
// cockpit is made, and turned into triangles.

export type Vec3 = [x: number, y: number, z: number];
/** Distance from a point to a surface, in metres: negative inside. */
export type Field = (x: number, y: number, z: number) => number;

/** A ball. */
export function ball(centre: Vec3, radius: number): Field {
  const [cx, cy, cz] = centre;
  return (x, y, z) => Math.hypot(x - cx, y - cy, z - cz) - radius;
}

/** A rounded rod from a to b, as thick as ra at one end and rb at the other. */
export function rod(a: Vec3, b: Vec3, ra: number, rb = ra): Field {
  const [ax, ay, az] = a;
  const bx = b[0] - ax;
  const by = b[1] - ay;
  const bz = b[2] - az;
  const l2 = bx * bx + by * by + bz * bz;
  if (l2 < 1e-12) return ball(a, Math.max(ra, rb));
  const rr = ra - rb;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  return (x, y, z) => {
    const px = x - ax;
    const py = y - ay;
    const pz = z - az;
    const along = px * bx + py * by + pz * bz;
    const past = along - l2;
    const qx = px * l2 - bx * along;
    const qy = py * l2 - by * along;
    const qz = pz * l2 - bz * along;
    const x2 = qx * qx + qy * qy + qz * qz;
    const y2 = along * along * l2;
    const z2 = past * past * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(past) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - rb;
    if (Math.sign(along) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - ra;
    return (Math.sqrt(x2 * a2 * il2) + along * rr) * il2 - ra;
  };
}

/** Three directions at right angles: the way a box or a squashed shape is turned. */
export interface Frame {
  origin: Vec3;
  x: Vec3;
  y: Vec3;
  z: Vec3;
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const size = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / size, a[1] / size, a[2] / size];
};

/** A frame at a point whose z runs along `forward` and whose y is as near to `up` as that allows. */
export function frameAlong(origin: Vec3, forward: Vec3, up: Vec3 = [0, 1, 0]): Frame {
  const z = unit(forward);
  const x = unit(cross(up, z));
  return { origin, x, y: cross(z, x), z };
}

/** A box with rounded edges, turned to a frame. `half` is half its size along the frame's x, y and z. */
export function roundedBox(frame: Frame, half: Vec3, round: number): Field {
  const { origin, x: fx, y: fy, z: fz } = frame;
  return (x, y, z) => {
    const px = x - origin[0];
    const py = y - origin[1];
    const pz = z - origin[2];
    const qx = Math.abs(px * fx[0] + py * fx[1] + pz * fx[2]) - half[0] + round;
    const qy = Math.abs(px * fy[0] + py * fy[1] + pz * fy[2]) - half[1] + round;
    const qz = Math.abs(px * fz[0] + py * fz[1] + pz * fz[2]) - half[2] + round;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - round;
  };
}

/**
 * A shape squashed along a frame's axes: `scale` below 1 makes it thinner that way. The distance
 * is no longer exact, only never too large, which is what finding the surface needs.
 */
export function squashed(field: Field, frame: Frame, scale: Vec3): Field {
  const { origin, x: fx, y: fy, z: fz } = frame;
  const least = Math.min(scale[0], scale[1], scale[2]);
  return (x, y, z) => {
    const px = x - origin[0];
    const py = y - origin[1];
    const pz = z - origin[2];
    const u = (px * fx[0] + py * fx[1] + pz * fx[2]) / scale[0];
    const v = (px * fy[0] + py * fy[1] + pz * fy[2]) / scale[1];
    const w = (px * fz[0] + py * fz[1] + pz * fz[2]) / scale[2];
    return field(origin[0] + u * fx[0] + v * fy[0] + w * fz[0], origin[1] + u * fx[1] + v * fy[1] + w * fz[1], origin[2] + u * fx[2] + v * fy[2] + w * fz[2]) * least;
  };
}

/** Several shapes melted into one. `blend` is how wide the fillet between them is, in metres. */
export function melt(blend: number, ...fields: Field[]): Field {
  if (blend <= 0) return (x, y, z) => fields.reduce((least, field) => Math.min(least, field(x, y, z)), Infinity);
  return (x, y, z) => {
    let d = Infinity;
    for (const field of fields) {
      const e = field(x, y, z);
      if (d === Infinity) {
        d = e;
        continue;
      }
      const h = Math.max(blend - Math.abs(d - e), 0) / blend;
      d = Math.min(d, e) - h * h * blend * 0.25;
    }
    return d;
  };
}

/** The triangles of a surface: three numbers per corner, three corners per triangle. */
export interface Shell {
  positions: number[];
  normals: number[];
  indices: number[];
}

/** Cells are tested for the surface in blocks this many across, so empty space costs almost nothing. */
const BLOCK = 4;

/**
 * Finds the surface of a field inside a box and returns it as triangles.
 *
 * Space is cut into cubes of `cell` metres. Every cube the surface passes through gets one corner
 * of the mesh, placed at the average of where the surface crosses the cube's edges; corners of
 * neighbouring cubes are joined. (This is known as surface nets.) It gives even, well-shaped
 * triangles for round things. Normals come from the field itself, so the shading is smooth however
 * coarse the cubes are.
 */
export function shellOf(field: Field, min: Vec3, max: Vec3, cell: number): Shell {
  const nx = Math.max(Math.ceil((max[0] - min[0]) / cell), 1);
  const ny = Math.max(Math.ceil((max[1] - min[1]) / cell), 1);
  const nz = Math.max(Math.ceil((max[2] - min[2]) / cell), 1);
  const px = nx + 1;
  const py = ny + 1;
  const pz = nz + 1;
  const values = new Float32Array(px * py * pz).fill(Number.NaN);
  const at = (i: number, j: number, k: number): number => i + px * (j + py * k);

  // Only blocks the surface can reach are sampled. A field's value is never more than the true
  // distance, so a block whose centre is further from the surface than its own corners is empty.
  const reach = (Math.sqrt(3) * BLOCK * cell) / 2 + cell;
  for (let bk = 0; bk < nz; bk += BLOCK) {
    for (let bj = 0; bj < ny; bj += BLOCK) {
      for (let bi = 0; bi < nx; bi += BLOCK) {
        const centre = field(min[0] + (bi + BLOCK / 2) * cell, min[1] + (bj + BLOCK / 2) * cell, min[2] + (bk + BLOCK / 2) * cell);
        if (Math.abs(centre) > reach * 1.35) continue;
        for (let k = bk; k <= Math.min(bk + BLOCK, nz); k++) {
          for (let j = bj; j <= Math.min(bj + BLOCK, ny); j++) {
            for (let i = bi; i <= Math.min(bi + BLOCK, nx); i++) {
              const index = at(i, j, k);
              if (Number.isNaN(values[index] ?? 0)) values[index] = field(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
            }
          }
        }
      }
    }
  }

  const positions: number[] = [];
  const cornerOf = new Int32Array(nx * ny * nz).fill(-1);
  const cellAt = (i: number, j: number, k: number): number => i + nx * (j + ny * k);
  /** The eight corners of a cube, and the twelve edges between them. */
  const CORNERS: Vec3[] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const EDGES: [number, number][] = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const corner = new Float64Array(8);
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        let inside = 0;
        let known = true;
        for (let c = 0; c < 8; c++) {
          const offset = CORNERS[c] ?? [0, 0, 0];
          const value = values[at(i + offset[0], j + offset[1], k + offset[2])] ?? Number.NaN;
          if (Number.isNaN(value)) known = false;
          corner[c] = value;
          if (value < 0) inside++;
        }
        if (!known || inside === 0 || inside === 8) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let crossings = 0;
        for (const [a, b] of EDGES) {
          const va = corner[a] ?? 0;
          const vb = corner[b] ?? 0;
          if (va < 0 === vb < 0) continue;
          const t = va / (va - vb);
          const ca = CORNERS[a] ?? [0, 0, 0];
          const cb = CORNERS[b] ?? [0, 0, 0];
          sx += ca[0] + (cb[0] - ca[0]) * t;
          sy += ca[1] + (cb[1] - ca[1]) * t;
          sz += ca[2] + (cb[2] - ca[2]) * t;
          crossings++;
        }
        cornerOf[cellAt(i, j, k)] = positions.length / 3;
        positions.push(min[0] + (i + sx / crossings) * cell, min[1] + (j + sy / crossings) * cell, min[2] + (k + sz / crossings) * cell);
      }
    }
  }

  // The field's slope at each corner points straight out of the surface.
  const normals: number[] = [];
  const e = cell * 0.25;
  for (let v = 0; v < positions.length; v += 3) {
    const x = positions[v] ?? 0;
    const y = positions[v + 1] ?? 0;
    const z = positions[v + 2] ?? 0;
    const n = unit([field(x + e, y, z) - field(x - e, y, z), field(x, y + e, z) - field(x, y - e, z), field(x, y, z + e) - field(x, y, z - e)]);
    normals.push(n[0], n[1], n[2]);
  }

  // Every edge of the grid that the surface crosses is shared by four cubes: their corners make a square.
  const indices: number[] = [];
  const square = (a: number, b: number, c: number, d: number): void => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    // Wound so that it faces the way its corners' normals point.
    const p = (v: number, axis: number): number => positions[v * 3 + axis] ?? 0;
    const u: Vec3 = [p(b, 0) - p(a, 0), p(b, 1) - p(a, 1), p(b, 2) - p(a, 2)];
    const w: Vec3 = [p(d, 0) - p(a, 0), p(d, 1) - p(a, 1), p(d, 2) - p(a, 2)];
    const face = cross(u, w);
    const out = face[0] * (normals[a * 3] ?? 0) + face[1] * (normals[a * 3 + 1] ?? 0) + face[2] * (normals[a * 3 + 2] ?? 0);
    if (out >= 0) indices.push(a, b, c, a, c, d);
    else indices.push(a, c, b, a, d, c);
  };
  const cornerIn = (i: number, j: number, k: number): number =>
    i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : (cornerOf[cellAt(i, j, k)] ?? -1);
  const crossed = (a: number, b: number): boolean => !Number.isNaN(a) && !Number.isNaN(b) && a < 0 !== b < 0;
  for (let k = 0; k < pz; k++) {
    for (let j = 0; j < py; j++) {
      for (let i = 0; i < px; i++) {
        const here = values[at(i, j, k)] ?? Number.NaN;
        if (Number.isNaN(here)) continue;
        if (i < nx && crossed(here, values[at(i + 1, j, k)] ?? Number.NaN)) {
          square(cornerIn(i, j - 1, k - 1), cornerIn(i, j, k - 1), cornerIn(i, j, k), cornerIn(i, j - 1, k));
        }
        if (j < ny && crossed(here, values[at(i, j + 1, k)] ?? Number.NaN)) {
          square(cornerIn(i - 1, j, k - 1), cornerIn(i, j, k - 1), cornerIn(i, j, k), cornerIn(i - 1, j, k));
        }
        if (k < nz && crossed(here, values[at(i, j, k + 1)] ?? Number.NaN)) {
          square(cornerIn(i - 1, j - 1, k), cornerIn(i, j - 1, k), cornerIn(i, j, k), cornerIn(i - 1, j, k));
        }
      }
    }
  }
  return { positions, normals, indices };
}

/** A round bar with flat ends from a to b, the rims of the ends rounded by `round`. */
export function puck(a: Vec3, b: Vec3, radius: number, round = 0): Field {
  const axis = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  const mz = (a[2] + b[2]) / 2;
  return (x, y, z) => {
    const px = x - mx;
    const py = y - my;
    const pz = z - mz;
    const along = px * axis[0] + py * axis[1] + pz * axis[2];
    const out = Math.sqrt(Math.max(px * px + py * py + pz * pz - along * along, 0));
    const dr = out - radius + round;
    const dh = Math.abs(along) - length / 2 + round;
    return Math.hypot(Math.max(dr, 0), Math.max(dh, 0)) + Math.min(Math.max(dr, dh), 0) - round;
  };
}
