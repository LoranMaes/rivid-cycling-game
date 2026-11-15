import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeLink, emptyState, type FakeLink } from "../ui/testing/fakeLink";
import { createGradeSender } from "./gradeSender";

const withTrainer = { sources: { ...emptyState.sources, control: "t1" } };
const grades = (link: FakeLink): number[] =>
  link.callsTo("setSimulation").map(([params]) => (params as { gradePct: number }).gradePct);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createGradeSender", () => {
  it("sends the gradient, rounded to a tenth, with the road's rolling and air resistance", () => {
    const link = createFakeLink(withTrainer);
    createGradeSender(link)(6.4449);
    expect(link.callsTo("setSimulation")).toEqual([[{ gradePct: 6.4, windMps: 0, crr: 0.004, cda: 0.32 }]]);
  });

  it("does not repeat a gradient that has not changed", () => {
    const link = createFakeLink(withTrainer);
    const send = createGradeSender(link);
    for (let frame = 0; frame < 300; frame++) {
      send(5.02);
      vi.advanceTimersByTime(16);
    }
    expect(grades(link)).toEqual([5]);
  });

  it("sends at most once a second and always ends on the latest gradient", () => {
    const link = createFakeLink(withTrainer);
    const send = createGradeSender(link);
    for (let i = 0; i <= 30; i++) {
      send(i / 10);
      vi.advanceTimersByTime(100);
    }
    vi.advanceTimersByTime(1100);
    expect(grades(link).length).toBeLessThanOrEqual(5);
    expect(grades(link).at(-1)).toBe(3);
  });

  it("sends nothing while the bridge is away and sends again when it is back", () => {
    const link = createFakeLink(withTrainer);
    const send = createGradeSender(link);
    send(6);
    link.setStatus("closed");
    vi.advanceTimersByTime(2000);
    send(6);
    send(7);
    expect(grades(link)).toEqual([6]);
    // A restarted bridge knows nothing of the old gradient, even if the road has not changed.
    link.setStatus("open");
    send(7);
    vi.advanceTimersByTime(1100);
    expect(grades(link)).toEqual([6, 7]);
    link.setStatus("closed");
    send(7);
    link.setStatus("open");
    vi.advanceTimersByTime(1100);
    send(7);
    expect(grades(link)).toEqual([6, 7, 7]);
  });

  it("waits for a trainer to control", () => {
    const link = createFakeLink();
    const send = createGradeSender(link);
    send(4);
    expect(grades(link)).toEqual([]);
    link.push(withTrainer);
    send(4);
    expect(grades(link)).toEqual([4]);
  });

  it("tries again after the trainer refuses", async () => {
    const link = createFakeLink(withTrainer);
    const send = createGradeSender(link);
    link.failNext("The trainer did not answer in time.");
    send(5);
    await vi.advanceTimersByTimeAsync(1100);
    send(5);
    expect(grades(link)).toEqual([5, 5]);
  });
});
