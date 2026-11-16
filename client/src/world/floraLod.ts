// Which plants are drawn, and how, from where the rider is.
//
// A plant close by is drawn as its own shape, a few hundred or a few thousand triangles. Further
// off it is three flat pictures of itself, and beyond that it is not drawn at all: by then it is
// a pixel or two. Between the first two it is briefly both, so that one can fade into the other.
// Like the rocks, the plants are sorted into cells of ground, and only the cells in reach are
// looked at.

import { type Chunked, chunkByCell, chunksNear } from "./chunks";
import type { Plants } from "./floraFormat";

/** How one kind of plant is drawn. Distances are from the eye, in metres. */
export interface KindLook {
  /** Up to here it is drawn as its own shape. */
  nearM: number;
  /** Up to here it is drawn as flat pictures; beyond, not at all. */
  farM: number;
  /** How far it leans with the ground under it: 1 for something that lies on it, 0 for a tree. */
  tilt: number;
  /** How much it moves in the wind. */
  sway: number;
  /** How far its colour is taken towards dry straw on parched ground, 0 to 1. */
  dry: number;
  /** How far its shading follows the round of the whole plant rather than each leaf, 0 to 1. */
  round: number;
  /** Light shows through its leaves when the sun is behind them, 0 to 1. */
  thin: number;
  /**
   * What its scanned colour is multiplied by. The scans are of plants in soft light on pale
   * ground; on black lava under a hard sun the same colours would glow.
   */
  tone: number;
  /** Its flat pictures cast a shadow too. Only worth it for things tall enough to see the shadow of. */
  castsFar: boolean;
}

const LOOKS: Record<string, KindLook> = {
  "grass-tall": { nearM: 20, farM: 120, tilt: 0.5, sway: 1, dry: 0.85, round: 0.7, thin: 0.6, tone: 0.62, castsFar: false },
  "grass-low": { nearM: 15, farM: 85, tilt: 0.8, sway: 0.7, dry: 0.85, round: 0.7, thin: 0.6, tone: 0.62, castsFar: false },
  "bush-a": { nearM: 28, farM: 280, tilt: 0.3, sway: 0.5, dry: 0.3, round: 0.6, thin: 0.3, tone: 0.52, castsFar: true },
  "bush-b": { nearM: 28, farM: 280, tilt: 0.3, sway: 0.5, dry: 0.3, round: 0.6, thin: 0.3, tone: 0.52, castsFar: true },
  "succulent-a": { nearM: 18, farM: 120, tilt: 0.8, sway: 0.03, dry: 0.1, round: 0.25, thin: 0.15, tone: 0.3, castsFar: false },
  "succulent-b": { nearM: 18, farM: 120, tilt: 0.8, sway: 0.03, dry: 0.1, round: 0.25, thin: 0.15, tone: 0.3, castsFar: false },
  iceplant: { nearM: 16, farM: 85, tilt: 1, sway: 0, dry: 0.35, round: 0.3, thin: 0.2, tone: 0.36, castsFar: false },
  branch: { nearM: 24, farM: 120, tilt: 0.2, sway: 0, dry: 0.5, round: 0.1, thin: 0, tone: 0.24, castsFar: false },
  shrub: { nearM: 32, farM: 280, tilt: 0.15, sway: 0.45, dry: 0.25, round: 0.6, thin: 0.4, tone: 0.36, castsFar: true },
  "tree-leafy": { nearM: 60, farM: 1400, tilt: 0, sway: 0.3, dry: 0.2, round: 0.65, thin: 0.35, tone: 0.34, castsFar: true },
  "tree-quiver": { nearM: 60, farM: 1400, tilt: 0, sway: 0.06, dry: 0, round: 0.15, thin: 0.1, tone: 0.6, castsFar: true },
};

/** How a kind is drawn, by its name. A kind this file has not heard of is drawn as a low shrub would be. */
export function lookOf(name: string): KindLook {
  return LOOKS[name] ?? { nearM: 28, farM: 200, tilt: 0.3, sway: 0.4, dry: 0.3, round: 0.5, thin: 0.3, tone: 0.6, castsFar: false };
}

/** The last share of a plant's near range over which its shape gives way to its pictures. */
const HANDOVER = 0.25;

/**
 * The distances at which a plant changes. Its pictures come in first, over the first half of the
 * handover, and only then does its shape go, over the second half: at every distance one of the
 * two is whole, so the plant is never thin enough to see through.
 */
export function fadeOf(look: KindLook): { cardsFromM: number; cardsFullM: number; meshGoneM: number; farFromM: number; farM: number } {
  const band = look.nearM * HANDOVER;
  return { cardsFromM: look.nearM - band, cardsFullM: look.nearM - band / 2, meshGoneM: look.nearM, farFromM: look.farM * 0.75, farM: look.farM };
}

/**
 * What a plant this far away is drawn as. `marginM` is how far the rider may move before this is
 * asked again: both answers are stretched by it, so nothing is missing in the meantime.
 */
export function levelAt(distanceM: number, look: KindLook, marginM: number): { mesh: boolean; card: boolean } {
  const fade = fadeOf(look);
  return {
    mesh: distanceM < fade.meshGoneM + marginM,
    card: distanceM > fade.cardsFromM - marginM && distanceM < fade.farM + marginM,
  };
}

/** The plants sorted for looking up: one group per reach, each sorted into cells. */
export interface PlantIndex {
  groups: {
    /** Plants in this group are drawn no further away than this. */
    reachM: number;
    chunked: Chunked;
    /** Plant numbers, in the order of the cells. */
    plants: Uint32Array;
  }[];
}

export const CELL_M = 64;

/**
 * Sorts the plants by how far away their kind is drawn, then into cells. Grass is drawn to a
 * hundred metres and a tree to more than a kilometre: kept together, every look for trees would
 * walk through all the grass on the way.
 *
 * @param looks one per kind in `plants.kinds`; null for a kind that cannot be drawn
 */
export function indexPlants(plants: Plants, looks: readonly (KindLook | null)[], cellM = CELL_M): PlantIndex {
  const byReach = new Map<number, number[]>();
  for (let i = 0; i < plants.count; i++) {
    const look = looks[plants.kind[i] ?? 0];
    if (!look) continue;
    let members = byReach.get(look.farM);
    if (!members) byReach.set(look.farM, (members = []));
    members.push(i);
  }
  const groups = [...byReach.entries()].map(([reachM, members]) => {
    const chunked = chunkByCell(
      members.length,
      (slot) => plants.position[(members[slot] ?? 0) * 3] ?? 0,
      (slot) => plants.position[(members[slot] ?? 0) * 3 + 2] ?? 0,
      cellM,
    );
    return { reachM, chunked, plants: Uint32Array.from(chunked.order, (slot) => members[slot] ?? 0) };
  });
  return { groups };
}

/** The plants to draw, as plant numbers. The lists are reused from one look to the next. */
export interface Picked {
  /** Per kind: the plants drawn as their own shape. All of them cast shadows. */
  mesh: { ids: Uint32Array; count: number }[];
  /** Plants drawn as flat pictures: first those that cast a shadow, then the rest. */
  cards: { ids: Uint32Array; count: number; shadowCount: number };
  /** Plants left out because a list was full. */
  dropped: number;
}

export function createPicked(kindCount: number, meshCapacity: number, cardCapacity: number): Picked {
  return {
    mesh: Array.from({ length: kindCount }, () => ({ ids: new Uint32Array(meshCapacity), count: 0 })),
    cards: { ids: new Uint32Array(cardCapacity), count: 0, shadowCount: 0 },
    dropped: 0,
  };
}

/**
 * Finds the plants to draw from an eye at x, y, z.
 *
 * @param marginM how far the eye may move before this is called again
 * @param shadowRangeM flat pictures nearer than this cast shadows, if their kind does
 */
export function pick(
  plants: Plants,
  index: PlantIndex,
  looks: readonly (KindLook | null)[],
  eye: { x: number; y: number; z: number },
  marginM: number,
  shadowRangeM: number,
  into: Picked,
): void {
  for (const list of into.mesh) list.count = 0;
  const cards = into.cards;
  // Pictures that cast shadows fill the list from the front and the others from the back; the
  // others are then moved up against the first, so the list is one run with the casters leading.
  let front = 0;
  let back = cards.ids.length;
  into.dropped = 0;

  for (const group of index.groups) {
    for (const chunk of chunksNear(group.chunked, eye.x, eye.z, group.reachM + marginM)) {
      for (let slot = chunk.start; slot < chunk.start + chunk.count; slot++) {
        const plant = group.plants[slot] ?? 0;
        const kind = plants.kind[plant] ?? 0;
        const look = looks[kind];
        if (!look) continue;
        const dx = (plants.position[plant * 3] ?? 0) - eye.x;
        const dy = (plants.position[plant * 3 + 1] ?? 0) - eye.y;
        const dz = (plants.position[plant * 3 + 2] ?? 0) - eye.z;
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const level = levelAt(distance, look, marginM);
        if (level.mesh) {
          const list = into.mesh[kind];
          if (list && list.count < list.ids.length) list.ids[list.count++] = plant;
          else into.dropped += 1;
        }
        if (level.card) {
          if (front >= back) into.dropped += 1;
          else if (look.castsFar && distance < shadowRangeM + marginM) cards.ids[front++] = plant;
          else cards.ids[--back] = plant;
        }
      }
    }
  }
  const others = cards.ids.length - back;
  cards.ids.copyWithin(front, back, cards.ids.length);
  cards.shadowCount = front;
  cards.count = front + others;
}
