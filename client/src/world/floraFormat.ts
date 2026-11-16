// Reads the files the plants come in: where each one stands (tools/world/flora.py writes
// world/flora.json and flora.bin) and what each kind looks like (tools/assets/models.py writes
// assets/flora/flora.json, models.bin and the textures).

/** The version of both flora.json files this client reads. */
export const FLORA_VERSION = 1;

/** client/public/world/flora.json */
export interface PlantsInfo {
  version: number;
  file: string;
  count: number;
  /** Bytes per plant in the file. */
  recordBytes: number;
  /** A plant's size byte divided by this is its size, in times the model's own. */
  scaleSteps: number;
  /** The names of the kinds; a plant's kind byte is an index into this. */
  kinds: string[];
}

/** Every plant on the island, one entry per plant in each array. */
export interface Plants {
  count: number;
  kinds: string[];
  /** x, y, z of each plant's foot, in the world's metres. */
  position: Float32Array;
  kind: Uint8Array;
  /** Which way it faces, in radians. */
  turn: Float32Array;
  /** Its size, in times the model's own. */
  scale: Float32Array;
  /** 0 to 1, for telling one plant from the next. */
  seed: Float32Array;
  /** The east and south parts of the ground's unit normal under it, two per plant. */
  ground: Float32Array;
  /** 0 parched to 1 as green as the island gets. */
  lush: Float32Array;
}

const RECORD_BYTES = 20;

/**
 * Decodes flora.bin. One record is three floats (x, y, z) and eight bytes: kind, turn, size,
 * seed, the ground's normal (two signed bytes), how lush, and one unused.
 */
export function readPlants(info: PlantsInfo, buffer: ArrayBuffer): Plants {
  if (info.version !== FLORA_VERSION) throw new Error(`flora.json is version ${info.version}; this client reads ${FLORA_VERSION}`);
  if (info.recordBytes !== RECORD_BYTES) throw new Error(`flora.bin has ${info.recordBytes} bytes a plant; expected ${RECORD_BYTES}`);
  if (buffer.byteLength !== info.count * RECORD_BYTES) {
    throw new Error(`flora.bin holds ${buffer.byteLength / RECORD_BYTES} plants; flora.json says ${info.count}`);
  }
  const count = info.count;
  const view = new DataView(buffer);
  const plants: Plants = {
    count,
    kinds: info.kinds,
    position: new Float32Array(count * 3),
    kind: new Uint8Array(count),
    turn: new Float32Array(count),
    scale: new Float32Array(count),
    seed: new Float32Array(count),
    ground: new Float32Array(count * 2),
    lush: new Float32Array(count),
  };
  for (let i = 0; i < count; i++) {
    const at = i * RECORD_BYTES;
    plants.position[i * 3] = view.getFloat32(at, true);
    plants.position[i * 3 + 1] = view.getFloat32(at + 4, true);
    plants.position[i * 3 + 2] = view.getFloat32(at + 8, true);
    plants.kind[i] = view.getUint8(at + 12);
    plants.turn[i] = (view.getUint8(at + 13) / 256) * 2 * Math.PI;
    plants.scale[i] = view.getUint8(at + 14) / info.scaleSteps;
    plants.seed[i] = view.getUint8(at + 15) / 255;
    plants.ground[i * 2] = view.getInt8(at + 16) / 127;
    plants.ground[i * 2 + 1] = view.getInt8(at + 17) / 127;
    plants.lush[i] = view.getUint8(at + 18) / 255;
  }
  return plants;
}

/** Where one near shape's parts are in models.bin, as byte offsets. */
export interface ShapeInfo {
  vertexCount: number;
  triangleCount: number;
  positions: number;
  normals: number;
  uv: number;
  triangles: number;
}

/** One kind of plant, as described in client/public/assets/flora/flora.json. */
export interface KindInfo {
  name: string;
  /** The scan it was made from. */
  source: string;
  /** Which of the leaf textures it uses. */
  layer: number;
  /** At the model's own size. */
  heightM: number;
  radiusM: number;
  /** Where the stem meets the ground, in the plant's own x and z. */
  centre: [number, number];
  roughness: number;
  /** The box its far pictures cover: x, y, z of the low corner, then of the high corner. */
  box: [number, number, number, number, number, number];
  mesh: ShapeInfo;
  /** Each far picture's place on the sheet (x, y, width, height in pixels): from one side, from the other, from above. */
  cards: [number, number, number, number][];
}

/** client/public/assets/flora/flora.json */
export interface AssetsInfo {
  version: number;
  models: string;
  layerSize: number;
  layers: { source: string; colour: string; alpha: string }[];
  cards: { image: string; width: number; height: number };
  kinds: KindInfo[];
}

/** One plant's near shape. */
export interface Shape {
  /** x, y, z per corner, metres. */
  position: Float32Array;
  /** x, y, z per corner as -127..127, then how much sky the corner sees as 0..127. */
  normal: Int8Array;
  /** u, v per corner as 0..65535; v runs down from the top of the texture. */
  uv: Uint16Array;
  triangles: Uint16Array;
}

/** Cuts one shape out of models.bin. The arrays are views of the buffer, not copies. */
export function readShape(info: ShapeInfo, buffer: ArrayBuffer): Shape {
  const end = info.triangles + info.triangleCount * 3 * 2;
  if (end > buffer.byteLength) throw new Error("models.bin is shorter than flora.json says");
  return {
    position: new Float32Array(buffer, info.positions, info.vertexCount * 3),
    normal: new Int8Array(buffer, info.normals, info.vertexCount * 4),
    uv: new Uint16Array(buffer, info.uv, info.vertexCount * 2),
    triangles: new Uint16Array(buffer, info.triangles, info.triangleCount * 3),
  };
}

/** How many numbers `kindTable` holds for each kind: six sets of four. */
export const KIND_TABLE_WIDTH = 6;

/**
 * What the shaders need to know about each kind, as rows of a small table of numbers (a texture
 * six texels wide, one row per kind):
 *   0  the low corner of its box (x, y, z) and its height
 *   1  the high corner of its box and which leaf texture it uses
 *   2  where its stem stands (x, z), the height its top picture lies at, and its roughness
 *   3, 4, 5  where each far picture is on the sheet, as u, v of its top-left corner and its width and height
 */
export function kindTable(info: AssetsInfo): Float32Array {
  const table = new Float32Array(info.kinds.length * KIND_TABLE_WIDTH * 4);
  info.kinds.forEach((kind, row) => {
    const [x0, y0, z0, x1, y1, z1] = kind.box;
    const at = row * KIND_TABLE_WIDTH * 4;
    table.set([x0, y0, z0, kind.heightM], at);
    table.set([x1, y1, z1, kind.layer], at + 4);
    // The picture from above lies where the plant is widest: about half-way up.
    table.set([kind.centre[0], kind.centre[1], y0 + (y1 - y0) * 0.5, kind.roughness], at + 8);
    kind.cards.forEach(([x, y, w, h], view) => {
      // Half a pixel in from each edge, so a neighbouring picture never shows along the rim.
      table.set(
        [(x + 0.5) / info.cards.width, (y + 0.5) / info.cards.height, (w - 1) / info.cards.width, (h - 1) / info.cards.height],
        at + 12 + view * 4,
      );
    });
  });
  return table;
}
