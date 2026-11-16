import { describe, expect, it } from "vitest";
import type { Plants } from "./floraFormat";
import { type KindLook, createPicked, fadeOf, indexPlants, levelAt, lookOf, pick } from "./floraLod";

const BUSH: KindLook = { nearM: 40, farM: 300, tilt: 0, sway: 0, dry: 0, round: 0, thin: 0, tone: 1, castsFar: true };
const GRASS: KindLook = { nearM: 20, farM: 100, tilt: 0, sway: 0, dry: 0, round: 0, thin: 0, tone: 1, castsFar: false };

describe("fadeOf", () => {
  it("brings the pictures in before the shape goes, so one of the two is always whole", () => {
    const fade = fadeOf(BUSH);
    expect(fade.cardsFromM).toBeLessThan(fade.cardsFullM);
    expect(fade.cardsFullM).toBeLessThan(fade.meshGoneM);
    expect(fade.meshGoneM).toBe(BUSH.nearM);
    expect(fade.farFromM).toBeLessThan(fade.farM);
    expect(fade.farM).toBe(BUSH.farM);
  });
});

describe("levelAt", () => {
  it("draws a plant close by as its own shape only", () => {
    expect(levelAt(10, BUSH, 0)).toEqual({ mesh: true, card: false });
  });

  it("draws it as both while one hands over to the other", () => {
    expect(levelAt(35, BUSH, 0)).toEqual({ mesh: true, card: true });
  });

  it("draws it as flat pictures further off", () => {
    expect(levelAt(41, BUSH, 0)).toEqual({ mesh: false, card: true });
    expect(levelAt(299, BUSH, 0)).toEqual({ mesh: false, card: true });
  });

  it("does not draw it beyond its reach", () => {
    expect(levelAt(301, BUSH, 0)).toEqual({ mesh: false, card: false });
  });

  it("allows for the rider moving before it is asked again", () => {
    expect(levelAt(45, BUSH, 8).mesh).toBe(true);
    expect(levelAt(25, BUSH, 8).card).toBe(true);
    expect(levelAt(305, BUSH, 8).card).toBe(true);
  });
});

describe("lookOf", () => {
  it("knows the kinds the tools place, and draws trees from much further than grass", () => {
    expect(lookOf("tree-quiver").farM).toBeGreaterThan(10 * lookOf("grass-low").farM);
    expect(lookOf("iceplant").tilt).toBe(1);
  });

  it("has an answer for a kind it has not heard of", () => {
    expect(lookOf("cactus").farM).toBeGreaterThan(0);
  });
});

/** Plants in a row going east from the origin: kind 0 is a bush, kind 1 grass, kind 2 unknown. */
function row(entries: [x: number, kind: number][]): Plants {
  const count = entries.length;
  const plants: Plants = {
    count,
    kinds: ["bush", "grass", "mystery"],
    position: new Float32Array(count * 3),
    kind: new Uint8Array(count),
    turn: new Float32Array(count),
    scale: new Float32Array(count).fill(1),
    seed: new Float32Array(count),
    ground: new Float32Array(count * 2),
    lush: new Float32Array(count),
  };
  entries.forEach(([x, kind], i) => {
    plants.position[i * 3] = x;
    plants.kind[i] = kind;
  });
  return plants;
}

describe("pick", () => {
  const looks = [BUSH, GRASS, null];
  const plants = row([
    [5, 0], // 0: a bush close by
    [36, 0], // 1: a bush in its handover
    [100, 0], // 2: a bush drawn as pictures, close enough to cast a shadow
    [250, 0], // 3: a bush drawn as pictures, too far to cast one
    [400, 0], // 4: a bush out of reach
    [5, 1], // 5: grass close by
    [60, 1], // 6: grass as pictures
    [150, 1], // 7: grass out of reach
    [5, 2], // 8: a kind that cannot be drawn
  ]);
  const index = indexPlants(plants, looks);
  const at = (x: number, capacity = 16): ReturnType<typeof createPicked> => {
    const picked = createPicked(3, capacity, capacity);
    pick(plants, index, looks, { x, y: 0, z: 0 }, 0, 130, picked);
    return picked;
  };
  const sorted = (list: { ids: Uint32Array; count: number }): number[] => [...list.ids.subarray(0, list.count)].sort((a, b) => a - b);

  it("draws near plants as shapes, by kind", () => {
    const picked = at(0);
    expect(sorted(picked.mesh[0]!)).toEqual([0, 1]);
    expect(sorted(picked.mesh[1]!)).toEqual([5]);
    expect(picked.mesh[2]!.count).toBe(0);
  });

  it("draws plants further off as pictures, and leaves out those beyond their reach", () => {
    expect(sorted(at(0).cards)).toEqual([1, 2, 3, 6]);
  });

  it("lists the pictures that cast shadows first", () => {
    const { cards } = at(0);
    // The two bushes within shadow range; grass never casts from its pictures.
    expect(cards.shadowCount).toBe(2);
    expect([...cards.ids.subarray(0, 2)].sort((a, b) => a - b)).toEqual([1, 2]);
    expect([...cards.ids.subarray(2, cards.count)].sort((a, b) => a - b)).toEqual([3, 6]);
  });

  it("follows the eye", () => {
    const picked = at(410);
    expect(sorted(picked.mesh[0]!)).toEqual([4]);
    expect(sorted(picked.cards)).toEqual([3]);
  });

  it("measures distance in three dimensions: a plant far below is far away", () => {
    const picked = createPicked(3, 16, 16);
    pick(plants, index, looks, { x: 5, y: 200, z: 0 }, 0, 130, picked);
    expect(picked.mesh[0]!.count).toBe(0);
    expect(sorted(picked.cards)).toEqual([0, 1, 2]);
  });

  it("counts what does not fit instead of failing", () => {
    const picked = at(0, 1);
    expect(picked.mesh[0]!.count).toBe(1);
    expect(picked.cards.count).toBe(1);
    expect(picked.dropped).toBe(4);
  });

  it("starts afresh each time", () => {
    const picked = createPicked(3, 16, 16);
    pick(plants, index, looks, { x: 0, y: 0, z: 0 }, 0, 130, picked);
    pick(plants, index, looks, { x: 5000, y: 0, z: 0 }, 0, 130, picked);
    expect(picked.mesh[0]!.count).toBe(0);
    expect(picked.cards.count).toBe(0);
    expect(picked.cards.shadowCount).toBe(0);
  });
});
