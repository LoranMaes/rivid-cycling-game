import { expect, test } from "vitest";
import type { Faq, Plan } from "../../src/content/types";
import { site } from "../../src/content/site";
import { faqPageLd, jsonLd, organizationLd, softwareApplicationLd, websiteLd } from "../../src/lib/seo";

const plans: Plan[] = [
  { id: "monthly", name: "Monthly", priceEur: 9.99, period: "month", blurb: "", includes: [], highlighted: false },
  { id: "yearly", name: "Yearly", priceEur: 89, period: "year", blurb: "", includes: [], highlighted: false },
  { id: "founding", name: "Founding rider", priceEur: 69, period: "year", blurb: "", includes: [], highlighted: true },
];
const faqs: Faq[] = [
  { question: "What is Rivid?", answer: "An indoor cycling game." },
  { question: "Is it a video?", answer: "No." },
];

test("software application lists every plan as an EUR offer", () => {
  const ld = softwareApplicationLd(site, plans) as any;
  expect(ld["@type"]).toBe("SoftwareApplication");
  expect(ld.applicationCategory).toBe("GameApplication");
  expect(ld.operatingSystem).toBe("macOS, Windows");
  expect(ld.offers.map((o: any) => [o.price, o.priceCurrency])).toEqual([["9.99", "EUR"], ["89.00", "EUR"], ["69.00", "EUR"]]);
});

test("the founding offer is limited to 500 riders", () => {
  const ld = softwareApplicationLd(site, plans) as any;
  expect(ld.offers[2].eligibleQuantity.value).toBe(500);
});

test("faq page mirrors the visible FAQ", () => {
  const ld = faqPageLd(faqs) as any;
  expect(ld.mainEntity).toHaveLength(faqs.length);
  expect(ld.mainEntity[0].name).toBe(faqs[0]!.question);
  expect(ld.mainEntity[0].acceptedAnswer.text).toBe(faqs[0]!.answer);
});

test("organization and website point at the site", () => {
  expect((organizationLd(site) as any).url).toBe(site.url);
  expect((websiteLd(site) as any).name).toBe("Rivid");
});

test("json-ld cannot close its script tag", () => {
  const out = jsonLd({ name: "</script><b>" });
  expect(out).not.toContain("</script>");
  expect(JSON.parse(out)["@graph"][0].name).toBe("</script><b>");
});
