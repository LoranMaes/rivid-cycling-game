import { expect, test } from "vitest";
import { facts } from "../../src/content/facts";
import { faqs } from "../../src/content/faq";
import { features } from "../../src/content/features";
import { hero } from "../../src/content/hero";
import { foundingCap, plans } from "../../src/content/pricing";
import { roadmap } from "../../src/content/roadmap";
import routes from "../../src/content/routes.generated.json";
import { why } from "../../src/content/why";

test("prices match the agreed offer", () => {
  expect(plans.map((p) => [p.id, p.priceEur, p.period])).toEqual([
    ["monthly", 9.99, "month"],
    ["yearly", 89, "year"],
    ["founding", 69, "year"],
  ]);
  expect(plans.filter((p) => p.highlighted).map((p) => p.id)).toEqual(["founding"]);
  expect(foundingCap).toBe(500);
});

test("nothing outside 'now' is described as available", () => {
  const notNow = roadmap.filter((i) => i.stage !== "now").map((i) => `${i.title} ${i.detail}`.toLowerCase());
  const today = JSON.stringify([features, hero, facts]).toLowerCase();
  for (const word of ["multiplayer", "riding together", "race", "workout", "vr", "iphone", "ios", "android", "garmin workout", "third person"]) {
    const re = new RegExp(`\\b${word}`);
    if (notNow.some((t) => re.test(t))) expect(today, word).not.toMatch(re);
  }
});

test("no named trainer and no launch date", () => {
  // The route profiles are numbers (metres along the road), so only the routes' words are checked.
  const routeWords = [facts.loop, facts.climb].map(({ name, about }) => ({ name, about }));
  const all = JSON.stringify([features, hero, routeWords, faqs, why, plans, roadmap]);
  expect(all).not.toMatch(/tacx|wahoo|kickr|\belite\b|saris|garmin tacx/i);
  expect(all).not.toMatch(/\b(20\d\d|q[1-4]|spring|summer|autumn|winter)\b/i);
});

test("route facts come from the generated file", () => {
  expect(facts.loop.lengthM).toBe(routes.find((r) => r.id === "loop")!.lengthM);
  expect(facts.climb.climbM).toBe(routes.find((r) => r.id === "climb")!.climbM);
});

test("every faq answer stands on its own", () => {
  for (const faq of faqs) {
    expect(faq.question.endsWith("?"), faq.question).toBe(true);
    expect(faq.answer.length, faq.question).toBeGreaterThan(40);
    expect(faq.answer, faq.question).not.toMatch(/^(yes|no)\.?$/i);
  }
});

import { closing } from "../../src/content/closing";
import { privacy } from "../../src/content/privacy";

test("the closing promise uses the agreed founding-price wording", () => {
  expect(closing.lede).toContain("for as long as your subscription stays active");
});

test("the privacy notice says the list is kept outside the EU", () => {
  expect(JSON.stringify(privacy)).toMatch(/outside the (EU|European Union)/);
});

test("nothing on the roadmap reads as free of charge", () => {
  for (const item of roadmap) expect(item.title, item.title).not.toMatch(/\bfree\b/i);
});
