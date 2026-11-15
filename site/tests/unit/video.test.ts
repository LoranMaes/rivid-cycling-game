import { expect, test } from "vitest";
import { shouldPlay } from "../../src/lib/video";

test("videos stay still for reduced motion and Save-Data", () => {
  expect(shouldPlay({ reducedMotion: true, saveData: false })).toBe(false);
  expect(shouldPlay({ reducedMotion: false, saveData: true })).toBe(false);
  expect(shouldPlay({ reducedMotion: false, saveData: false })).toBe(true);
});
