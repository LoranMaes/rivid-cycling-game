import { describe, expect, it } from "vitest";
import { createRandom } from "./random";

describe("createRandom", () => {
  it("gives the same numbers for the same seed", () => {
    const a = createRandom(42);
    const b = createRandom(42);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });

  it("gives different numbers for different seeds", () => {
    const a = createRandom(1);
    const b = createRandom(2);
    const same = Array.from({ length: 20 }, () => a.next() === b.next()).filter(Boolean).length;
    expect(same).toBe(0);
  });

  it("stays in [0, 1) and is spread evenly", () => {
    const random = createRandom(7);
    let sum = 0;
    const tenths = new Array<number>(10).fill(0);
    for (let i = 0; i < 20_000; i++) {
      const value = random.next();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      sum += value;
      tenths[Math.floor(value * 10)]! += 1;
    }
    expect(sum / 20_000).toBeCloseTo(0.5, 1);
    for (const count of tenths) expect(count).toBeGreaterThan(1700);
  });

  it("draws ranges, whole numbers and chances", () => {
    const random = createRandom(3);
    for (let i = 0; i < 1000; i++) {
      const value = random.range(-2, 5);
      expect(value).toBeGreaterThanOrEqual(-2);
      expect(value).toBeLessThan(5);
      const whole = random.int(4);
      expect([0, 1, 2, 3]).toContain(whole);
    }
    expect(random.chance(0)).toBe(false);
    expect(random.chance(1)).toBe(true);
  });

  it("forks a stream of its own, so one user's draws never shift another's", () => {
    const parentA = createRandom(9);
    const parentB = createRandom(9);
    const forkA = parentA.fork();
    const forkB = parentB.fork();
    // Using one fork heavily does not change what its parent gives next.
    for (let i = 0; i < 50; i++) forkA.next();
    expect(parentA.next()).toBe(parentB.next());
    expect(forkB.next()).not.toBe(parentB.next());
  });
});
