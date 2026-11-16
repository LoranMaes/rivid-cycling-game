import { describe, expect, it } from "vitest";
import { type AssetsInfo, FLORA_VERSION, KIND_TABLE_WIDTH, type PlantsInfo, kindTable, readPlants, readShape } from "./floraFormat";

/** Two plants, written the way tools/world/flora.py writes them. */
function twoPlants(): { info: PlantsInfo; buffer: ArrayBuffer } {
  const buffer = new ArrayBuffer(40);
  const view = new DataView(buffer);
  const write = (at: number, p: [number, number, number], bytes: number[]): void => {
    p.forEach((value, i) => view.setFloat32(at + i * 4, value, true));
    bytes.forEach((value, i) => (i === 4 || i === 5 ? view.setInt8(at + 12 + i, value) : view.setUint8(at + 12 + i, value)));
  };
  write(0, [10.5, 3.25, -7], [1, 128, 75, 255, 64, -127, 153, 0]);
  write(20, [-2000, 600, 4000.5], [0, 0, 50, 0, 0, 0, 0, 0]);
  return { info: { version: FLORA_VERSION, file: "flora.bin", count: 2, recordBytes: 20, scaleSteps: 50, kinds: ["grass", "bush"] }, buffer };
}

describe("readPlants", () => {
  it("decodes each plant's place, kind, facing, size and ground", () => {
    const { info, buffer } = twoPlants();
    const plants = readPlants(info, buffer);
    expect(plants.count).toBe(2);
    expect([...plants.position]).toEqual([10.5, 3.25, -7, -2000, 600, 4000.5]);
    expect([...plants.kind]).toEqual([1, 0]);
    expect(plants.turn[0]).toBeCloseTo(Math.PI);
    expect(plants.turn[1]).toBe(0);
    expect(plants.scale[0]).toBeCloseTo(1.5);
    expect(plants.scale[1]).toBeCloseTo(1);
    expect(plants.seed[0]).toBe(1);
    expect(plants.ground[0]).toBeCloseTo(64 / 127);
    expect(plants.ground[1]).toBe(-1);
    expect(plants.lush[0]).toBeCloseTo(0.6);
    expect(plants.kinds).toEqual(["grass", "bush"]);
  });

  it("refuses a file from another version of the tool", () => {
    const { info, buffer } = twoPlants();
    expect(() => readPlants({ ...info, version: FLORA_VERSION + 1 }, buffer)).toThrow(/version/);
    expect(() => readPlants({ ...info, recordBytes: 16 }, buffer)).toThrow(/bytes a plant/);
  });

  it("refuses a file that is not as long as it says", () => {
    const { info, buffer } = twoPlants();
    expect(() => readPlants({ ...info, count: 3 }, buffer)).toThrow(/holds 2 plants/);
  });
});

describe("readShape", () => {
  it("cuts a shape's parts out of the shared file", () => {
    // One triangle, laid out as tools/assets/models.py does, after 8 bytes of something else.
    const buffer = new ArrayBuffer(8 + 36 + 12 + 12 + 6);
    new Float32Array(buffer, 8, 9).set([0, 0, 0, 1, 0, 0, 0, 2, 0]);
    new Int8Array(buffer, 44, 12).set([0, 0, 127, 100, 0, 0, 127, 50, 0, 0, 127, 0]);
    new Uint16Array(buffer, 56, 6).set([0, 65535, 65535, 65535, 0, 0]);
    new Uint16Array(buffer, 68, 3).set([0, 1, 2]);
    const shape = readShape({ vertexCount: 3, triangleCount: 1, positions: 8, normals: 44, uv: 56, triangles: 68 }, buffer);
    expect([...shape.position.subarray(3, 9)]).toEqual([1, 0, 0, 0, 2, 0]);
    expect(shape.normal[3]).toBe(100);
    expect(shape.uv[1]).toBe(65535);
    expect([...shape.triangles]).toEqual([0, 1, 2]);
  });

  it("refuses a file shorter than the shape needs", () => {
    expect(() => readShape({ vertexCount: 3, triangleCount: 1, positions: 0, normals: 36, uv: 48, triangles: 60 }, new ArrayBuffer(60))).toThrow(/shorter/);
  });
});

describe("kindTable", () => {
  const info: AssetsInfo = {
    version: FLORA_VERSION,
    models: "models.bin",
    layerSize: 1024,
    layers: [],
    cards: { image: "cards.png", width: 1000, height: 500 },
    kinds: [
      {
        name: "bush",
        source: "a_scan",
        layer: 2,
        heightM: 0.8,
        radiusM: 0.4,
        centre: [0.1, -0.05],
        roughness: 0.6,
        box: [-0.4, 0, -0.3, 0.5, 0.8, 0.3],
        mesh: { vertexCount: 0, triangleCount: 0, positions: 0, normals: 0, uv: 0, triangles: 0 },
        cards: [
          [100, 50, 201, 101],
          [400, 50, 151, 101],
          [600, 50, 201, 151],
        ],
      },
    ],
  };

  it("gives the shaders each kind's box, texture and stem", () => {
    const table = kindTable(info);
    expect(table).toHaveLength(KIND_TABLE_WIDTH * 4);
    expect([...table.subarray(0, 4)].map((v) => +v.toFixed(3))).toEqual([-0.4, 0, -0.3, 0.8]);
    expect([...table.subarray(4, 8)].map((v) => +v.toFixed(3))).toEqual([0.5, 0.8, 0.3, 2]);
    expect([...table.subarray(8, 12)].map((v) => +v.toFixed(3))).toEqual([0.1, -0.05, 0.4, 0.6]);
  });

  it("places each far picture on the sheet half a pixel inside its edges", () => {
    const table = kindTable(info);
    expect([...table.subarray(12, 16)].map((v) => +v.toFixed(4))).toEqual([0.1005, 0.101, 0.2, 0.2]);
    expect([...table.subarray(20, 24)].map((v) => +v.toFixed(4))).toEqual([0.6005, 0.101, 0.2, 0.3]);
  });
});
