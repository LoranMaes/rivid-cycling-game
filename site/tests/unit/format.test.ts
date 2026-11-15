import { expect, test } from "vitest";
import { formatEur, formatKm, formatM, formatPct } from "../../src/lib/format";

test("euros drop decimals only when whole", () => {
  expect(formatEur(9.99)).toBe("€9.99");
  expect(formatEur(89)).toBe("€89");
  expect(formatEur(69)).toBe("€69");
});

test("distances and heights", () => {
  expect(formatKm(9338)).toBe("9.3 km");
  expect(formatKm(8497)).toBe("8.5 km");
  expect(formatM(568)).toBe("568 m");
  expect(formatPct(9.5)).toBe("9.5%");
});
