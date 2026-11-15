import { describe, expect, it } from "vitest";
import { chunkByCell, chunksNear } from "./chunks";

describe("chunkByCell", () => {
  // Two clusters two kilometres apart, listed interleaved.
  const xs = [0, 2000, 5, 2010, 12, 2003];
  const zs = [0, 0, 8, 4, 3, 9];
  const chunked = chunkByCell(xs.length, (i) => xs[i] ?? 0, (i) => zs[i] ?? 0, 64);

  it("orders items so that each chunk's members sit together", () => {
    expect(chunked.chunks).toHaveLength(2);
    expect([...chunked.order].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    for (const chunk of chunked.chunks) {
      const members = [...chunked.order.subarray(chunk.start, chunk.start + chunk.count)];
      expect(members).toHaveLength(3);
      const near = members.every((i) => (xs[i] ?? 0) < 1000);
      const far = members.every((i) => (xs[i] ?? 0) > 1000);
      expect(near || far).toBe(true);
    }
  });

  it("finds the chunks within reach of a point", () => {
    const near = chunksNear(chunked, 10, 0, 200);
    expect(near).toHaveLength(1);
    expect((xs[chunked.order[near[0]?.start ?? 0] ?? 0] ?? 0) < 1000).toBe(true);
    expect(chunksNear(chunked, 1000, 0, 200)).toHaveLength(0);
    expect(chunksNear(chunked, 1000, 0, 1200)).toHaveLength(2);
  });

  it("includes a chunk whose nearest corner is in reach even if its middle is not", () => {
    // The item at x=0 lies in the cell from 0 to 64; from x=-30 its middle is 62 m away.
    const one = chunkByCell(1, () => 1, () => 1, 64);
    expect(chunksNear(one, -30, 1, 40)).toHaveLength(1);
  });
});
