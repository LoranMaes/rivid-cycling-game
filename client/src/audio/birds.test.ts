import { describe, expect, it } from "vitest";
import { birdPhrase } from "./birds";
import { createRandom } from "./random";

describe("birdPhrase", () => {
  it("sings short phrases of separate, high, quick notes", () => {
    const random = createRandom(21);
    const shapes = new Set<number>();
    for (let phrase = 0; phrase < 300; phrase++) {
      const notes: { atS: number; lastsS: number; fromHz: number; toHz: number; level: number }[] = [];
      const length = birdPhrase(random, (atS, lastsS, fromHz, toHz, level) => notes.push({ atS, lastsS, fromHz, toHz, level }));
      shapes.add(notes.length);
      expect(notes.length).toBeGreaterThanOrEqual(2);
      expect(notes.length).toBeLessThanOrEqual(10);
      expect(length).toBeLessThan(2.5);
      let end = 0;
      for (const note of notes) {
        // One note finishes before the next begins: a single bird has a single voice.
        expect(note.atS).toBeGreaterThanOrEqual(end);
        end = note.atS + note.lastsS;
        expect(note.lastsS).toBeGreaterThan(0.02);
        expect(note.lastsS).toBeLessThan(0.5);
        for (const hz of [note.fromHz, note.toHz]) {
          expect(hz).toBeGreaterThan(1800);
          expect(hz).toBeLessThan(7500);
        }
        expect(note.level).toBeGreaterThan(0);
        expect(note.level).toBeLessThanOrEqual(1);
      }
      expect(end).toBeLessThanOrEqual(length + 1e-9);
    }
    // More than one kind of song.
    expect(shapes.size).toBeGreaterThan(4);
  });

  it("is the same again from the same seed", () => {
    const sing = (seed: number): number[] => {
      const out: number[] = [];
      birdPhrase(createRandom(seed), (...note) => out.push(...note));
      return out;
    };
    expect(sing(3)).toEqual(sing(3));
    expect(sing(3)).not.toEqual(sing(4));
  });
});
