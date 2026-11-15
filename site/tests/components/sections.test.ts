import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeAll, expect, test } from "vitest";
import Index from "../../src/pages/index.astro";

let html: string;
beforeAll(async () => {
  const container = await AstroContainer.create();
  html = await container.renderToString(Index);
});

test("the page has exactly one h1", () => {
  expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
});

test("the hero carries the early-access form", () => {
  expect(html).toMatch(/<input[^>]+name="tag"[^>]+value="hero"|<input[^>]+value="hero"[^>]+name="tag"/);
  expect(html).toContain('id="early-access"');
});

test("the navigation points at the page's sections", () => {
  for (const anchor of ["#ride", "#why", "#pricing", "#roadmap", "#faq"]) expect(html).toContain(`href="${anchor}"`);
});

test("every image says what it shows", () => {
  for (const img of html.match(/<img[^>]*>/g) ?? []) expect(img).toMatch(/\salt="[^"]+"/);
});

test("the hero's ride display labels its numbers as a demo", () => {
  expect(html).toContain("demo values");
});

test("pricing shows the three plans in order with the founding offer marked", () => {
  const pricing = html.slice(html.indexOf('id="pricing"'));
  const order = ["€9.99", "€89", "€69"].map((price) => pricing.indexOf(price));
  expect(order.every((at) => at > 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  expect(pricing.match(/data-highlighted/g)).toHaveLength(1);
  expect(pricing).toContain("VAT included");
  expect(pricing).toMatch(/<input[^>]+value="pricing"/);
});

test("the comparison names prices once and dates them", () => {
  // Zwift and Rouvy both list €19.99, once each, both inside the comparison.
  expect(html.match(/€19\.99/g)).toHaveLength(2);
  expect(html.indexOf("€19.99")).toBeGreaterThan(html.indexOf('id="compare-title"'));
  expect(html).toContain("checked 15 November 2026");
  // Three ways to ride, and a bar for each price.
  expect(html.match(/data-bar/g)).toHaveLength(3);
  for (const lane of ["Cartoon-style worlds", "Filmed video routes"]) expect(html).toContain(lane);
});

test("the roadmap groups every item under Now, Next and Later", async () => {
  const { roadmap } = await import("../../src/content/roadmap");
  const section = html.slice(html.indexOf('id="roadmap"'));
  for (const label of [">Now<", ">Next<", ">Later<"]) expect(section).toContain(label);
  for (const item of roadmap) expect(section).toContain(item.title);
});

test("the FAQ on the page matches the structured data", async () => {
  const { faqs } = await import("../../src/content/faq");
  expect(html.match(/<details/g)).toHaveLength(faqs.length);
  const ld = JSON.parse(html.match(/application\/ld\+json">(.*?)<\/script>/)![1]!);
  const faqPage = ld["@graph"].find((node: { "@type": string }) => node["@type"] === "FAQPage");
  expect(faqPage.mainEntity.map((q: { name: string }) => q.name)).toEqual(faqs.map((f) => f.question.replace(/'/g, "'")));
  expect(ld["@graph"].some((node: { "@type": string }) => node["@type"] === "SoftwareApplication")).toBe(true);
});

test("the close and the footer carry the form, the contact and the legal placeholders", () => {
  expect(html).toMatch(/<input[^>]+value="closing"/);
  expect(html).toContain("[KBO-NUMBER]");
  expect(html).toContain("info@loranmaes.be");
  expect(html).toContain('href="/privacy"');
});

test("each route card draws its real profile with a label", () => {
  expect(html).toMatch(/aria-label="Coastal loop: 9\.3 km, 38 m of climbing"/);
  expect(html).toMatch(/aria-label="Volcano climb: 8\.5 km, 568 m of climbing"/);
});

test("competitors are named only inside the comparison", () => {
  const start = html.indexOf('id="compare-title"');
  const end = html.indexOf('id="pricing"');
  for (const match of html.matchAll(/Zwift|Rouvy/g)) {
    expect(match.index).toBeGreaterThan(start);
    expect(match.index).toBeLessThan(end);
  }
});

test("sulphur stays on the action and the rider: no plan card is filled with it", () => {
  const pricing = html.slice(html.indexOf('id="pricing"'), html.indexOf('id="roadmap"'));
  for (const card of pricing.match(/<li[^>]*rounded-card[^>]*>/g) ?? []) expect(card).not.toMatch(/\bbg-accent\b/);
});

test("nothing sits above the hero headline", () => {
  const hero = html.slice(html.indexOf("data-hero"), html.indexOf('id="hero-title"'));
  // A paragraph or a pill before the h1 would be a kicker (the picture's <picture> tag doesn't count).
  expect(hero).not.toMatch(/<p[\s>]/);
  expect(hero).not.toMatch(/rounded-full[^"]*py-\[0\.45em\]/);
});
