import { expect, test } from "vitest";
import { activeStep, countText } from "../../src/scripts/motion/math";

test("the active step follows the scroll through the scene", () => {
  expect(activeStep(0, 6)).toBe(0);
  expect(activeStep(0.16, 6)).toBe(0);
  expect(activeStep(0.17, 6)).toBe(1);
  expect(activeStep(0.99, 6)).toBe(5);
  expect(activeStep(1, 6)).toBe(5);
  expect(activeStep(-0.2, 6)).toBe(0);
});

test("counting numbers keep their decimals and never overshoot", () => {
  expect(countText(0, 568, 0)).toBe("0");
  expect(countText(0.5, 568, 0)).toBe("284");
  expect(countText(1, 9.5, 1)).toBe("9.5");
  expect(countText(1.2, 9.5, 1)).toBe("9.5");
});
